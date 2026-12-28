import type { StadiumDef, TeamDef } from '../types';
import type { ResolvedTossResult } from './cinematicEngine';

export type PitchVerdict = 'Batting-Friendly' | 'Bowling-Friendly' | 'Balanced';

export interface PitchReportData {
  verdict: PitchVerdict;
  accent: 'emerald' | 'amber' | 'sky';
  paceRating: number;
  spinRating: number;
  bounceRating: number;
  outfieldRating: number;
  weatherLabel: string;
  surfaceSummary: string;
  expectedParScore: number;
  expectedParRange: string;
  analysisText: string;
  tossAdvice: string;
}

function clampPct(n: number): number {
  return Math.max(20, Math.min(98, Math.round(n)));
}

/**
 * Derives realistic TV-broadcast Pitch Report metrics directly from actual StadiumDef physics.
 */
export function getPitchReportData(stadium: StadiumDef, overs: number): PitchReportData {
  const paceRaw = stadium.swingFactor * 55 + stadium.bounceFactor * 30;
  const spinRaw = stadium.spinFactor * 64;
  const bounceRaw = stadium.bounceFactor * 66;
  const outfieldRaw = stadium.outfieldSpeed * 74;

  const paceRating = clampPct(paceRaw);
  const spinRating = clampPct(spinRaw);
  const bounceRating = clampPct(bounceRaw);
  const outfieldRating = clampPct(outfieldRaw);

  const bowlStrength =
    Math.max(stadium.swingFactor, stadium.spinFactor) * 0.65 +
    (stadium.bounceFactor > 1.15 ? 0.14 : 0);
  const batStrength =
    stadium.outfieldSpeed * 0.65 +
    (stadium.bounceFactor >= 0.94 && stadium.bounceFactor <= 1.06 ? 0.25 : 0.1);

  let verdict: PitchVerdict = 'Balanced';
  let accent: 'emerald' | 'amber' | 'sky' = 'sky';
  if (bowlStrength >= 0.82 && stadium.outfieldSpeed <= 1.09) {
    verdict = 'Bowling-Friendly';
    accent = 'amber';
  } else if (batStrength >= 0.92 && bowlStrength < 0.78) {
    verdict = 'Batting-Friendly';
    accent = 'emerald';
  }

  const weatherLabel =
    stadium.ambientTone === 'day'
      ? 'Bright Afternoon · Light Breeze'
      : stadium.ambientTone === 'warm'
        ? 'Warm Evening · Floodlights On'
        : stadium.ambientTone === 'cool'
          ? 'Clear Night · LED Ring Lights'
          : stadium.ambientTone === 'sunset'
            ? 'Golden Hour · Crisp Carry'
            : 'Evening Mist · Dew Factor';

  const baseRunRate =
    overs <= 5 ? 10.6 : overs <= 10 ? 9.4 : overs <= 20 ? 8.4 : 6.1;
  const pitchRrMod =
    verdict === 'Batting-Friendly' ? 1.12 : verdict === 'Bowling-Friendly' ? 0.89 : 1.0;
  const outfieldMod = 0.85 + stadium.outfieldSpeed * 0.15;
  const expectedParScore = Math.max(12, Math.round(overs * baseRunRate * pitchRrMod * outfieldMod));
  const spread = Math.max(4, Math.round(expectedParScore * 0.08));
  const expectedParRange = `${expectedParScore - spread}–${expectedParScore + spread}`;

  let surfaceSummary = stadium.pitchLabel;
  let analysisText = '';
  let tossAdvice = '';

  if (stadium.spinFactor >= 1.2) {
    analysisText = `Dry, dusty surface at ${stadium.name}. Expect sharp grip and turn for the spinners once the ball softens, with variable bounce later.`;
    tossAdvice = 'Win the toss and bat first while the pitch is at its truest.';
  } else if (stadium.swingFactor >= 1.2) {
    analysisText = `Fresh covering of grass at ${stadium.name} gives the seamers early lateral movement. Batters must be compact through the opening overs.`;
    tossAdvice = 'Bowling first could bring early breakthroughs under these conditions.';
  } else if (stadium.bounceFactor >= 1.18) {
    analysisText = `True, steep bounce on offer at ${stadium.name}. Quick bowlers will enjoy carry to the keeper, while stroke-makers can trust the bounce on the rise.`;
    tossAdvice = 'Pace attack gets value early, though chasing stays appealing if dew settles.';
  } else if (verdict === 'Batting-Friendly') {
    analysisText = `Belter of a strip at ${stadium.name} with even pace and a lightning-fast outfield. Bowlers will need immaculate yorkers and clever variations.`;
    tossAdvice = 'Runs on the board or a confident chase — batters hold the edge here.';
  } else {
    surfaceSummary = stadium.pitchLabel;
    analysisText = `A fair, balanced contest between bat and ball at ${stadium.name}. Good lengths get rewarded, and set batters can cash in down the ground.`;
    tossAdvice = 'Either option works well; execution in the Powerplay decides momentum.';
  }

  return {
    verdict,
    accent,
    paceRating,
    spinRating,
    bounceRating,
    outfieldRating,
    weatherLabel,
    surfaceSummary,
    expectedParScore,
    expectedParRange,
    analysisText,
    tossAdvice,
  };
}

export type BroadcastCommentaryKey =
  | 'stadium_opening'
  | 'match_intro'
  | 'pitch_report'
  | 'team_walkout'
  | 'squad_intro'
  | 'toss_ceremony'
  | 'toss_result'
  | 'toss_decision'
  | 'batsman_walkout'
  | 'bowler_intro'
  | 'match_start'
  | 'practice_intro'
  | 'match_win';

export interface BroadcastCommentaryContext {
  playerTeam: TeamDef;
  opponentTeam: TeamDef;
  playerCaptain: string;
  opponentCaptain: string;
  stadium: StadiumDef;
  overs: number;
  mode: 'quick' | 'tournament' | 'scenario' | 'nets';
  openingBatterName: string;
  openingNonStrikerName: string;
  openingBowlerName: string;
  battingFirstTeam: TeamDef;
  bowlingFirstTeam: TeamDef;
  resolvedToss?: ResolvedTossResult | null;
  pitchReport: PitchReportData;
  winnerTitle?: string;
}

/**
 * Generates crisp, realistic TV-broadcast commentary lines for every pre-match & presentation cue.
 */
export function buildBroadcastLine(
  key: BroadcastCommentaryKey,
  ctx: BroadcastCommentaryContext
): string {
  const formatLabel =
    ctx.mode === 'tournament'
      ? `${ctx.overs}-over tournament clash`
      : ctx.mode === 'scenario'
        ? 'high-pressure scenario'
        : `${ctx.overs}-over contest`;

  switch (key) {
    case 'stadium_opening':
      return `Welcome live to ${ctx.stadium.name} in ${ctx.stadium.city}, where a packed crowd awaits ${ctx.playerTeam.name} against ${ctx.opponentTeam.name} in this ${formatLabel}.`;
    case 'match_intro':
      return `${ctx.playerTeam.name} take on ${ctx.opponentTeam.name} under ${ctx.pitchReport.weatherLabel.toLowerCase()}.`;
    case 'pitch_report':
      return `Pitch report: it is a ${ctx.pitchReport.verdict.toLowerCase()} ${ctx.pitchReport.surfaceSummary.toLowerCase()}. Expect a par score around ${ctx.pitchReport.expectedParRange}. ${ctx.pitchReport.tossAdvice}`;
    case 'team_walkout':
      return `Here come the players! ${ctx.playerTeam.name}, led by ${ctx.playerCaptain}, and ${ctx.opponentTeam.name}, led by ${ctx.opponentCaptain}, walk out to a roaring reception.`;
    case 'squad_intro':
      return `Let us check the playing elevens for ${ctx.playerTeam.name} and ${ctx.opponentTeam.name} ahead of the action.`;
    case 'toss_ceremony':
      return `It is time for the coin toss out in the middle. Captains ${ctx.playerCaptain} and ${ctx.opponentCaptain} join the umpire.`;
    case 'toss_result': {
      if (!ctx.resolvedToss) return 'The coin goes up in the middle.';
      const winnerTeam =
        ctx.resolvedToss.winner === 'player' ? ctx.playerTeam : ctx.opponentTeam;
      return `The coin lands ${ctx.resolvedToss.coinResult.toLowerCase()}! ${winnerTeam.name} have won the toss.`;
    }
    case 'toss_decision': {
      if (!ctx.resolvedToss) return '';
      const winnerTeam =
        ctx.resolvedToss.winner === 'player' ? ctx.playerTeam : ctx.opponentTeam;
      return `${winnerTeam.name} have elected to ${ctx.resolvedToss.decision} first, ${ctx.resolvedToss.reason}.`;
    }
    case 'batsman_walkout':
      return `Openers ${ctx.openingBatterName} and ${ctx.openingNonStrikerName} stride out for ${ctx.battingFirstTeam.name}. ${ctx.openingBowlerName} takes the new ball for ${ctx.bowlingFirstTeam.name}.`;
    case 'bowler_intro':
      return `${ctx.openingBowlerName} is at the top of the mark, ready to steam in for ${ctx.bowlingFirstTeam.name}.`;
    case 'match_start':
      return `The field is set, umpires are ready — play begins!`;
    case 'practice_intro':
      return `Practice nets ready at ${ctx.stadium.name}. Focus on footwork, balance, and clean timing.`;
    case 'match_win':
      return ctx.winnerTitle
        ? `${ctx.winnerTitle}! What a contest here at ${ctx.stadium.name}.`
        : `That concludes the match here at ${ctx.stadium.name}.`;
  }
}

/**
 * Prevents duplicate spoken commentary lines within a single match session.
 */
export class BroadcastCommentaryTracker {
  private spoken = new Set<string>();

  public markIfNew(key: string): boolean {
    if (this.spoken.has(key)) return false;
    this.spoken.add(key);
    return true;
  }

  public hasSpoken(key: string): boolean {
    return this.spoken.has(key);
  }

  public reset(): void {
    this.spoken.clear();
  }
}
