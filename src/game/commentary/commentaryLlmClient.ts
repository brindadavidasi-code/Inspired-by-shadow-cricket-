import type { CommentaryMatchContext } from './commentaryGenerator';
import type { ActiveSpeechLanguage } from './commentaryLanguageManager';
import type {
  CommentaryCategory,
  CommentarySpeaker,
  CommentaryTurnMemory,
  ConversationStyle,
  GeneratedDialogueTurn,
  TopicCategory,
} from './commentaryTypes';
import { resolveCommentaryApiBaseUrl } from './commentaryTypes';

const HAS_DEVANAGARI = /[\u0900-\u097F]/;
const LLM_TIMEOUT_MS = 4_800;

export interface LlmCommentaryRequest {
  language: ActiveSpeechLanguage;
  eventType: string;
  subType?: string;
  category?: CommentaryCategory;
  topic?: TopicCategory;
  conversationStyle?: ConversationStyle;
  startingSpeaker?: CommentarySpeaker;
  targetTurns?: number;
  preferPair: boolean;
  includeScore?: boolean;
  avoidPlayerNames?: string[];
  ballSeq: number;
  context: CommentaryMatchContext;
  recentTurns: ReadonlyArray<CommentaryTurnMemory>;
}

export interface LlmCommentaryResult {
  turns: GeneratedDialogueTurn[];
  latencyMs: number;
}

/**
 * Option A dynamic LLM commentary client.
 * - Talks ONLY to backend proxy route (/api/commentary/generate) — zero API keys in frontend/APK.
 * - Supports 1..4 turn continuous broadcast exchanges between Nitin (lead) and Jocelyn (analyst).
 * - Aborts cleanly on timeout or newer delivery so late responses never collide.
 * - Enforces strict JSON shape and EN/HI language purity.
 */
export class CommentaryLlmClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch | null;
  private activeAbort: AbortController | null = null;
  private lastRateLimited = false;

  constructor(options?: { baseUrl?: string; fetchImpl?: typeof fetch | null }) {
    this.baseUrl = (options?.baseUrl ?? resolveCommentaryApiBaseUrl()).replace(/\/+$/, '');
    this.fetchImpl =
      options?.fetchImpl !== undefined
        ? options.fetchImpl
        : typeof fetch === 'function'
          ? fetch.bind(globalThis)
          : null;
  }

  public wasLastRateLimited(): boolean {
    return this.lastRateLimited;
  }

  public abortActive(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
  }

  public async generate(req: LlmCommentaryRequest): Promise<LlmCommentaryResult | null> {
    if (!this.fetchImpl) return null;
    this.abortActive();

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.activeAbort = controller;
    const timeoutId =
      controller && typeof setTimeout === 'function'
        ? setTimeout(() => controller.abort(), LLM_TIMEOUT_MS)
        : null;

    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    try {
      this.lastRateLimited = false;
      const res = await this.fetchImpl(`${this.baseUrl}/api/commentary/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
        signal: controller?.signal,
      });
      if (!res.ok) {
        this.lastRateLimited = res.status === 429;
        return null;
      }

      const data = (await res.json()) as { turns?: unknown };
      if (!Array.isArray(data?.turns) || data.turns.length === 0) return null;

      const validTurns: GeneratedDialogueTurn[] = [];
      for (const raw of data.turns.slice(0, 4)) {
        if (!raw || typeof raw !== 'object') continue;
        const turn = raw as Record<string, unknown>;
        const speaker: CommentarySpeaker = turn.speaker === 'analyst' ? 'analyst' : 'lead';
        const text = typeof turn.text === 'string' ? turn.text.trim() : '';
        if (!text || text.length > 280) continue;

        // Enforce strict language purity so English and Hindi never mix unintentionally
        if (req.language === 'en' && HAS_DEVANAGARI.test(text)) return null;
        if (req.language === 'hi' && !HAS_DEVANAGARI.test(text)) return null;

        const emotion =
          turn.emotion === 'calm' ||
          turn.emotion === 'focused' ||
          turn.emotion === 'excited' ||
          turn.emotion === 'climactic' ||
          turn.emotion === 'neutral'
            ? turn.emotion
            : undefined;
        const delayMs =
          typeof turn.delayMs === 'number' && Number.isFinite(turn.delayMs)
            ? Math.max(0, Math.min(800, Math.round(turn.delayMs)))
            : validTurns.length > 0
              ? 340
              : 0;

        validTurns.push({ speaker, text, emotion, delayMs });
      }

      if (validTurns.length === 0) return null;
      const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
      return { turns: validTurns, latencyMs: elapsed };
    } catch {
      return null;
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  }
}
