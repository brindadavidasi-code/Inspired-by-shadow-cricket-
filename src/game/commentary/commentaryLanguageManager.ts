import type { CommentaryLanguage } from './commentarySettings';

export type ActiveSpeechLanguage = 'en' | 'hi';

type LanguageListener = (lang: CommentaryLanguage) => void;

const HINDI_TEAM_NAMES: Record<string, string> = {
  IND: 'भारत',
  India: 'भारत',
  AUS: 'ऑस्ट्रेलिया',
  Australia: 'ऑस्ट्रेलिया',
  ENG: 'इंग्लैंड',
  England: 'इंग्लैंड',
  PAK: 'पाकिस्तान',
  Pakistan: 'पाकिस्तान',
  RSA: 'दक्षिण अफ्रीका',
  SA: 'दक्षिण अफ्रीका',
  'South Africa': 'दक्षिण अफ्रीका',
  NZL: 'न्यूज़ीलैंड',
  NZ: 'न्यूज़ीलैंड',
  'New Zealand': 'न्यूज़ीलैंड',
  WI: 'वेस्टइंडीज',
  'West Indies': 'वेस्टइंडीज',
  SL: 'श्रीलंका',
  'Sri Lanka': 'श्रीलंका',
  BAN: 'बांग्लादेश',
  Bangladesh: 'बांग्लादेश',
  AFG: 'अफगानिस्तान',
  Afghanistan: 'अफगानिस्तान',
};

const HINDI_DISMISSAL_LABELS: Record<string, string> = {
  BOWLED: 'बोल्ड',
  CAUGHT: 'कैच आउट',
  LBW: 'एलबीडब्ल्यू',
  RUN_OUT: 'रन आउट',
};

/**
 * Manages the active commentary language without restarting the match,
 * provides strict locale tags for TTS, and supplies localized team/cricket terms
 * so English and Hindi outputs never mix unintentionally.
 */
export class CommentaryLanguageManager {
  private language: CommentaryLanguage = 'en';
  private listeners = new Set<LanguageListener>();

  constructor(initial: CommentaryLanguage = 'en') {
    this.language = initial;
  }

  public getLanguage(): CommentaryLanguage {
    return this.language;
  }

  public setLanguage(next: CommentaryLanguage): boolean {
    if (this.language === next) return false;
    this.language = next;
    for (const listener of this.listeners) {
      listener(next);
    }
    return true;
  }

  public isEnabled(): boolean {
    return this.language !== 'off';
  }

  public getActiveSpeechLanguage(): ActiveSpeechLanguage | null {
    return this.language === 'off' ? null : this.language;
  }

  public getPreferredLocales(lang: ActiveSpeechLanguage): string[] {
    return lang === 'hi'
      ? ['hi-IN', 'hi']
      : ['en-IN', 'en-GB', 'en-AU', 'en-US', 'en'];
  }

  public getTeamDisplayName(teamNameOrShort: string, lang: ActiveSpeechLanguage): string {
    if (lang === 'hi') {
      return HINDI_TEAM_NAMES[teamNameOrShort] ?? HINDI_TEAM_NAMES[teamNameOrShort.toUpperCase()] ?? teamNameOrShort;
    }
    return teamNameOrShort;
  }

  public getDismissalLabel(dismissal: string | null | undefined, lang: ActiveSpeechLanguage): string {
    if (!dismissal) return '';
    if (lang === 'hi') {
      return HINDI_DISMISSAL_LABELS[dismissal] ?? 'आउट';
    }
    switch (dismissal) {
      case 'BOWLED':
        return 'bowled';
      case 'CAUGHT':
        return 'caught out';
      case 'LBW':
        return 'LBW';
      case 'RUN_OUT':
        return 'run out';
      default:
        return dismissal.toLowerCase();
    }
  }

  public getEventBadge(eventType: string, lang: ActiveSpeechLanguage): string {
    if (lang === 'hi') {
      switch (eventType) {
        case 'wicket': return 'विकेट';
        case 'six': return 'छक्का';
        case 'four': return 'चौका';
        case 'wide': return 'वाइड';
        case 'noball': return 'नो बॉल';
        case 'century': return 'शतक';
        case 'fifty': return 'अर्धशतक';
        case 'partnership': return 'साझेदारी';
        case 'over_complete': return 'ओवर समाप्त';
        case 'powerplay_start': return 'पावरप्ले';
        case 'powerplay_end': return 'पावरप्ले समाप्त';
        case 'last_over': return 'आखिरी ओवर';
        case 'match_win': return 'जीत';
        case 'match_end': return 'मैच समाप्त';
        case 'new_batter': return 'नया बल्लेबाज';
        case 'innings_start': return 'पारी शुरू';
        case 'toss': return 'टॉस';
        case 'dot': return 'डॉट';
        case 'fielding_save': return 'शानदार बचाव';
        case 'near_boundary': return 'बाउंड्री के करीब';
        case 'edge': return 'एज';
        case 'beaten': return 'बीट';
        case 'collapse': return 'झटका';
        case 'situation': return 'स्थिति';
        case 'run_chase': return 'रन चेज़';
        case 'runs': return 'रन';
        default: return 'कमेंट्री';
      }
    }
    switch (eventType) {
      case 'wicket': return 'WICKET';
      case 'six': return 'SIX';
      case 'four': return 'FOUR';
      case 'wide': return 'WIDE';
      case 'noball': return 'NO BALL';
      case 'century': return '100';
      case 'fifty': return '50';
      case 'partnership': return 'PARTNERSHIP';
      case 'over_complete': return 'END OF OVER';
      case 'powerplay_start': return 'POWERPLAY';
      case 'powerplay_end': return 'PP ENDS';
      case 'last_over': return 'LAST OVER';
      case 'match_win': return 'MATCH WIN';
      case 'match_end': return 'FULL TIME';
      case 'new_batter': return 'NEW BATTER';
      case 'innings_start': return 'INNINGS';
      case 'toss': return 'TOSS';
      case 'dot': return 'DOT';
      case 'fielding_save': return 'GREAT SAVE';
      case 'near_boundary': return 'NEAR ROPE';
      case 'edge': return 'EDGE';
      case 'beaten': return 'BEATEN';
      case 'collapse': return 'COLLAPSE';
      case 'situation': return 'UPDATE';
      case 'run_chase': return 'CHASE';
      case 'runs': return 'RUNS';
      default: return 'LIVE';
    }
  }

  public getFormatLabel(overs: number, lang: ActiveSpeechLanguage): string {
    if (overs >= 45) return lang === 'hi' ? 'वनडे' : 'ODI';
    if (overs === 1) return lang === 'hi' ? 'सुपर ओवर' : 'Super Over';
    if (overs >= 18) return lang === 'hi' ? 'टी20' : 'T20';
    return lang === 'hi' ? `${overs} ओवर का मैच` : `${overs}-over contest`;
  }

  public getBowlerStyleLabel(style: 'fast' | 'spin', lang: ActiveSpeechLanguage): string {
    if (lang === 'hi') {
      return style === 'spin' ? 'स्पिन गेंदबाज' : 'तेज़ गेंदबाज';
    }
    return style === 'spin' ? 'spinner' : 'fast bowler';
  }

  public subscribe(listener: LanguageListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
