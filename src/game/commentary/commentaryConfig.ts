/**
 * Single authoritative registry of officially verified Google Gemini model IDs
 * and prebuilt TTS voice names tested in both English (en-IN) and Hindi (hi-IN).
 * Never add unverified or deprecated model/voice identifiers here.
 */

export const VERIFIED_GEMINI_LLM_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-helium',
] as const;

export type VerifiedGeminiLlmModel = (typeof VERIFIED_GEMINI_LLM_MODELS)[number];

export const VERIFIED_GEMINI_TTS_SOLO_MODELS = [
  'gemini-3.8-flash-lite-tts',
  'gemini-3.8-flash-tts',
] as const;

export type VerifiedGeminiTtsSoloModel = (typeof VERIFIED_GEMINI_TTS_SOLO_MODELS)[number];

export const VERIFIED_GEMINI_TTS_MULTI_MODELS = [
  'gemini-3.8-flash-tts',
] as const;

export type VerifiedGeminiTtsMultiModel = (typeof VERIFIED_GEMINI_TTS_MULTI_MODELS)[number];

/**
 * Verified prebuilt Gemini TTS voices supporting English and Hindi:
 * - Charon: Deep, composed, informative (default Lead)
 * - Kore: Firm, clear, expressive (default Analyst)
 * - Fenrir: Bold, dramatic, excitable
 * - Puck: Bright, upbeat, energetic
 * - Zephyr: Light, friendly
 */
export const VERIFIED_GEMINI_VOICES = [
  'Charon',
  'Kore',
  'Fenrir',
  'Puck',
  'Zephyr',
] as const;

export type VerifiedGeminiVoice = (typeof VERIFIED_GEMINI_VOICES)[number];

export const DEFAULT_COMMENTARY_LLM_MODEL: VerifiedGeminiLlmModel = 'gemini-3.5-flash-lite';
export const DEFAULT_COMMENTARY_TTS_SOLO_MODEL: VerifiedGeminiTtsSoloModel = 'gemini-3.8-flash-lite-tts';
export const DEFAULT_COMMENTARY_TTS_MULTI_MODEL: VerifiedGeminiTtsMultiModel = 'gemini-3.8-flash-tts';
export const DEFAULT_LEAD_VOICE: VerifiedGeminiVoice = 'Puck';
export const DEFAULT_ANALYST_VOICE: VerifiedGeminiVoice = 'Kore';

const LLM_MODEL_SET = new Set<string>(VERIFIED_GEMINI_LLM_MODELS);
const TTS_SOLO_SET = new Set<string>(VERIFIED_GEMINI_TTS_SOLO_MODELS);
const TTS_MULTI_SET = new Set<string>(VERIFIED_GEMINI_TTS_MULTI_MODELS);
const VOICE_SET = new Set<string>(VERIFIED_GEMINI_VOICES);

export function resolveVerifiedLlmModel(candidate?: string): VerifiedGeminiLlmModel {
  const cleaned = (candidate ?? '').trim();
  return LLM_MODEL_SET.has(cleaned)
    ? (cleaned as VerifiedGeminiLlmModel)
    : DEFAULT_COMMENTARY_LLM_MODEL;
}

export function resolveVerifiedTtsSoloModel(candidate?: string): VerifiedGeminiTtsSoloModel {
  const cleaned = (candidate ?? '').trim();
  return TTS_SOLO_SET.has(cleaned)
    ? (cleaned as VerifiedGeminiTtsSoloModel)
    : DEFAULT_COMMENTARY_TTS_SOLO_MODEL;
}

export function resolveVerifiedTtsMultiModel(candidate?: string): VerifiedGeminiTtsMultiModel {
  const cleaned = (candidate ?? '').trim();
  return TTS_MULTI_SET.has(cleaned)
    ? (cleaned as VerifiedGeminiTtsMultiModel)
    : DEFAULT_COMMENTARY_TTS_MULTI_MODEL;
}

export function resolveVerifiedVoice(
  candidate: string | undefined,
  fallback: VerifiedGeminiVoice
): VerifiedGeminiVoice {
  const cleaned = (candidate ?? '').trim();
  return VOICE_SET.has(cleaned) ? (cleaned as VerifiedGeminiVoice) : fallback;
}
