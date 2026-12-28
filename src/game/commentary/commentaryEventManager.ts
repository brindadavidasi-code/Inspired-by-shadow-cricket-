import type { DeliverySpec, ShotOutcome } from '../types';
import { CommentaryAudioEngine } from './commentaryAudioEngine';
import { CommentaryClipSelector } from './commentaryClipSelector';
import { CommentaryConnectivityMonitor } from './commentaryConnectivity';
import {
  CommentaryContextStore,
  classifyMatchPhase,
  classifyPressureLevel,
} from './commentaryContextStore';
import {
  CommentaryGenerator,
  type CommentaryMatchContext,
  type GeneratedCommentaryLine,
} from './commentaryGenerator';
import { CommentaryLanguageManager } from './commentaryLanguageManager';
import { CommentaryLlmClient } from './commentaryLlmClient';
import { CommentaryPacing } from './commentaryPacing';
import { CommentaryQueue, type CommentaryPriority, type CommentaryTone } from './commentaryQueue';
import type { CommentaryConfig, CommentaryLanguage } from './commentarySettings';
import type {
  AudioOnlyUiSnapshot,
  CommentaryMode,
  CommentarySpeaker,
  CommentaryUtteranceRequest,
} from './commentaryTypes';

export type CommentaryUiSnapshot = AudioOnlyUiSnapshot;

type UiListener = (snapshot: AudioOnlyUiSnapshot) => void;

const PARTNERSHIP_MILESTONES = [25, 50, 75, 100, 150];

type PartialMatchCtx = Omit<
  CommentaryMatchContext,
  | 'partnershipRuns'
  | 'partnershipBalls'
  | 'previousBallRuns'
  | 'previousBallWasWicket'
  | 'previousBallWasBoundary'
  | 'consecutiveDots'
  | 'recentWicketsIn12Balls'
>;

function deriveSubType(
  eventType: string,
  outcome?: ShotOutcome | null,
  delivery?: DeliverySpec | null,
  ctx?: CommentaryMatchContext
): string | undefined {
  if (eventType === 'wicket' && outcome?.dismissal) {
    return outcome.dismissal.toLowerCase();
  }
  if (eventType === 'runs' && outcome) {
    if (outcome.runs === 1) return 'single';
    if (outcome.runs === 2) return 'double';
    if (outcome.runs === 3) return 'triple';
  }
  if (eventType === 'dot') {
    return ctx && ctx.consecutiveDots >= 2 ? 'dot_pressure' : 'defended';
  }
  if (eventType === 'four' && outcome) {
    const lbl = (outcome.shotLabel || '').toLowerCase();
    if (lbl.includes('cover')) return 'cover_drive';
    if (lbl.includes('straight')) return 'straight_drive';
    if (lbl.includes('pull')) return 'pull';
    if (lbl.includes('cut')) return 'cut';
    if (lbl.includes('flick')) return 'flick';
    if (lbl.includes('sweep')) return 'sweep';
    if (ctx?.previousBallWasBoundary) return 'back_to_back';
    return 'generic';
  }
  if (eventType === 'six' && outcome) {
    if (ctx?.previousBallWasBoundary) return 'back_to_back';
    if (outcome.distanceM >= 90) return 'huge_hit';
    const lbl = (outcome.shotLabel || '').toLowerCase();
    if (lbl.includes('pull')) return 'pull';
    if (lbl.includes('straight')) return 'straight';
    return 'generic';
  }
  if (eventType === 'beaten' && delivery) {
    if (delivery.style === 'spin') return 'spin';
    if (delivery.kind === 'yorker') return 'yorker';
    if (delivery.kind === 'bouncer') return 'bouncer';
    return 'outside_edge';
  }
  return undefined;
}

/**
 * Audio-only, auto-switching cricket commentary orchestrator.
 * - Modes: live | cloud_voice | device_voice | offline | off (no manual A/B toggle).
 * - Zero captions, subtitles, transcripts, or commentary text ever exposed to UI.
 * - Zero Web Speech API usage anywhere.
 * - Device Voice mode skips LLM API calls completely to avoid unnecessary cost & latency.
 * - Silently skips any moment whose audio is unavailable or fails playback.
 */
export class CommentaryEventManager {
  public readonly languageManager: CommentaryLanguageManager;
  public readonly generator: CommentaryGenerator;
  public readonly queue: CommentaryQueue;
  public readonly contextStore: CommentaryContextStore;
  public readonly pacing: CommentaryPacing;
  public readonly connectivity: CommentaryConnectivityMonitor;
  public readonly clipSelector: CommentaryClipSelector;
  public readonly llmClient: CommentaryLlmClient;
  public readonly audio: CommentaryAudioEngine;

  private listeners = new Set<UiListener>();
  private paused = false;
  private seq = 0;
  private dispatchInFlight = false;
  private readonly offlineOnly: boolean;

  constructor(
    initialConfig: CommentaryConfig = { language: 'en', enabled: true, volume: 0.9 },
    deps?: {
      offlineOnly?: boolean;
      connectivity?: CommentaryConnectivityMonitor;
      clipSelector?: CommentaryClipSelector;
      llmClient?: CommentaryLlmClient;
      pacing?: CommentaryPacing;
      audio?: CommentaryAudioEngine;
    }
  ) {
    // Offline-first by default: zero background API calls, zero quota use, instant local MP3 broadcast
    this.offlineOnly = deps?.offlineOnly ?? (deps?.connectivity ? false : true);
    const initLang: CommentaryLanguage = initialConfig.enabled ? initialConfig.language : 'off';
    this.languageManager = new CommentaryLanguageManager(initLang);
    this.generator = new CommentaryGenerator(this.languageManager);
    this.queue = new CommentaryQueue(4);
    this.contextStore = new CommentaryContextStore();
    this.pacing = deps?.pacing ?? new CommentaryPacing();
    this.connectivity =
      deps?.connectivity ?? new CommentaryConnectivityMonitor({ offlineOnly: this.offlineOnly });
    this.connectivity.setEnabled(initLang !== 'off');
    this.clipSelector = deps?.clipSelector ?? new CommentaryClipSelector();
    this.llmClient = deps?.llmClient ?? new CommentaryLlmClient();
    this.audio =
      deps?.audio ??
      new CommentaryAudioEngine({
        onSpeakerChange: () => this.emitUi(),
        onTtsSuccess: (ttfb) => this.connectivity.recordTtsSuccess(ttfb),
        onTtsFailure: (hard, rateLimited) =>
          this.connectivity.recordTtsFailure(hard, Date.now(), rateLimited ? 60_000 : undefined),
        onPlaybackComplete: () => this.emitUi(),
      });

    this.audio.configure(initLang !== 'off', initialConfig.volume);
    this.connectivity.subscribeMode(() => this.emitUi());

    // Preload metadata-only local clip manifest and warm-cache playable MP3s for instant playback
    void this.clipSelector.loadFromUrl().then((ok) => {
      if (ok) {
        const activeLang = this.languageManager.getActiveSpeechLanguage();
        if (activeLang) {
          this.audio.preloadFiles(this.clipSelector.getAvailableFiles(activeLang));
        }
      }
    });

    if (!this.offlineOnly && initLang !== 'off') {
      void this.connectivity.probeHealth(true);
    }
  }

  public configure(config: CommentaryConfig): void {
    const nextLang: CommentaryLanguage = config.enabled ? config.language : 'off';
    const langChanged = this.languageManager.setLanguage(nextLang);
    this.connectivity.setEnabled(nextLang !== 'off');
    this.audio.configure(nextLang !== 'off', config.volume);

    if (nextLang === 'off') {
      this.llmClient.abortActive();
      this.queue.clear(true);
      this.audio.cancel();
      this.emitUi();
      return;
    }

    if (langChanged) {
      // Cancel active audio & abort in-flight LLM immediately so EN and HI never mix
      this.llmClient.abortActive();
      this.queue.clear(true);
      this.audio.cancel();
      const activeLang = this.languageManager.getActiveSpeechLanguage();
      if (activeLang) {
        this.audio.preloadFiles(this.clipSelector.getAvailableFiles(activeLang));
      }
      this.emitUi();
    }
  }

  public getMode(): CommentaryMode {
    if (!this.languageManager.isEnabled()) return 'off';
    if (this.offlineOnly) return 'offline';
    return this.connectivity.getEffectiveMode();
  }

  public resetInnings(): void {
    this.llmClient.abortActive();
    this.contextStore.resetInnings();
    this.queue.resetAll();
    this.audio.cancel();
    this.emitUi();
  }

  public resetMatch(): void {
    this.resetInnings();
    this.generator.reset();
    this.clipSelector.resetHistory();
    this.emitUi();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.llmClient.abortActive();
    }
    this.audio.setPaused(paused);
    this.emitUi();
  }

  public stop(): void {
    this.llmClient.abortActive();
    this.queue.clear(true);
    this.audio.cancel();
    this.emitUi();
  }

  public destroy(): void {
    this.llmClient.abortActive();
    this.queue.resetAll();
    this.audio.destroy();
    this.connectivity.destroy();
    this.listeners.clear();
  }

  /**
   * Returns strictly audio-only status — zero captions, transcripts, or commentary text.
   */
  public getSnapshot(): AudioOnlyUiSnapshot {
    return {
      language: this.languageManager.getLanguage(),
      mode: this.getMode(),
      speaking: this.audio.isSpeaking(),
      activeSpeaker: this.audio.getActiveSpeaker(),
    };
  }

  public subscribe(listener: UiListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getPartnershipStats(): { runs: number; balls: number } {
    return this.contextStore.getPartnershipStats();
  }

  private emitUi(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  private safeCutoverCheck(): void {
    if (this.offlineOnly) return;
    if (!this.audio.isSpeaking()) {
      this.connectivity.commitPendingPromotion();
    }
    // Non-blocking background health probe according to backoff schedule
    void this.connectivity.probeHealth(false);
  }

  private enqueueDedupe(
    eventKey: string,
    eventType: string,
    priority: CommentaryPriority,
    tone: CommentaryTone,
    maxAgeMs: number
  ): { accepted: boolean; shouldPreemptActive: boolean; id: string } {
    const lang = this.languageManager.getActiveSpeechLanguage();
    const id = `comm_${++this.seq}`;
    if (!lang) return { accepted: false, shouldPreemptActive: false, id };

    const res = this.queue.enqueue({
      id,
      eventKey: `${lang}:${eventKey}`,
      eventType,
      badge: '',
      text: '',
      language: lang,
      priority,
      tone,
      overLabel: '',
      createdAtMs: Date.now(),
      maxAgeMs,
    });
    return { accepted: res.accepted, shouldPreemptActive: res.shouldPreemptActive, id };
  }

  private async dispatchMoment(params: {
    eventKey: string;
    eventType: string;
    subType?: string;
    priority: CommentaryPriority;
    tone: CommentaryTone;
    maxAgeMs: number;
    ballSeq: number;
    preferPair: boolean;
    ctx: CommentaryMatchContext | null;
    optionBLine: GeneratedCommentaryLine | null;
  }): Promise<void> {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang || this.paused) return;

    this.safeCutoverCheck();
    const createdAtMs = Date.now();
    const dedupe = this.enqueueDedupe(
      params.eventKey,
      params.eventType,
      params.priority,
      params.tone,
      params.maxAgeMs
    );
    if (!dedupe.accepted) return;

    if (dedupe.shouldPreemptActive) {
      this.llmClient.abortActive();
      this.audio.cancel();
      this.queue.markActiveComplete();
    } else if (this.dispatchInFlight && params.priority > 2) {
      this.queue.markActiveComplete(dedupe.id);
      return;
    }

    // Staleness guard: never speak old events after connectivity recovery
    if (Date.now() - createdAtMs > params.maxAgeMs) {
      this.queue.markActiveComplete(dedupe.id);
      return;
    }

    const mode = this.getMode();
    if (mode === 'off') return;

    const phase = params.ctx ? classifyMatchPhase(params.ctx) : 'middle';
    const pressure = params.ctx ? classifyPressureLevel(params.ctx) : 'medium';

    // Always select a local matched clip metadata entry for zero-cost fallback or offline playback
    const localMatch = this.clipSelector.select({
      lang,
      eventType: params.eventType,
      subType: params.subType,
      phase,
      pressure,
      preferPair: params.preferPair,
    });
    const fallbackLocalFiles = localMatch?.clips.map((c) => ({
      speaker: c.speaker,
      file: c.file,
    }));

    this.dispatchInFlight = true;
    try {
      let request: CommentaryUtteranceRequest | null = null;

      // Mode: Live -> Option A (Gemini LLM) + Gemini 3.8 TTS (solo or dual-speaker)
      if (mode === 'live' && params.ctx) {
        const llmRes = await this.llmClient.generate({
          language: lang,
          eventType: params.eventType,
          subType: params.subType,
          preferPair: params.preferPair,
          ballSeq: params.ballSeq,
          context: params.ctx,
          recentTurns: this.contextStore.getRecentTurns(6),
        });

        // Guard against stale late LLM response after language switch or newer delivery
        if (
          this.languageManager.getActiveSpeechLanguage() !== lang ||
          this.paused ||
          Date.now() - createdAtMs > params.maxAgeMs ||
          (params.ballSeq > 0 && params.ballSeq < this.contextStore.getLastProcessedBallSeq())
        ) {
          return;
        }

        if (llmRes && llmRes.turns.length > 0) {
          this.connectivity.recordLlmSuccess(llmRes.latencyMs);
          request = {
            eventKey: `${lang}:${params.eventKey}`,
            eventType: params.eventType,
            language: lang,
            priority: params.priority,
            tone: params.tone,
            ballSeq: params.ballSeq,
            createdAtMs,
            maxAgeMs: params.maxAgeMs,
            source: 'gemini_llm_tts',
            turns: llmRes.turns.map((t, idx) => ({
              speaker: t.speaker,
              text: t.text,
              delayMs: idx > 0 ? (t.delayMs ?? 340) : 0,
            })),
          };
        } else {
          this.connectivity.recordLlmFailure(
            true,
            Date.now(),
            this.llmClient.wasLastRateLimited() ? 60_000 : undefined
          );
        }
      }

      // Mode: Cloud Voice (or Live fallback when LLM failed while Gemini TTS is healthy)
      if (!this.offlineOnly && !request && this.connectivity.isTtsAvailable() && params.optionBLine?.text) {
        request = {
          eventKey: `${lang}:${params.eventKey}`,
          eventType: params.eventType,
          language: lang,
          priority: params.priority,
          tone: params.tone,
          ballSeq: params.ballSeq,
          createdAtMs,
          maxAgeMs: params.maxAgeMs,
          source: 'gemini_option_b_tts',
          turns: [{ speaker: 'lead', text: params.optionBLine.text, delayMs: 0 }],
        };
      }

      // Modes: Device Voice & Offline -> Local prerecorded MP3 (NO LLM calls, NO Web Speech API)
      if (!request && localMatch && localMatch.clips.length > 0) {
        request = {
          eventKey: `${lang}:${params.eventKey}`,
          eventType: params.eventType,
          language: lang,
          priority: params.priority,
          tone: params.tone,
          ballSeq: params.ballSeq,
          createdAtMs,
          maxAgeMs: params.maxAgeMs,
          source: 'local_clip',
          turns: localMatch.clips.map((c, idx) => ({
            speaker: c.speaker,
            file: c.file,
            delayMs: idx > 0 ? 380 : 0,
          })),
        };
      }

      if (!request) {
        // Silent skip when no audio is available — zero text fallback
        return;
      }

      const played = await this.audio.play(request, fallbackLocalFiles);
      if (played) {
        const lastSpeaker: CommentarySpeaker =
          request.turns[request.turns.length - 1]?.speaker ?? 'lead';
        this.contextStore.recordSpokenTurn({
          eventKey: request.eventKey,
          eventType: request.eventType,
          speaker: lastSpeaker,
          lang,
          mode: this.getMode(),
          summary: `${params.eventType}:${params.subType ?? 'general'}`,
          ballSeq: params.ballSeq,
          timestampMs: Date.now(),
        });
      }
    } finally {
      this.dispatchInFlight = false;
      this.queue.markActiveComplete(dedupe.id);
      this.emitUi();
    }
  }

  public processDeliveryOutcome(
    outcome: ShotOutcome,
    delivery: DeliverySpec | null,
    partialCtx: PartialMatchCtx,
    ballSeq: number
  ): void {
    this.contextStore.applyPreBallState(
      outcome.runs,
      outcome.isWide,
      outcome.isNoBall,
      Boolean(outcome.dismissal),
      partialCtx.legalBalls
    );
    this.contextStore.markBallProcessed(ballSeq);

    const fullCtx = this.contextStore.buildContext(partialCtx);
    const lang = this.languageManager.getActiveSpeechLanguage();

    if (lang) {
      const ballLine = this.generator.generateBallCommentary(outcome, delivery, fullCtx, lang);
      const decision = this.pacing.evaluate({
        eventType: ballLine.eventType,
        ctx: fullCtx,
        consecutiveSilentBalls: this.contextStore.getConsecutiveSilentBalls(),
        timeSinceLastSpokenMs:
          this.contextStore.getLastSpokenAtMs() > 0
            ? Date.now() - this.contextStore.getLastSpokenAtMs()
            : 99_999,
      });

      if (decision.shouldSpeak) {
        const subType = deriveSubType(ballLine.eventType, outcome, delivery, fullCtx);
        void this.dispatchMoment({
          eventKey: `ball:${ballSeq}`,
          eventType: ballLine.eventType,
          subType,
          priority: ballLine.priority,
          tone: ballLine.tone,
          maxAgeMs: 7_500,
          ballSeq,
          preferPair: decision.preferPair,
          ctx: fullCtx,
          optionBLine: ballLine,
        });
      } else {
        this.contextStore.recordSilentBall();
      }

      // Partnership milestone (mandatory)
      if (!outcome.dismissal) {
        const pStats = this.contextStore.getPartnershipStats();
        for (const ms of PARTNERSHIP_MILESTONES) {
          if (pStats.runs >= ms && this.contextStore.getLastPartnershipMilestone() < ms) {
            this.contextStore.setLastPartnershipMilestone(ms);
            const msLine = this.generator.generateMilestone(
              'partnership',
              '',
              ms,
              pStats.balls,
              lang
            );
            void this.dispatchMoment({
              eventKey: `partnership:${partialCtx.inningsNum}:${partialCtx.wickets}:${ms}`,
              eventType: 'partnership',
              subType: `stand_${ms}`,
              priority: msLine.priority,
              tone: msLine.tone,
              maxAgeMs: 11_000,
              ballSeq,
              preferPair: ms >= 50,
              ctx: fullCtx,
              optionBLine: msLine,
            });
            break;
          }
        }
      }

      // Collapse alert (3+ wickets in last 12 legal balls)
      if (outcome.dismissal && fullCtx.recentWicketsIn12Balls >= 3) {
        const colLine = this.generator.generateCollapseWarning(
          fullCtx.recentWicketsIn12Balls,
          fullCtx,
          lang
        );
        void this.dispatchMoment({
          eventKey: `collapse:${partialCtx.inningsNum}:${partialCtx.wickets}`,
          eventType: 'collapse',
          subType: 'collapse',
          priority: colLine.priority,
          tone: colLine.tone,
          maxAgeMs: 9_500,
          ballSeq,
          preferPair: true,
          ctx: fullCtx,
          optionBLine: colLine,
        });
      }
    }

    this.contextStore.applyPostBallMemory(
      outcome.runs,
      outcome.isFour,
      outcome.isSix,
      outcome.isWide,
      outcome.isNoBall,
      Boolean(outcome.dismissal)
    );
  }

  public emitMilestone(
    type: 'fifty' | 'century',
    batterName: string,
    runs: number,
    balls: number,
    _legalBalls: number
  ): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang) return;
    const line = this.generator.generateMilestone(type, batterName, runs, balls, lang);
    void this.dispatchMoment({
      eventKey: `milestone:${type}:${batterName}:${runs}`,
      eventType: type,
      subType: type,
      priority: line.priority,
      tone: line.tone,
      maxAgeMs: 14_000,
      ballSeq: this.contextStore.getLastProcessedBallSeq(),
      preferPair: true,
      ctx: null,
      optionBLine: line,
    });
  }

  public emitOverComplete(
    overNumber: number,
    overRuns: number,
    overWickets: number,
    bowlerName: string,
    nextBowlerName: string,
    partialCtx: PartialMatchCtx,
    powerplayOversLimit: number
  ): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang) return;
    const fullCtx = this.contextStore.buildContext(partialCtx);
    const line = this.generator.generateOverComplete(
      overNumber,
      overRuns,
      overWickets,
      bowlerName,
      nextBowlerName,
      fullCtx,
      lang
    );

    const subType =
      overRuns === 0
        ? 'maiden'
        : overWickets > 0
          ? 'wicket_over'
          : overRuns >= 12
            ? 'expensive'
            : 'tidy';

    void this.dispatchMoment({
      eventKey: `over:${partialCtx.inningsNum}:${overNumber}`,
      eventType: 'over_complete',
      subType,
      priority: line.priority,
      tone: line.tone,
      maxAgeMs: 12_000,
      ballSeq: this.contextStore.getLastProcessedBallSeq(),
      preferPair: overRuns >= 12 || overRuns <= 4,
      ctx: fullCtx,
      optionBLine: line,
    });

    if (this.contextStore.getLastPowerplayState() === true && !partialCtx.isPowerplay) {
      const ppLine = this.generator.generatePowerplayEvent(false, powerplayOversLimit, lang);
      void this.dispatchMoment({
        eventKey: `pp_end:${partialCtx.inningsNum}`,
        eventType: 'powerplay_end',
        subType: 'pp_end',
        priority: ppLine.priority,
        tone: ppLine.tone,
        maxAgeMs: 12_000,
        ballSeq: this.contextStore.getLastProcessedBallSeq(),
        preferPair: true,
        ctx: fullCtx,
        optionBLine: ppLine,
      });
    }
    this.contextStore.setLastPowerplayState(partialCtx.isPowerplay);

    const maxBalls = Math.max(1, partialCtx.maxOvers * 6);
    const ballsLeft = Math.max(0, maxBalls - partialCtx.legalBalls);
    const bracket =
      ballsLeft === 6
        ? 'last_1'
        : ballsLeft === 12
          ? 'last_2'
          : partialCtx.targetRuns !== null
            ? `chase_${Math.floor((Math.max(0, partialCtx.targetRuns - partialCtx.runs) / Math.max(1, ballsLeft)) * 2)}`
            : `inn_${Math.floor(overNumber / 3)}`;

    if (bracket !== this.contextStore.getLastSituationBracket() && ballsLeft > 0) {
      const sitLine = this.generator.generateSituationLine(fullCtx, lang);
      if (sitLine) {
        this.contextStore.setLastSituationBracket(bracket);
        void this.dispatchMoment({
          eventKey: `sit:${partialCtx.inningsNum}:${bracket}`,
          eventType: sitLine.eventType,
          subType: ballsLeft === 6 ? 'final_over' : undefined,
          priority: sitLine.priority,
          tone: sitLine.tone,
          maxAgeMs: 12_000,
          ballSeq: this.contextStore.getLastProcessedBallSeq(),
          preferPair: ballsLeft === 6,
          ctx: fullCtx,
          optionBLine: sitLine,
        });
      }
    }
  }

  public emitNewBatter(batterName: string, partialCtx: PartialMatchCtx): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang) return;
    const fullCtx = this.contextStore.buildContext(partialCtx);
    const line = this.generator.generateNewBatter(batterName, fullCtx, lang);
    void this.dispatchMoment({
      eventKey: `new_batter:${partialCtx.inningsNum}:${partialCtx.wickets}`,
      eventType: 'new_batter',
      subType: classifyPressureLevel(fullCtx) === 'high' || classifyPressureLevel(fullCtx) === 'clutch' ? 'pressure' : 'calm',
      priority: line.priority,
      tone: line.tone,
      maxAgeMs: 10_000,
      ballSeq: this.contextStore.getLastProcessedBallSeq(),
      preferPair: false,
      ctx: fullCtx,
      optionBLine: line,
    });
  }

  public emitToss(winnerTeam: string, decision: 'bat' | 'bowl'): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang) return;
    const line = this.generator.generateToss(winnerTeam, decision, lang);
    void this.dispatchMoment({
      eventKey: `toss:${winnerTeam}:${decision}`,
      eventType: 'toss',
      subType: decision === 'bat' ? 'bat_first' : 'bowl_first',
      priority: line.priority,
      tone: line.tone,
      maxAgeMs: 12_000,
      ballSeq: 0,
      preferPair: true,
      ctx: null,
      optionBLine: line,
    });
  }

  public emitInningsStart(
    inningsNum: 1 | 2,
    battingTeam: string,
    overs: number,
    targetRuns: number | null,
    powerplayOversLimit: number
  ): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang) return;
    this.contextStore.setLastPowerplayState(powerplayOversLimit > 0);
    const line = this.generator.generateInningsStart(inningsNum, battingTeam, overs, targetRuns, lang);
    void this.dispatchMoment({
      eventKey: `inn_start:${inningsNum}`,
      eventType: 'innings_start',
      subType: inningsNum === 2 ? 'second_chase' : 'first',
      priority: line.priority,
      tone: line.tone,
      maxAgeMs: 12_000,
      ballSeq: 0,
      preferPair: true,
      ctx: null,
      optionBLine: line,
    });
  }

  public emitInningsBreak(firstInningsRuns: number, maxOvers: number): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang) return;
    const rpo = firstInningsRuns / Math.max(1, maxOvers);
    const subType = rpo >= 9.5 ? 'big_total' : rpo <= 6.2 ? 'low_total' : 'competitive';
    void this.dispatchMoment({
      eventKey: `inn_break:${firstInningsRuns}`,
      eventType: 'innings_break',
      subType,
      priority: 3,
      tone: 'calm',
      maxAgeMs: 16_000,
      ballSeq: this.contextStore.getLastProcessedBallSeq(),
      preferPair: true,
      ctx: null,
      optionBLine: null,
    });
  }

  public emitMatchEnd(
    winnerTeam: string | null,
    isTie: boolean,
    summaryDetail: string,
    _legalBalls: number
  ): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang) return;
    const line = this.generator.generateMatchEnd(winnerTeam, isTie, summaryDetail, lang);
    void this.dispatchMoment({
      eventKey: `match_end:${winnerTeam ?? 'tie'}`,
      eventType: isTie ? 'match_end' : 'match_win',
      subType: isTie ? 'tie' : 'close_win',
      priority: line.priority,
      tone: line.tone,
      maxAgeMs: 16_000,
      ballSeq: this.contextStore.getLastProcessedBallSeq(),
      preferPair: true,
      ctx: null,
      optionBLine: line,
    });
  }
}
