import type { ActiveSpeechLanguage } from './commentaryLanguageManager';
import type {
  CommentaryClipEntry,
  CommentaryClipManifest,
  MatchPhase,
  PressureLevel,
} from './commentaryTypes';

const HISTORY_LIMIT = 25;
const COOLDOWN_GROUP_LIMIT = 8;

const SIBLING_EVENTS: Record<string, string[]> = {
  near_boundary: ['fielding_save', 'four', 'runs'],
  fielding_save: ['near_boundary', 'dot', 'runs'],
  edge: ['beaten', 'dot'],
  beaten: ['dot'],
  collapse: ['wicket'],
  run_chase: ['situation', 'over_complete'],
  situation: ['over_complete', 'runs'],
  powerplay_start: ['innings_start'],
  powerplay_end: ['over_complete'],
  innings_break: ['over_complete'],
  last_over: ['situation', 'over_complete'],
  new_batter: ['innings_start', 'dot'],
  partnership: ['four', 'over_complete', 'runs'],
  fifty: ['four', 'six', 'match_win'],
  century: ['six', 'four', 'match_win'],
  match_end: ['match_win'],
  wide: ['dot'],
  noball: ['four', 'runs'],
  pre_match: ['innings_start', 'toss'],
  between_ball: ['situation', 'over_complete', 'partnership'],
};

export interface ClipSelectionQuery {
  lang: ActiveSpeechLanguage;
  eventType: string;
  subType?: string;
  phase: MatchPhase;
  pressure: PressureLevel;
  preferPair: boolean;
}

/**
 * Smart metadata-based clip selector for Option B offline broadcast audio.
 * - Strongly prefers entries whose MP3 files are actually bundled (`available !== false`)
 *   so key moments never silently skip on ungenerated entries.
 * - Walks sibling fallbacks cleanly when an exact event has no available clip yet.
 * - Scores by subType, match phase, pressure level, and solo/pair preference.
 * - Anti-repeat memory across last 25 clip IDs + 8 cooldown groups.
 * - Preserves pair integrity (always returns locked Lead+Analyst pair clips).
 */
export class CommentaryClipSelector {
  private entries: CommentaryClipEntry[] = [];
  private loaded = false;
  private hasAvailabilityMetadata = false;
  private loadingPromise: Promise<boolean> | null = null;
  private recentIds: string[] = [];
  private recentGroups: string[] = [];
  private hiRecentIds: string[] = [];
  private hiRecentGroups: string[] = [];
  private readonly rng: () => number;

  constructor(initialManifest?: CommentaryClipManifest | CommentaryClipEntry[], rng: () => number = Math.random) {
    this.rng = rng;
    if (initialManifest) {
      this.setManifest(initialManifest);
    }
  }

  public isLoaded(): boolean {
    return this.loaded;
  }

  public getEntryCount(): number {
    return this.entries.length;
  }

  public getAvailableFiles(lang?: ActiveSpeechLanguage): string[] {
    const out: string[] = [];
    for (const entry of this.entries) {
      if (lang && entry.lang !== lang) continue;
      if (entry.available === true) {
        for (const clip of entry.clips) out.push(clip.file);
      }
    }
    return out;
  }

  public getAvailableCount(lang?: ActiveSpeechLanguage): number {
    let count = 0;
    for (const entry of this.entries) {
      if (lang && entry.lang !== lang) continue;
      if (entry.available === true) count += 1;
    }
    return count;
  }

  public setManifest(manifest: CommentaryClipManifest | CommentaryClipEntry[]): void {
    this.entries = Array.isArray(manifest) ? manifest : manifest.entries;
    this.loaded = this.entries.length > 0;
    this.hasAvailabilityMetadata = this.entries.some((e) => typeof e.available === 'boolean');
  }

  public resetHistory(): void {
    this.recentIds = [];
    this.recentGroups = [];
    this.hiRecentIds = [];
    this.hiRecentGroups = [];
  }

  public async loadFromUrl(url = '/audio/commentary/commentaryClips.json'): Promise<boolean> {
    if (this.loaded) return true;
    if (this.loadingPromise) return this.loadingPromise;
    if (typeof fetch !== 'function') return false;

    const canRetry = typeof window !== 'undefined';

    this.loadingPromise = (async () => {
      const maxAttempts = canRetry ? 2 : 1;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          const res = await fetch(url, { cache: 'default' });
          if (!res.ok) {
            const retryable = res.status >= 500 || res.status === 429;
            if (retryable && attempt < maxAttempts) {
              await new Promise((r) => setTimeout(r, 250));
              continue;
            }
            console.error('[CommentaryManifest] Failed to load manifest', {
              url,
              status: res.status,
              statusText: res.statusText,
            });
            return false;
          }
          const data = (await res.json()) as CommentaryClipManifest;
          if (Array.isArray(data?.entries) && data.entries.length > 0) {
            this.setManifest(data);
            return true;
          }
          console.error('[CommentaryManifest] Manifest loaded with empty or invalid entries', { url });
          return false;
        } catch (err) {
          if (attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 250));
            continue;
          }
          console.error('[CommentaryManifest] Network or parse error loading manifest', {
            url,
            error: err instanceof Error ? err.message : String(err),
          });
          return false;
        }
      }
      return false;
    })().finally(() => {
      this.loadingPromise = null;
    });

    return this.loadingPromise;
  }

  private getCandidates(lang: ActiveSpeechLanguage, eventType: string, onlyAvailable: boolean): CommentaryClipEntry[] {
    const matchPool = (ev: string) =>
      this.entries.filter(
        (e) => e.lang === lang && e.eventType === ev && (!onlyAvailable || e.available === true)
      );

    let candidates = matchPool(eventType);
    if (candidates.length > 0) return candidates;

    const siblings = SIBLING_EVENTS[eventType] ?? [];
    for (const sib of siblings) {
      candidates = matchPool(sib);
      if (candidates.length > 0) return candidates;
    }
    return [];
  }

  public select(query: ClipSelectionQuery): CommentaryClipEntry | null {
    if (this.entries.length === 0) return null;

    // 1. When manifest tracks bundled audio availability, strictly prefer playable entries first!
    let candidates: CommentaryClipEntry[] = [];
    if (this.hasAvailabilityMetadata) {
      candidates = this.getCandidates(query.lang, query.eventType, true);
    }

    // 2. Fallback to metadata-only matching if no availability flags exist (or none exist yet for this lang)
    if (candidates.length === 0 && !this.hasAvailabilityMetadata) {
      candidates = this.getCandidates(query.lang, query.eventType, false);
    }

    if (candidates.length === 0) return null;

    const scored = candidates.map((entry) => {
      let score = 0;

      // Exact eventType match beats sibling fallback when both are available
      if (entry.eventType === query.eventType) {
        score += 35;
      }

      // SubType match is strongly preferred (e.g. bowled vs caught vs lbw)
      if (query.subType && entry.subType === query.subType) {
        score += 40;
      } else if (entry.subType === 'generic') {
        score += 8;
      }

      // Phase & pressure context scoring
      if (entry.phase?.includes(query.phase)) {
        score += 18;
      } else if (entry.phase?.includes('any')) {
        score += 6;
      }

      if (entry.pressure?.includes(query.pressure)) {
        score += 16;
      } else if (entry.pressure?.includes('any')) {
        score += 5;
      }

      // Solo vs conversation pair/podcast preference
      if (query.preferPair && (entry.format === 'pair' || entry.format === 'podcast')) {
        score += entry.format === 'podcast' ? 16 : 14;
      } else if (!query.preferPair && entry.format === 'solo') {
        score += 10;
      }

      // Strong anti-repeat penalties (gentle when only 1-2 clips exist so playback never fails)
      if (candidates.length > 1) {
        if (query.lang === 'hi') {
          const idIdx = this.hiRecentIds.lastIndexOf(entry.id);
          if (idIdx >= 0) {
            const recency = this.hiRecentIds.length - idIdx;
            if (recency <= 2) {
              score -= 160;
            } else if (recency <= 5) {
              score -= 125;
            } else if (recency <= 10) {
              score -= 90;
            } else {
              score -= Math.max(45, 110 - recency * 3);
            }
          }

          const grpIdx = this.hiRecentGroups.lastIndexOf(entry.cooldownGroup);
          if (grpIdx >= 0) {
            const grpRecency = this.hiRecentGroups.length - grpIdx;
            if (grpRecency <= 2) {
              score -= 75;
            } else {
              score -= Math.max(25, 65 - grpRecency * 6);
            }
          }
        } else {
          const idIdx = this.recentIds.lastIndexOf(entry.id);
          if (idIdx >= 0) {
            const recency = this.recentIds.length - idIdx;
            score -= Math.max(25, 100 - recency * 3);
          }

          const grpIdx = this.recentGroups.lastIndexOf(entry.cooldownGroup);
          if (grpIdx >= 0) {
            const grpRecency = this.recentGroups.length - grpIdx;
            score -= Math.max(15, 50 - grpRecency * 5);
          }
        }
      }

      // Small jitter among similarly scored entries for natural variety
      score += this.rng() * (query.lang === 'hi' ? 10 : 6);
      return { entry, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const chosen = scored[0]?.entry ?? null;
    if (!chosen) return null;

    if (query.lang === 'hi') {
      this.hiRecentIds.push(chosen.id);
      if (this.hiRecentIds.length > HISTORY_LIMIT) this.hiRecentIds.shift();

      this.hiRecentGroups.push(chosen.cooldownGroup);
      if (this.hiRecentGroups.length > 12) this.hiRecentGroups.shift();
    } else {
      this.recentIds.push(chosen.id);
      if (this.recentIds.length > HISTORY_LIMIT) this.recentIds.shift();

      this.recentGroups.push(chosen.cooldownGroup);
      if (this.recentGroups.length > COOLDOWN_GROUP_LIMIT) this.recentGroups.shift();
    }

    return chosen;
  }
}
