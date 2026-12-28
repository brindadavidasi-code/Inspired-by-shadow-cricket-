import type { SettingsState } from '../types';

export type CommentaryLanguage = 'en' | 'hi' | 'off';

export interface CommentaryConfig {
  language: CommentaryLanguage;
  enabled: boolean;
  volume: number; // 0..1
}

export const DEFAULT_COMMENTARY_CONFIG: CommentaryConfig = {
  language: 'en',
  enabled: true,
  volume: 0.9,
};

export const COMMENTARY_LANGUAGE_OPTIONS: ReadonlyArray<{
  id: CommentaryLanguage;
  label: string;
  nativeLabel: string;
  shortBadge: string;
}> = [
  { id: 'en', label: 'English', nativeLabel: 'English', shortBadge: 'EN' },
  { id: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', shortBadge: 'HI' },
  { id: 'off', label: 'Off', nativeLabel: 'Off', shortBadge: 'OFF' },
];

export function normalizeCommentaryLanguage(
  rawLang: unknown,
  commentaryEnabled?: boolean
): CommentaryLanguage {
  if (rawLang === 'en' || rawLang === 'hi' || rawLang === 'off') {
    return rawLang;
  }
  if (commentaryEnabled === false) {
    return 'off';
  }
  return 'en';
}

export function resolveCommentaryConfig(
  settings: Partial<SettingsState> | null | undefined
): CommentaryConfig {
  const language = normalizeCommentaryLanguage(
    settings?.commentaryLanguage,
    settings?.commentaryEnabled
  );
  const volumeRaw =
    typeof settings?.commentaryVolume === 'number' && Number.isFinite(settings.commentaryVolume)
      ? settings.commentaryVolume
      : DEFAULT_COMMENTARY_CONFIG.volume;
  const volume = Math.max(0, Math.min(1, volumeRaw));
  const enabled = language !== 'off' && settings?.commentaryEnabled !== false;
  return {
    language: enabled ? language : 'off',
    enabled,
    volume,
  };
}

export function buildCommentarySettingsPatch(
  language: CommentaryLanguage,
  volume?: number
): Partial<SettingsState> {
  const patch: Partial<SettingsState> = {
    commentaryLanguage: language,
    commentaryEnabled: language !== 'off',
  };
  if (typeof volume === 'number' && Number.isFinite(volume)) {
    patch.commentaryVolume = Math.max(0, Math.min(1, volume));
  }
  return patch;
}
