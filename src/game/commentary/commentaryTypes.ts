import type { FieldPresetId } from '../types';
import type { ActiveSpeechLanguage } from './commentaryLanguageManager';
import type { CommentaryPriority, CommentaryTone } from './commentaryQueue';
import type { CommentaryLanguage } from './commentarySettings';

export type CommentaryMode = 'live' | 'cloud_voice' | 'device_voice' | 'offline' | 'off';

/**
 * Approved commentator voice identities (preserved across all modes):
 * - 'lead'    => Nitin (Play-by-play Lead Commentator)
 * - 'analyst' => Jocelyn (Tactical Analyst Commentator)
 */
export type CommentarySpeaker = 'lead' | 'analyst';

export const COMMENTATOR_NAMES: Record<CommentarySpeaker, string> = {
  lead: 'Nitin',
  analyst: 'Jocelyn',
};

export type MatchPhase = 'powerplay' | 'middle' | 'death';

export type PressureLevel = 'low' | 'medium' | 'high' | 'clutch';

export type CommentaryCategory =
  | 'live_ball'
  | 'tactical_analysis'
  | 'general_discussion'
  | 'special_event';

export type ConversationStyle =
  | 'solo_lead'
  | 'solo_analyst'
  | 'short_exchange'
  | 'extended_discussion'
  | 'followup'
  | 'disagreement';

export type MatchMomentum =
  | 'batting_surge'
  | 'bowling_squeeze'
  | 'tense_chase'
  | 'balanced';

export type MatchLifecyclePhase =
  | 'ready'
  | 'runup'
  | 'flight'
  | 'result'
  | 'bowling_side'
  | 'bowling_target'
  | 'bowling_release'
  | 'over_break'
  | 'innings_break'
  | 'match_end';

export type TopicCategory =
  | 'ball_action'
  | 'bowler_spell'
  | 'batter_form'
  | 'partnership'
  | 'run_rate'
  | 'chase_equation'
  | 'powerplay_tactics'
  | 'field_restrictions'
  | 'momentum_shift'
  | 'over_review'
  | 'new_batter'
  | 'new_bowler'
  | 'milestone'
  | 'collapse'
  | 'final_overs'
  | 'innings_break'
  | 'match_conclusion'
  | 'drinks_break'
  | 'match_intro';

export interface OverHistoryEntry {
  overNumber: number;
  runs: number;
  wickets: number;
  bowlerName: string;
  bowlerStyle: 'fast' | 'spin';
}

export interface BowlerSpellStats {
  name: string;
  style: 'fast' | 'spin';
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  maidens: number;
}

export interface CommentaryClipFile {
  speaker: CommentarySpeaker;
  file: string;
  estimatedMs: number;
}

export interface CommentaryClipEntry {
  id: string;
  lang: ActiveSpeechLanguage;
  format: 'solo' | 'pair' | 'podcast';
  eventType: string;
  subType: string;
  phase: Array<MatchPhase | 'any'>;
  pressure: Array<PressureLevel | 'any'>;
  tone: CommentaryTone;
  cooldownGroup: string;
  available?: boolean;
  clips: CommentaryClipFile[];
}

export interface CommentaryClipManifest {
  version: number;
  audioFormat: string;
  targetBitrateKbps: number;
  channels: number;
  sampleRateHz: number;
  totalScripts: number;
  totalClips: number;
  availableScripts?: number;
  availableClips?: number;
  entries: CommentaryClipEntry[];
}

export interface CommentaryTurnMemory {
  eventKey: string;
  eventType: string;
  category?: CommentaryCategory;
  topic?: TopicCategory;
  speaker: CommentarySpeaker;
  lang: ActiveSpeechLanguage;
  mode: CommentaryMode;
  summary: string;
  text?: string;
  ballSeq: number;
  timestampMs: number;
}

export interface GeneratedDialogueTurn {
  speaker: CommentarySpeaker;
  text: string;
  emotion?: 'neutral' | 'calm' | 'focused' | 'excited' | 'climactic';
  delayMs?: number;
}

export interface CommentaryDecision {
  shouldSpeak: boolean;
  category: CommentaryCategory;
  topic: TopicCategory;
  priority: CommentaryPriority;
  tone: CommentaryTone;
  conversationStyle: ConversationStyle;
  startingSpeaker: CommentarySpeaker;
  targetTurns: number;
  shouldContinueThread: boolean;
  yieldToLiveBall: boolean;
  factVerified: boolean;
  reason: string;
}

export interface ActiveConversationThread {
  threadId: string;
  topic: TopicCategory;
  category: CommentaryCategory;
  style: ConversationStyle;
  startedAtBallSeq: number;
  targetTurns: number;
  turnsCompleted: number;
  lastSpeaker: CommentarySpeaker;
  awaitingContinuation: boolean;
  interruptedByLiveBall: boolean;
  nextFollowUpTopic: TopicCategory | null;
  createdAtMs: number;
}

export interface CommentaryMatchContextExtras {
  strikerStrikeRate?: number;
  nonStrikerRuns?: number;
  nonStrikerBalls?: number;
  nonStrikerStrikeRate?: number;
  bowlerOvers?: string;
  bowlerRunsConceded?: number;
  bowlerWickets?: number;
  bowlerEconomy?: number;
  fieldPreset?: FieldPresetId;
  formatLabel?: string;
  overHistory?: OverHistoryEntry[];
  lastBowlerName?: string;
  lastBowlerStyle?: 'fast' | 'spin';
  powerplayOversLimit?: number;
  powerplayOversRemaining?: number;
  currentRunRate?: number;
  requiredRunRate?: number | null;
  runsNeeded?: number | null;
  ballsRemaining?: number;
  momentum?: MatchMomentum;
  recentBoundariesIn12Balls?: number;
}

/**
 * Strictly audio-only UI snapshot — ZERO captions, subtitles, transcripts, or commentary text.
 */
export interface AudioOnlyUiSnapshot {
  language: CommentaryLanguage;
  mode: CommentaryMode;
  speaking: boolean;
  activeSpeaker: CommentarySpeaker | null;
}

export interface CommentaryUtteranceRequest {
  eventKey: string;
  eventType: string;
  language: ActiveSpeechLanguage;
  priority: CommentaryPriority;
  tone: CommentaryTone;
  ballSeq: number;
  createdAtMs: number;
  maxAgeMs: number;
  source: 'gemini_llm_tts' | 'gemini_option_b_tts' | 'local_clip';
  turns: Array<{
    speaker: CommentarySpeaker;
    text?: string;
    file?: string;
    delayMs?: number;
  }>;
}

export const COMMENTARY_MODE_LABELS: Record<
  CommentaryMode,
  { en: string; hi: string }
> = {
  live: { en: 'Live', hi: 'लाइव' },
  cloud_voice: { en: 'Cloud Voice', hi: 'क्लाउड आवाज़' },
  device_voice: { en: 'Device Voice', hi: 'डिवाइस आवाज़' },
  offline: { en: 'Offline', hi: 'ऑफ़लाइन' },
  off: { en: 'Off', hi: 'बंद' },
};

export function resolveCommentaryApiBaseUrl(): string {
  const envVal =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.VITE_COMMENTARY_API_BASE_URL === 'string'
      ? import.meta.env.VITE_COMMENTARY_API_BASE_URL.trim()
      : '';
  return envVal.replace(/\/+$/, '');
}
