import type { DeliverySpec, ShotOutcome } from '../types';
import { CommentaryAudioEngine } from './commentaryAudioEngine';
import { CommentaryClipSelector } from './commentaryClipSelector';
import { CommentaryConnectivityMonitor } from './commentaryConnectivity';
import {
  CommentaryContextStore,
  type PartialCommentaryContext,
  classifyMatchPhase,
  classifyPressureLevel,
} from './commentaryContextStore';
import { CommentaryConversationManager } from './commentaryConversationManager';
import { CommentaryDecisionEngine } from './commentaryDecisionEngine';
import {
  CommentaryGenerator,
  type CommentaryMatchContext,
  type GeneratedCommentaryLine,
} from './commentaryGenerator';
import { CommentaryLanguageManager } from './commentaryLanguageManager';
import { CommentaryLlmClient } from './commentaryLlmClient';
import { CommentaryMemoryManager } from './commentaryMemory';
import { CommentaryPacing } from './commentaryPacing';
import { CommentaryQueue, type CommentaryPriority, type CommentaryTone } from './commentaryQueue';
import { CommentaryScheduler } from './commentaryScheduler';
import type { CommentaryConfig, CommentaryLanguage } from './commentarySettings';
import type {
  ActiveConversationThread,
  AudioOnlyUiSnapshot,
  CommentaryDecision,
  CommentaryMode,
  CommentarySpeaker,
  CommentaryUtteranceRequest,
  GeneratedDialogueTurn,
  MatchLifecyclePhase,
  TopicCategory,
} from './commentaryTypes';

export type CommentaryUiSnapshot = AudioOnlyUiSnapshot;

type UiListener = (snapshot: AudioOnlyUiSnapshot) => void;

const PARTNERSHIP_MILESTONES = [25, 50, 75, 100, 150];

export interface PlannedBroadcastRecord {
  eventKey: string;
  eventType: string;
  decision: CommentaryDecision;
  mode: CommentaryMode;
  turns: GeneratedDialogueTurn[];
  ballSeq: number;
  timestampMs: number;
  source: CommentaryUtteranceRequest['source'] | 'deterministic_script_only';
}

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
 * EventReactionManager & Advanced Realistic Cricket Commentary Orchestrator.
 * - Coordinates MatchContextManager, CommentaryMemoryManager, CommentaryDecisionEngine,
 *   CommentaryConversationManager, CommentaryScheduler, CommentaryLlmClient,
 *   CommentaryGenerator (deterministic offline conversation engine), and AudioQueue/AudioEngine.
 * - Supports Online (Gemini LLM + TTS) and Offline (deterministic conversational engine + local clips)
 *   with automatic connectivity detection and non-disruptive switching.
 * - Preserves audio-only UI invariant (zero captions/subtitles/transcripts in UI).
 * - Preserves Nitin (lead) and Jocelyn (analyst) voice identities without Web Speech API.
 */
export class CommentaryEventManager {
  public readonly languageManager: CommentaryLanguageManager;
  public readonly generator: CommentaryGenerator;
  public readonly queue: CommentaryQueue;
  public readonly contextStore: CommentaryContextStore;
  public readonly memory: CommentaryMemoryManager;
  public readonly pacing: CommentaryPacing;
  public readonly decisionEngine: CommentaryDecisionEngine;
  public readonly conversationManager: CommentaryConversationManager;
  public readonly scheduler: CommentaryScheduler;
  public readonly connectivity: CommentaryConnectivityMonitor;
  public readonly clipSelector: CommentaryClipSelector;
  public readonly llmClient: CommentaryLlmClient;
  public readonly audio: CommentaryAudioEngine;

  private listeners = new Set<UiListener>();
  private paused = false;
  private seq = 0;
  private dispatchInFlight = false;
  private readonly offlineOnly: boolean;
  private plannedHistory: PlannedBroadcastRecord[] = [];
  private decisionHistory: CommentaryDecision[] = [];
  private betweenBallSeq = 0;

  constructor(
    initialConfig: CommentaryConfig = { language: 'en', enabled: true, volume: 0.9 },
    deps?: {
      offlineOnly?: boolean;
      rng?: () => number;
      connectivity?: CommentaryConnectivityMonitor;
      clipSelector?: CommentaryClipSelector;
      llmClient?: CommentaryLlmClient;
      pacing?: CommentaryPacing;
      audio?: CommentaryAudioEngine;
    }
  ) {
    this.offlineOnly =
      deps?.offlineOnly ?? (deps?.connectivity ? false : typeof window === 'undefined');
    const initLang: CommentaryLanguage = initialConfig.enabled ? initialConfig.language : 'off';
    const rng = deps?.rng ?? Math.random;

    this.languageManager = new CommentaryLanguageManager(initLang);
    this.generator = new CommentaryGenerator(this.languageManager, rng);
    this.queue = new CommentaryQueue(4);
    this.contextStore = new CommentaryContextStore();
    this.memory = new CommentaryMemoryManager();
    this.pacing = deps?.pacing ?? new CommentaryPacing(rng);
    this.decisionEngine = new CommentaryDecisionEngine(this.pacing, rng);
    this.conversationManager = new CommentaryConversationManager();
    this.connectivity =
      deps?.connectivity ?? new CommentaryConnectivityMonitor({ offlineOnly: this.offlineOnly });
    this.connectivity.setEnabled(initLang !== 'off');
    this.clipSelector = deps?.clipSelector ?? new CommentaryClipSelector(undefined, rng);
    this.llmClient = deps?.llmClient ?? new CommentaryLlmClient();
    this.audio =
      deps?.audio ??
      new CommentaryAudioEngine({
        onSpeakerChange: () => this.emitUi(),
        onTtsSuccess: (ttfb) => this.connectivity.recordTtsSuccess(ttfb),
        onTtsFailure: (hard, rateLimited) =>
          this.connectivity.recordTtsFailure(hard, Date.now(), rateLimited ? 60_000 : undefined),
        onPlaybackComplete: () => {
          this.scheduler.notifyPlaybackFinished();
          this.emitUi();
        },
      });

    this.scheduler = new CommentaryScheduler({
      isPaused: () => this.paused,
      isEnabled: () => this.languageManager.isEnabled(),
      isSpeaking: () => this.audio.isSpeaking() || this.dispatchInFlight,
      onBetweenBallTrigger: () => {
        void this.evaluateAndDispatchBetweenBall();
      },
    });

    this.audio.configure(initLang !== 'off', initialConfig.volume);
    this.connectivity.subscribeMode(() => this.emitUi());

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
      this.scheduler.cancelPending();
      this.llmClient.abortActive();
      this.queue.clear(true);
      this.audio.cancel();
      this.emitUi();
      return;
    }

    if (langChanged) {
      this.scheduler.cancelPending();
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

  public setLifecyclePhase(phase: MatchLifecyclePhase): void {
    if (phase === 'flight' || phase === 'bowling_release') {
      this.conversationManager.markInterruptedByLiveBall();
      const active = this.queue.getActive();
      if (active && active.eventType.startsWith('between_ball')) {
        this.llmClient.abortActive();
        this.audio.cancel();
        this.queue.markActiveComplete(active.id);
      }
    }
    this.scheduler.setLifecyclePhase(phase);
  }

  public resetInnings(): void {
    this.scheduler.cancelPending();
    this.llmClient.abortActive();
    this.contextStore.resetInnings();
    this.memory.resetInnings();
    this.conversationManager.resetInnings();
    this.queue.resetAll();
    this.audio.cancel();
    this.betweenBallSeq = 0;
    this.emitUi();
  }

  public resetMatch(): void {
    this.resetInnings();
    this.generator.reset();
    this.clipSelector.resetHistory();
    this.conversationManager.resetMatch();
    this.plannedHistory = [];
    this.decisionHistory = [];
    this.emitUi();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.scheduler.cancelPending();
      this.llmClient.abortActive();
    } else {
      this.scheduler.notifyPlaybackFinished(1_400);
    }
    this.audio.setPaused(paused);
    this.emitUi();
  }

  public stop(): void {
    this.scheduler.cancelPending();
    this.llmClient.abortActive();
    this.queue.clear(true);
    this.audio.cancel();
    this.emitUi();
  }

  public destroy(): void {
    this.scheduler.destroy();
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

  public getPlannedHistory(): ReadonlyArray<PlannedBroadcastRecord> {
    return this.plannedHistory;
  }

  public getLastPlannedBroadcast(): PlannedBroadcastRecord | null {
    return this.plannedHistory[this.plannedHistory.length - 1] ?? null;
  }

  public getDecisionHistory(): ReadonlyArray<CommentaryDecision> {
    return this.decisionHistory;
  }

  public getActiveThread(): ActiveConversationThread | null {
    return this.conversationManager.getActiveThread();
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

  private recordPlannedBroadcast(record: PlannedBroadcastRecord): void {
    this.plannedHistory.push(record);
    if (this.plannedHistory.length > 200) {
      this.plannedHistory.shift();
    }
  }

  private async dispatchMoment(params: {
    eventKey: string;
    eventType: string;
    subType?: string;
    decision: CommentaryDecision;
    maxAgeMs: number;
    ballSeq: number;
    ctx: CommentaryMatchContext | null;
    deterministicTurns: GeneratedDialogueTurn[];
    clipEventType?: string;
  }): Promise<void> {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang || this.paused) return;

    this.safeCutoverCheck();
    const createdAtMs = Date.now();
    const dedupe = this.enqueueDedupe(
      params.eventKey,
      params.eventType,
      params.decision.priority,
      params.decision.tone,
      params.maxAgeMs
    );
    if (!dedupe.accepted) return;

    if (dedupe.shouldPreemptActive) {
      this.llmClient.abortActive();
      this.audio.cancel();
      this.queue.markActiveComplete();
    } else if (this.dispatchInFlight && params.decision.priority > 2) {
      this.queue.markActiveComplete(dedupe.id);
      return;
    }

    if (Date.now() - createdAtMs > params.maxAgeMs) {
      this.queue.markActiveComplete(dedupe.id);
      return;
    }

    const mode = this.getMode();
    if (mode === 'off') {
      this.queue.markActiveComplete(dedupe.id);
      return;
    }

    const phase = params.ctx ? classifyMatchPhase(params.ctx) : 'middle';
    const pressure = params.ctx ? classifyPressureLevel(params.ctx) : 'medium';
    const preferPair = params.decision.targetTurns >= 2;
    const clipEvent = params.clipEventType ?? params.eventType;

    const localMatch = this.clipSelector.select({
      lang,
      eventType: clipEvent,
      subType: params.subType,
      phase,
      pressure,
      preferPair,
    });
    const fallbackLocalFiles = localMatch?.clips.map((c) => ({
      speaker: c.speaker,
      file: c.file,
    }));

    const avoidNames: string[] = [];
    if (params.ctx) {
      if (!this.memory.shouldUsePlayerName(params.ctx.strikerName, params.ballSeq, 2)) {
        avoidNames.push(params.ctx.strikerName);
      }
      if (!this.memory.shouldUsePlayerName(params.ctx.bowlerName, params.ballSeq, 2)) {
        avoidNames.push(params.ctx.bowlerName);
      }
    }

    this.dispatchInFlight = true;
    try {
      let request: CommentaryUtteranceRequest | null = null;
      let resolvedTurns: GeneratedDialogueTurn[] = params.deterministicTurns;
      let resolvedSource: PlannedBroadcastRecord['source'] = 'deterministic_script_only';

      // ONLINE MODE -> Option A (Gemini LLM dynamic multi-turn conversation) + Gemini TTS
      if (mode === 'live' && params.ctx) {
        const llmRes = await this.llmClient.generate({
          language: lang,
          eventType: params.eventType,
          subType: params.subType,
          category: params.decision.category,
          topic: params.decision.topic,
          conversationStyle: params.decision.conversationStyle,
          startingSpeaker: params.decision.startingSpeaker,
          targetTurns: Math.max(1, Math.min(4, params.decision.targetTurns)),
          preferPair,
          includeScore: this.memory.shouldMentionScore(params.ballSeq, 4),
          avoidPlayerNames: avoidNames,
          ballSeq: params.ballSeq,
          context: params.ctx,
          recentTurns: this.memory.getRecentTurns(6),
        });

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
          resolvedTurns = llmRes.turns;
          resolvedSource = 'gemini_llm_tts';
          request = {
            eventKey: `${lang}:${params.eventKey}`,
            eventType: params.eventType,
            language: lang,
            priority: params.decision.priority,
            tone: params.decision.tone,
            ballSeq: params.ballSeq,
            createdAtMs,
            maxAgeMs: params.maxAgeMs,
            source: 'gemini_llm_tts',
            turns: llmRes.turns.map((t, idx) => ({
              speaker: t.speaker,
              text: t.text,
              delayMs: idx > 0 ? (t.delayMs ?? 330) : 0,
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

      // CLOUD VOICE (or Online fallback if LLM failed while Gemini TTS healthy):
      // Deterministic multi-turn Nitin + Jocelyn dialogue voiced by Gemini TTS
      if (
        !this.offlineOnly &&
        !request &&
        this.connectivity.isTtsAvailable() &&
        params.deterministicTurns.length > 0
      ) {
        resolvedTurns = params.deterministicTurns;
        resolvedSource = 'gemini_option_b_tts';
        request = {
          eventKey: `${lang}:${params.eventKey}`,
          eventType: params.eventType,
          language: lang,
          priority: params.decision.priority,
          tone: params.decision.tone,
          ballSeq: params.ballSeq,
          createdAtMs,
          maxAgeMs: params.maxAgeMs,
          source: 'gemini_option_b_tts',
          turns: params.deterministicTurns.map((t, idx) => ({
            speaker: t.speaker,
            text: t.text,
            delayMs: idx > 0 ? (t.delayMs ?? 330) : 0,
          })),
        };
      }

      // OFFLINE / DEVICE VOICE -> Local prerecorded MP3 clips + full memory/conversation tracking
      if (!request && localMatch && localMatch.clips.length > 0) {
        resolvedTurns = params.deterministicTurns;
        resolvedSource = 'local_clip';
        request = {
          eventKey: `${lang}:${params.eventKey}`,
          eventType: params.eventType,
          language: lang,
          priority: params.decision.priority,
          tone: params.decision.tone,
          ballSeq: params.ballSeq,
          createdAtMs,
          maxAgeMs: params.maxAgeMs,
          source: 'local_clip',
          turns: localMatch.clips.map((c, idx) => ({
            speaker: c.speaker,
            file: c.file,
            delayMs: idx > 0 ? 360 : 0,
          })),
        };
      }

      const nowMs = Date.now();
      const overNum = params.ctx ? Math.floor(params.ctx.legalBalls / 6) : 0;
      const playerNames = params.ctx
        ? [params.ctx.strikerName, params.ctx.nonStrikerName, params.ctx.bowlerName]
        : [];

      if (resolvedTurns.length > 0) {
        this.memory.recordDialogueTurns({
          eventKey: `${lang}:${params.eventKey}`,
          eventType: params.eventType,
          category: params.decision.category,
          topic: params.decision.topic,
          style: params.decision.conversationStyle,
          lang,
          mode,
          ballSeq: params.ballSeq,
          overNumber: overNum,
          timestampMs: nowMs,
          turns: resolvedTurns,
          playerNamesInContext: playerNames,
        });
        this.recordPlannedBroadcast({
          eventKey: `${lang}:${params.eventKey}`,
          eventType: params.eventType,
          decision: params.decision,
          mode,
          turns: resolvedTurns,
          ballSeq: params.ballSeq,
          timestampMs: nowMs,
          source: resolvedSource,
        });
      }

      if (!request) {
        return;
      }

      const played = await this.audio.play(request, fallbackLocalFiles);
      const lastSpeaker: CommentarySpeaker =
        resolvedTurns[resolvedTurns.length - 1]?.speaker ?? 'lead';
      if (played) {
        this.contextStore.recordSpokenTurn({
          eventKey: request.eventKey,
          eventType: request.eventType,
          category: params.decision.category,
          topic: params.decision.topic,
          speaker: lastSpeaker,
          lang,
          mode: this.getMode(),
          summary: resolvedTurns.map((t) => t.text).join(' ').slice(0, 80),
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
    partialCtx: PartialCommentaryContext,
    ballSeq: number
  ): void {
    this.scheduler.setLifecyclePhase('result');
    this.contextStore.applyPreBallState(
      outcome.runs,
      outcome.isWide,
      outcome.isNoBall ?? false,
      Boolean(outcome.dismissal),
      partialCtx.legalBalls,
      partialCtx.bowlerName,
      partialCtx.bowlerStyle,
      Boolean(outcome.isFour || outcome.isSix)
    );
    this.contextStore.markBallProcessed(ballSeq);

    const fullCtx = this.contextStore.buildContext(partialCtx);
    const lang = this.languageManager.getActiveSpeechLanguage();

    if (lang && !this.paused) {
      const baseLine = this.generator.generateBallCommentary(outcome, delivery, fullCtx, lang);
      const decision = this.decisionEngine.evaluateDelivery({
        eventType: baseLine.eventType,
        outcome,
        delivery,
        ctx: fullCtx,
        memory: this.memory,
        ballSeq,
        consecutiveSilentBalls: this.contextStore.getConsecutiveSilentBalls(),
        timeSinceLastSpokenMs:
          this.contextStore.getLastSpokenAtMs() > 0
            ? Date.now() - this.contextStore.getLastSpokenAtMs()
            : 99_999,
        lifecyclePhase: this.scheduler.getLifecyclePhase(),
      });
      this.decisionHistory.push(decision);
      if (this.decisionHistory.length > 200) this.decisionHistory.shift();

      if (decision.shouldSpeak) {
        const subType = deriveSubType(baseLine.eventType, outcome, delivery, fullCtx);
        const { speakers } = this.conversationManager.planSpeakerSequence(decision, ballSeq);
        const includeScore =
          decision.priority <= 1 || this.memory.shouldMentionScore(ballSeq, 4);
        const turns = this.generator.generateConversationalBallDialogue({
          outcome,
          delivery,
          ctx: fullCtx,
          lang,
          decision,
          speakerSequence: speakers,
          includeScore,
          useStrikerName: this.memory.shouldUsePlayerName(fullCtx.strikerName, ballSeq, 2),
          useBowlerName: this.memory.shouldUsePlayerName(fullCtx.bowlerName, ballSeq, 2),
          recentStems: this.memory.getRecentStems(),
        });

        this.contextStore.recordSpokenTurn({
          eventKey: `${lang}:ball:${ballSeq}`,
          eventType: baseLine.eventType,
          category: decision.category,
          topic: decision.topic,
          speaker: speakers[speakers.length - 1] ?? 'lead',
          lang,
          mode: this.getMode(),
          summary: turns[0]?.text ?? baseLine.text,
          ballSeq,
          timestampMs: Date.now(),
        });

        void this.dispatchMoment({
          eventKey: `ball:${ballSeq}`,
          eventType: baseLine.eventType,
          subType,
          decision,
          maxAgeMs: 7_500,
          ballSeq,
          ctx: fullCtx,
          deterministicTurns: turns,
        });
      } else {
        this.contextStore.recordSilentBall();
      }

      // Partnership milestone
      if (!outcome.dismissal) {
        const pStats = this.contextStore.getPartnershipStats();
        for (const ms of PARTNERSHIP_MILESTONES) {
          if (pStats.runs >= ms && this.contextStore.getLastPartnershipMilestone() < ms) {
            this.contextStore.setLastPartnershipMilestone(ms);
            const msDecision = this.decisionEngine.evaluateSpecialEvent({
              eventType: 'partnership',
              ctx: fullCtx,
              memory: this.memory,
              ballSeq,
              preferPair: ms >= 50,
            });
            const { speakers } = this.conversationManager.planSpeakerSequence(msDecision, ballSeq);
            const turns = this.generator.generateConversationalTopicDialogue({
              topic: 'partnership',
              ctx: fullCtx,
              lang,
              decision: msDecision,
              speakerSequence: speakers,
              includeScore: false,
            });
            void this.dispatchMoment({
              eventKey: `partnership:${partialCtx.inningsNum}:${partialCtx.wickets}:${ms}`,
              eventType: 'partnership',
              subType: `stand_${ms}`,
              decision: msDecision,
              maxAgeMs: 11_000,
              ballSeq,
              ctx: fullCtx,
              deterministicTurns: turns,
            });
            break;
          }
        }
      }

      // Collapse alert (3+ wickets in last 12 legal balls)
      if (outcome.dismissal && fullCtx.recentWicketsIn12Balls >= 3) {
        const colDecision = this.decisionEngine.evaluateSpecialEvent({
          eventType: 'collapse',
          ctx: fullCtx,
          memory: this.memory,
          ballSeq,
          preferPair: true,
        });
        const { speakers } = this.conversationManager.planSpeakerSequence(colDecision, ballSeq);
        const turns = this.generator.generateConversationalTopicDialogue({
          topic: 'collapse',
          ctx: fullCtx,
          lang,
          decision: colDecision,
          speakerSequence: speakers,
          includeScore: true,
        });
        void this.dispatchMoment({
          eventKey: `collapse:${partialCtx.inningsNum}:${partialCtx.wickets}`,
          eventType: 'collapse',
          subType: 'collapse',
          decision: colDecision,
          maxAgeMs: 9_500,
          ballSeq,
          ctx: fullCtx,
          deterministicTurns: turns,
        });
      }
    }

    this.contextStore.applyPostBallMemory(
      outcome.runs,
      outcome.isFour,
      outcome.isSix,
      outcome.isWide,
      Boolean(outcome.isNoBall),
      Boolean(outcome.dismissal)
    );
  }

  /**
   * Evaluates & optionally dispatches continuous between-ball analysis or
   * thread continuation during safe gaps ('ready', 'over_break', 'innings_break').
   * Returns true if commentary was triggered, false if skipped cleanly.
   */
  public async evaluateAndDispatchBetweenBall(nowMs = Date.now()): Promise<boolean> {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang || this.paused) return false;

    const ctx = this.contextStore.getLatestContext();
    const ballSeq = this.contextStore.getLastProcessedBallSeq();
    const decision = this.decisionEngine.evaluateBetweenBallGap({
      ctx,
      memory: this.memory,
      activeThread: this.conversationManager.getActiveThread(),
      lifecyclePhase: this.scheduler.getLifecyclePhase(),
      ballSeq,
      timeSinceLastSpokenMs:
        this.contextStore.getLastSpokenAtMs() > 0
          ? nowMs - this.contextStore.getLastSpokenAtMs()
          : 99_999,
    });

    if (!decision.shouldSpeak || !decision.factVerified || decision.yieldToLiveBall) {
      return false;
    }

    this.decisionHistory.push(decision);
    if (this.decisionHistory.length > 200) this.decisionHistory.shift();

    const { speakers } = this.conversationManager.planSpeakerSequence(decision, ballSeq, nowMs);
    const includeScore = this.memory.shouldMentionScore(ballSeq, 4);
    const turns = this.generator.generateConversationalTopicDialogue({
      topic: decision.topic,
      ctx,
      lang,
      decision,
      speakerSequence: speakers,
      includeScore,
    });

    const seqId = ++this.betweenBallSeq;
    const clipFallbackEvent =
      decision.topic === 'chase_equation'
        ? 'run_chase'
        : decision.topic === 'final_overs'
          ? 'last_over'
          : decision.topic === 'partnership'
            ? 'partnership'
            : 'situation';

    await this.dispatchMoment({
      eventKey: `between_ball:${ballSeq}:${seqId}:${decision.topic}`,
      eventType: 'between_ball',
      subType: decision.topic,
      clipEventType: clipFallbackEvent,
      decision,
      maxAgeMs: 9_000,
      ballSeq,
      ctx,
      deterministicTurns: turns,
    });
    return true;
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
    const ctx = this.contextStore.getLatestContext();
    const ballSeq = this.contextStore.getLastProcessedBallSeq();
    const decision = this.decisionEngine.evaluateSpecialEvent({
      eventType: type,
      ctx,
      memory: this.memory,
      ballSeq,
      preferPair: true,
    });
    const { speakers } = this.conversationManager.planSpeakerSequence(decision, ballSeq);
    const line = this.generator.generateMilestone(type, batterName, runs, balls, lang);
    const turns = this.generator.generateConversationalTopicDialogue({
      topic: 'milestone',
      ctx,
      lang,
      decision,
      speakerSequence: speakers,
      includeScore: false,
      extra: { batterName, overRuns: runs },
    });
    if (turns.length > 0) turns[0].text = line.text;

    void this.dispatchMoment({
      eventKey: `milestone:${type}:${batterName}:${runs}`,
      eventType: type,
      subType: type,
      decision,
      maxAgeMs: 14_000,
      ballSeq,
      ctx,
      deterministicTurns: turns,
    });
  }

  public emitOverComplete(
    overNumber: number,
    overRuns: number,
    overWickets: number,
    bowlerName: string,
    nextBowlerName: string,
    partialCtx: PartialCommentaryContext,
    powerplayOversLimit: number
  ): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    this.contextStore.recordOverCompleted({
      overNumber,
      runs: overRuns,
      wickets: overWickets,
      bowlerName,
      bowlerStyle: partialCtx.bowlerStyle,
    });

    if (!lang) return;
    this.scheduler.setLifecyclePhase('over_break');
    const fullCtx = this.contextStore.buildContext(partialCtx);
    const ballSeq = this.contextStore.getLastProcessedBallSeq();

    const decision = this.decisionEngine.evaluateSpecialEvent({
      eventType: 'over_complete',
      ctx: fullCtx,
      memory: this.memory,
      ballSeq,
      preferPair: overRuns >= 10 || overRuns <= 5 || overWickets > 0,
    });
    const { speakers } = this.conversationManager.planSpeakerSequence(decision, ballSeq);
    const turns = this.generator.generateConversationalTopicDialogue({
      topic: 'over_review',
      ctx: fullCtx,
      lang,
      decision,
      speakerSequence: speakers,
      includeScore: true,
      extra: {
        overNumber,
        overRuns,
        overWickets,
        bowlerName,
        nextBowlerName,
      },
    });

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
      decision,
      maxAgeMs: 12_000,
      ballSeq,
      ctx: fullCtx,
      deterministicTurns: turns,
    });

    if (this.contextStore.getLastPowerplayState() === true && !partialCtx.isPowerplay) {
      const ppDecision = this.decisionEngine.evaluateSpecialEvent({
        eventType: 'powerplay_end',
        ctx: fullCtx,
        memory: this.memory,
        ballSeq,
        preferPair: true,
      });
      const { speakers: ppSpeakers } = this.conversationManager.planSpeakerSequence(ppDecision, ballSeq);
      const ppLine = this.generator.generatePowerplayEvent(false, powerplayOversLimit, lang);
      const ppTurns = this.generator.generateConversationalTopicDialogue({
        topic: 'powerplay_tactics',
        ctx: fullCtx,
        lang,
        decision: ppDecision,
        speakerSequence: ppSpeakers,
        includeScore: false,
      });
      if (ppTurns.length > 0) ppTurns[0].text = ppLine.text;

      void this.dispatchMoment({
        eventKey: `pp_end:${partialCtx.inningsNum}`,
        eventType: 'powerplay_end',
        subType: 'pp_end',
        decision: ppDecision,
        maxAgeMs: 12_000,
        ballSeq,
        ctx: fullCtx,
        deterministicTurns: ppTurns,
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
        const ev = sitLine.eventType as 'situation' | 'last_over' | 'run_chase';
        const sitDecision = this.decisionEngine.evaluateSpecialEvent({
          eventType: ev,
          ctx: fullCtx,
          memory: this.memory,
          ballSeq,
          preferPair: ballsLeft === 6,
        });
        const { speakers: sitSpeakers } = this.conversationManager.planSpeakerSequence(
          sitDecision,
          ballSeq
        );
        const topic: TopicCategory =
          ballsLeft <= 6 ? 'final_overs' : partialCtx.targetRuns !== null ? 'chase_equation' : 'momentum_shift';
        const sitTurns = this.generator.generateConversationalTopicDialogue({
          topic,
          ctx: fullCtx,
          lang,
          decision: sitDecision,
          speakerSequence: sitSpeakers,
          includeScore: false,
        });
        if (sitTurns.length > 0) sitTurns[0].text = sitLine.text;

        void this.dispatchMoment({
          eventKey: `sit:${partialCtx.inningsNum}:${bracket}`,
          eventType: sitLine.eventType,
          subType: ballsLeft === 6 ? 'final_over' : undefined,
          decision: sitDecision,
          maxAgeMs: 12_000,
          ballSeq,
          ctx: fullCtx,
          deterministicTurns: sitTurns,
        });
      }
    }
  }

  public emitNewBatter(batterName: string, partialCtx: PartialCommentaryContext): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang) return;
    const fullCtx = this.contextStore.buildContext(partialCtx);
    const ballSeq = this.contextStore.getLastProcessedBallSeq();
    const decision = this.decisionEngine.evaluateSpecialEvent({
      eventType: 'new_batter',
      ctx: fullCtx,
      memory: this.memory,
      ballSeq,
      preferPair: classifyPressureLevel(fullCtx) !== 'low',
    });
    const { speakers } = this.conversationManager.planSpeakerSequence(decision, ballSeq);
    const turns = this.generator.generateConversationalTopicDialogue({
      topic: 'new_batter',
      ctx: fullCtx,
      lang,
      decision,
      speakerSequence: speakers,
      includeScore: true,
      extra: { batterName },
    });

    void this.dispatchMoment({
      eventKey: `new_batter:${partialCtx.inningsNum}:${partialCtx.wickets}`,
      eventType: 'new_batter',
      subType:
        classifyPressureLevel(fullCtx) === 'high' || classifyPressureLevel(fullCtx) === 'clutch'
          ? 'pressure'
          : 'calm',
      decision,
      maxAgeMs: 10_000,
      ballSeq,
      ctx: fullCtx,
      deterministicTurns: turns,
    });
  }

  public emitToss(winnerTeam: string, decisionChoice: 'bat' | 'bowl'): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang) return;
    const line = this.generator.generateToss(winnerTeam, decisionChoice, lang);
    const decision = this.decisionEngine.evaluateSpecialEvent({
      eventType: 'toss',
      ctx: null,
      memory: this.memory,
      ballSeq: 0,
      preferPair: true,
    });
    const turns: GeneratedDialogueTurn[] = [
      { speaker: 'lead', text: line.text, emotion: 'focused', delayMs: 0 },
      {
        speaker: 'analyst',
        text:
          lang === 'hi'
            ? 'पिच और हालात को देखते हुए यह फैसला काफी रोचक साबित हो सकता है।'
            : `Interesting call given the surface — those first two overs will tell us plenty.`,
        emotion: 'focused',
        delayMs: 320,
      },
    ];
    void this.dispatchMoment({
      eventKey: `toss:${winnerTeam}:${decisionChoice}`,
      eventType: 'toss',
      subType: decisionChoice === 'bat' ? 'bat_first' : 'bowl_first',
      decision,
      maxAgeMs: 12_000,
      ballSeq: 0,
      ctx: null,
      deterministicTurns: turns,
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
    const decision = this.decisionEngine.evaluateSpecialEvent({
      eventType: 'innings_start',
      ctx: null,
      memory: this.memory,
      ballSeq: 0,
      preferPair: true,
    });
    const turns: GeneratedDialogueTurn[] = [
      { speaker: 'lead', text: line.text, emotion: 'focused', delayMs: 0 },
      {
        speaker: 'analyst',
        text:
          lang === 'hi'
            ? inningsNum === 2
              ? 'लक्ष्य सामने है, अब शुरुआत में संभलकर और तेज़ी के बीच संतुलन बनाना होगा।'
              : 'नए बल्लेबाज और नई गेंद — शुरुआती ओवर दोनों टीमों के लिए अहम होंगे।'
            : inningsNum === 2 && targetRuns !== null
              ? `With ${targetRuns} on the board, a clean powerplay foundation makes all the difference.`
              : `Fresh ball, fresh pitch — setting the right tempo early is the priority.`,
        emotion: 'calm',
        delayMs: 330,
      },
    ];
    void this.dispatchMoment({
      eventKey: `inn_start:${inningsNum}`,
      eventType: 'innings_start',
      subType: inningsNum === 2 ? 'second_chase' : 'first',
      decision,
      maxAgeMs: 12_000,
      ballSeq: 0,
      ctx: null,
      deterministicTurns: turns,
    });
  }

  public emitInningsBreak(firstInningsRuns: number, maxOvers: number): void {
    const lang = this.languageManager.getActiveSpeechLanguage();
    if (!lang) return;
    this.scheduler.setLifecyclePhase('innings_break');
    const rpo = firstInningsRuns / Math.max(1, maxOvers);
    const subType = rpo >= 9.5 ? 'big_total' : rpo <= 6.2 ? 'low_total' : 'competitive';
    const ctx = this.contextStore.getLatestContext();
    const ballSeq = this.contextStore.getLastProcessedBallSeq();
    const decision = this.decisionEngine.evaluateSpecialEvent({
      eventType: 'innings_break',
      ctx,
      memory: this.memory,
      ballSeq,
      preferPair: true,
    });
    const { speakers } = this.conversationManager.planSpeakerSequence(decision, ballSeq);
    const turns = this.generator.generateConversationalTopicDialogue({
      topic: 'innings_break',
      ctx: ctx ?? {
        battingTeam: 'Batting XI',
        bowlingTeam: 'Bowling XI',
        runs: firstInningsRuns,
        wickets: 0,
        legalBalls: maxOvers * 6,
        maxOvers,
        targetRuns: null,
        strikerName: '',
        strikerRuns: 0,
        strikerBalls: 0,
        nonStrikerName: '',
        bowlerName: '',
        bowlerStyle: 'fast',
        partnershipRuns: 0,
        partnershipBalls: 0,
        previousBallRuns: null,
        previousBallWasWicket: false,
        previousBallWasBoundary: false,
        consecutiveDots: 0,
        recentWicketsIn12Balls: 0,
        isPowerplay: false,
        inningsNum: 1,
      },
      lang,
      decision,
      speakerSequence: speakers,
      includeScore: true,
    });

    void this.dispatchMoment({
      eventKey: `inn_break:${firstInningsRuns}`,
      eventType: 'innings_break',
      subType,
      decision,
      maxAgeMs: 16_000,
      ballSeq,
      ctx,
      deterministicTurns: turns,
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
    this.scheduler.setLifecyclePhase('match_end');
    const ctx = this.contextStore.getLatestContext();
    const ballSeq = this.contextStore.getLastProcessedBallSeq();
    const line = this.generator.generateMatchEnd(winnerTeam, isTie, summaryDetail, lang);
    const decision = this.decisionEngine.evaluateSpecialEvent({
      eventType: isTie ? 'match_end' : 'match_win',
      ctx,
      memory: this.memory,
      ballSeq,
      preferPair: true,
    });
    const { speakers } = this.conversationManager.planSpeakerSequence(decision, ballSeq);
    const turns = this.generator.generateConversationalTopicDialogue({
      topic: 'match_conclusion',
      ctx,
      lang,
      decision,
      speakerSequence: speakers,
      includeScore: false,
      extra: { winnerTeam, isTie, summaryDetail },
    });
    if (turns.length > 0) turns[0].text = line.text;

    void this.dispatchMoment({
      eventKey: `match_end:${winnerTeam ?? 'tie'}`,
      eventType: isTie ? 'match_end' : 'match_win',
      subType: isTie ? 'tie' : 'close_win',
      decision,
      maxAgeMs: 16_000,
      ballSeq,
      ctx,
      deterministicTurns: turns,
    });
  }
}
