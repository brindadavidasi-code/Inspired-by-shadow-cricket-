import type { ActiveSpeechLanguage } from './commentaryLanguageManager';
import type { CommentaryPriority, CommentaryTone } from './commentaryQueue';
import type { CommentaryLanguage } from './commentarySettings';

export type CommentaryMode = 'live' | 'cloud_voice' | 'device_voice' | 'offline' | 'off';

export type CommentarySpeaker = 'lead' | 'analyst';

export type MatchPhase = 'powerplay' | 'middle' | 'death';

export type PressureLevel = 'low' | 'medium' | 'high' | 'clutch';

export interface CommentaryClipFile {
  speaker: CommentarySpeaker;
  file: string;
  estimatedMs: number;
}

export interface CommentaryClipEntry {
  id: string;
  lang: ActiveSpeechLanguage;
  format: 'solo' | 'pair';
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
  speaker: CommentarySpeaker;
  lang: ActiveSpeechLanguage;
  mode: CommentaryMode;
  summary: string;
  ballSeq: number;
  timestampMs: number;
}

export interface GeneratedDialogueTurn {
  speaker: CommentarySpeaker;
  text: string;
  emotion?: 'neutral' | 'calm' | 'focused' | 'excited' | 'climactic';
  delayMs?: number;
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
