import { getSquadBatter, getTeamSquad, type SquadPlayer } from '../squads';
import type {
  InningsRole,
  MatchConfig,
  MatchResultSummary,
  StadiumDef,
  TeamDef,
} from '../types';

export type CinematicCueId =
  | 'stadium_opening'
  | 'pitch_report'
  | 'squad_intro'
  | 'toss_ceremony'
  | 'team_walkout'
  | 'batsman_walkout'
  | 'batter_crossing'
  | 'bowler_intro'
  | 'boundary_four'
  | 'boundary_six'
  | 'wicket_celebration'
  | 'fifty_celebration'
  | 'century_celebration'
  | 'match_win'
  | 'practice_intro';

export interface CinematicCueSpec {
  id: CinematicCueId;
  durationSec: number;
  skippable: boolean;
  blocking: boolean;
  /** Interactive cues (manual toss) do not auto-advance on a timer until the user completes or skips them. */
  interactive?: boolean;
  label: string;
}

export const CINEMATIC_CUE_SPECS: Record<CinematicCueId, CinematicCueSpec> = {
  stadium_opening: {
    id: 'stadium_opening',
    durationSec: 3.8,
    skippable: true,
    blocking: true,
    label: 'Stadium Opening',
  },
  pitch_report: {
    id: 'pitch_report',
    durationSec: 4.6,
    skippable: true,
    blocking: true,
    label: 'Pitch Report',
  },
  squad_intro: {
    id: 'squad_intro',
    durationSec: 5.2,
    skippable: true,
    blocking: true,
    label: 'Playing XI',
  },
  toss_ceremony: {
    id: 'toss_ceremony',
    durationSec: 999,
    skippable: false,
    blocking: true,
    interactive: true,
    label: 'The Toss',
  },
  team_walkout: {
    id: 'team_walkout',
    durationSec: 4.8,
    skippable: true,
    blocking: true,
    label: 'Teams Walk Out',
  },
  batsman_walkout: {
    id: 'batsman_walkout',
    durationSec: 4.8,
    skippable: true,
    blocking: true,
    label: 'Openers & Bowler',
  },
  batter_crossing: {
    id: 'batter_crossing',
    durationSec: 5.2,
    skippable: true,
    blocking: true,
    label: 'New Batter',
  },
  bowler_intro: {
    id: 'bowler_intro',
    durationSec: 2.2,
    skippable: true,
    blocking: true,
    label: 'Opening Bowler',
  },
  boundary_four: {
    id: 'boundary_four',
    durationSec: 1.4,
    skippable: true,
    blocking: false,
    label: 'Four!',
  },
  boundary_six: {
    id: 'boundary_six',
    durationSec: 1.65,
    skippable: true,
    blocking: false,
    label: 'Six!',
  },
  wicket_celebration: {
    id: 'wicket_celebration',
    durationSec: 1.8,
    skippable: true,
    blocking: false,
    label: 'Wicket!',
  },
  fifty_celebration: {
    id: 'fifty_celebration',
    durationSec: 3.4,
    skippable: true,
    blocking: true,
    label: 'Half-Century!',
  },
  century_celebration: {
    id: 'century_celebration',
    durationSec: 4.5,
    skippable: true,
    blocking: true,
    label: 'Century!',
  },
  match_win: {
    id: 'match_win',
    durationSec: 4.2,
    skippable: true,
    blocking: true,
    label: 'Match Presentation',
  },
  practice_intro: {
    id: 'practice_intro',
    durationSec: 1.6,
    skippable: true,
    blocking: true,
    label: 'Practice Session',
  },
};

export interface TeamMatchRoles {
  squad: SquadPlayer[];
  captain: SquadPlayer;
  viceCaptain: SquadPlayer;
  wicketkeeper: SquadPlayer;
}

/**
 * Resolves the real Captain (C), Vice-Captain (VC), and Wicketkeeper (WK)
 * strictly from the team's actual squad roster.
 */
export function getTeamMatchRoles(teamShort: string): TeamMatchRoles {
  const squad = getTeamSquad(teamShort);
  const captain =
    [...squad]
      .filter((p) => p.battingOrder <= 6)
      .sort((a, b) => b.career.matches - a.career.matches)[0] ?? squad[0];
  const viceCaptain =
    [...squad]
      .filter((p) => p.id !== captain.id && p.battingOrder <= 7)
      .sort((a, b) => b.career.matches - a.career.matches)[0] ?? squad[1] ?? squad[0];
  const wicketkeeper =
    squad.find((p) => p.role === 'Wicketkeeper') ?? squad[4] ?? squad[0];
  return { squad, captain, viceCaptain, wicketkeeper };
}

// =====================================================================
// REAL MANUAL & AUTO TOSS ENGINE (Single Source of Truth)
// =====================================================================

export type TossCoinSide = 'HEADS' | 'TAILS';
export type TossPhase = 'intro' | 'calling' | 'flipping' | 'winner_choice' | 'confirmed';
export type TossWinner = 'player' | 'opponent';

export interface ResolvedTossResult {
  userCall: TossCoinSide;
  coinResult: TossCoinSide;
  winner: TossWinner;
  decision: 'bat' | 'bowl';
  resultingRole: InningsRole;
  reason: string;
}

export function flipTossCoin(rng: () => number = Math.random): TossCoinSide {
  return rng() < 0.5 ? 'HEADS' : 'TAILS';
}

export function computeResultingRole(
  winner: TossWinner,
  decision: 'bat' | 'bowl'
): InningsRole {
  if (winner === 'player') {
    return decision === 'bat' ? 'batting' : 'bowling';
  }
  return decision === 'bat' ? 'bowling' : 'batting';
}

/**
 * Situational AI toss decision based on actual venue pitch/ambient conditions and format length.
 */
export function decideAiTossChoice(
  stadium: StadiumDef,
  overs: number,
  rng: () => number = Math.random
): { decision: 'bat' | 'bowl'; reason: string } {
  let bowlProb = 0.5;
  if (stadium.swingFactor >= 1.08) bowlProb += 0.18;
  if (stadium.ambientTone === 'dusk' || stadium.ambientTone === 'cool') bowlProb += 0.12;
  if (stadium.spinFactor >= 1.08) bowlProb -= 0.14;
  if (overs <= 5) bowlProb += 0.08; // Short sprints slightly favour chasing
  if (overs >= 50) bowlProb -= 0.10; // Long ODIs often favour runs on the board
  const clamped = Math.max(0.18, Math.min(0.82, bowlProb));
  const decision: 'bat' | 'bowl' = rng() < clamped ? 'bowl' : 'bat';

  if (decision === 'bowl') {
    if (stadium.swingFactor >= 1.08) {
      return { decision, reason: 'looking to exploit early movement' };
    }
    if (stadium.ambientTone === 'dusk' || stadium.ambientTone === 'cool') {
      return { decision, reason: 'preferring to chase under lights' };
    }
    return { decision, reason: 'backing their bowling attack first' };
  }
  if (stadium.spinFactor >= 1.08) {
    return { decision, reason: 'keen to bat on the best surface' };
  }
  return { decision, reason: 'aiming to put runs on the board' };
}

/**
 * Resolves a complete, genuine random toss atomically.
 * Used by Auto Toss, Skip All (before manual toss finished), and unit tests.
 */
export function resolveCompleteToss(
  preferredCall: TossCoinSide | null,
  stadium: StadiumDef,
  overs: number,
  rng: () => number = Math.random
): ResolvedTossResult {
  const userCall: TossCoinSide = preferredCall ?? (rng() < 0.5 ? 'HEADS' : 'TAILS');
  const coinResult = flipTossCoin(rng);
  const winner: TossWinner = userCall === coinResult ? 'player' : 'opponent';
  if (winner === 'player') {
    const aiPick = decideAiTossChoice(stadium, overs, rng);
    return {
      userCall,
      coinResult,
      winner,
      decision: aiPick.decision,
      resultingRole: computeResultingRole(winner, aiPick.decision),
      reason: 'auto-selected at skip',
    };
  }
  const aiPick = decideAiTossChoice(stadium, overs, rng);
  return {
    userCall,
    coinResult,
    winner,
    decision: aiPick.decision,
    resultingRole: computeResultingRole(winner, aiPick.decision),
    reason: aiPick.reason,
  };
}

export interface TossDisplayData {
  winnerTeam: TeamDef;
  loserTeam: TeamDef;
  decision: 'bat' | 'bowl';
  coinSide: TossCoinSide;
  summaryLine: string;
}

/**
 * Formats toss outcome strictly from a resolved toss or MatchConfig role (zero conflicting state).
 */
export function getTossDisplayData(
  config: MatchConfig,
  playerTeam: TeamDef,
  opponentTeam: TeamDef,
  resolved?: ResolvedTossResult | null
): TossDisplayData {
  if (resolved) {
    const winnerTeam = resolved.winner === 'player' ? playerTeam : opponentTeam;
    const loserTeam = resolved.winner === 'player' ? opponentTeam : playerTeam;
    return {
      winnerTeam,
      loserTeam,
      decision: resolved.decision,
      coinSide: resolved.coinResult,
      summaryLine: `${winnerTeam.name} won the toss and elected to ${resolved.decision} first`,
    };
  }
  const playerWonToss = config.mode !== 'scenario';
  const winnerTeam = playerWonToss ? playerTeam : opponentTeam;
  const loserTeam = playerWonToss ? opponentTeam : playerTeam;
  const decision: 'bat' | 'bowl' = playerWonToss
    ? config.role === 'batting'
      ? 'bat'
      : 'bowl'
    : config.role === 'batting'
      ? 'bowl'
      : 'bat';
  const coinSeed =
    (config.playerTeamId.charCodeAt(0) || 0) +
    (config.opponentTeamId.charCodeAt(0) || 0) +
    config.overs;
  const coinSide: TossCoinSide = coinSeed % 2 === 0 ? 'HEADS' : 'TAILS';
  return {
    winnerTeam,
    loserTeam,
    decision,
    coinSide,
    summaryLine: `${winnerTeam.name} won the toss and elected to ${decision} first`,
  };
}

/**
 * Exact pre-match broadcast sequence:
 * - Quick / Tournament (Live Toss): Empty Stadium -> Pitch Glide -> 3D Coin Toss -> Squad XI -> Fielding Line Walkout -> Opening Batters Entry -> Match
 * - Quick / Tournament (Auto Toss): Empty Stadium -> Pitch Glide -> Squad XI -> Fielding Line Walkout -> Opening Batters Entry -> Match
 * - Scenario: Concise Match Intro only
 * - Practice Nets: Short Academy Intro only
 * - Resumed saved match: [] (skip completely)
 */
export function buildPreMatchSequence(
  config: MatchConfig,
  cinematicsEnabled: boolean,
  isResumedMatch: boolean
): CinematicCueId[] {
  if (isResumedMatch) return [];
  if (config.mode === 'nets') {
    return cinematicsEnabled ? ['practice_intro'] : [];
  }
  if (config.mode === 'scenario') {
    return cinematicsEnabled ? ['batsman_walkout'] : [];
  }
  if (!cinematicsEnabled) {
    return [];
  }
  if (config.autoToss) {
    return ['stadium_opening', 'pitch_report', 'squad_intro', 'team_walkout', 'batsman_walkout'];
  }
  return [
    'stadium_opening',
    'pitch_report',
    'toss_ceremony',
    'squad_intro',
    'team_walkout',
    'batsman_walkout',
  ];
}

export interface PlayerOfTheMatchData {
  name: string;
  teamId: string;
  teamName: string;
  role: string;
  headlineStat: string;
  secondaryStat: string;
}

/**
 * Selects the Player of the Match dynamically from the completed match summary
 * and real squad rosters (never hardcoded names or fake figures).
 */
export function computePlayerOfTheMatch(
  result: MatchResultSummary,
  playerTeam: TeamDef,
  opponentTeam: TeamDef
): PlayerOfTheMatchData {
  const playerWon = result.didWin === true;
  const winningTeam = playerWon ? playerTeam : result.didWin === false ? opponentTeam : playerTeam;
  const winningRoles = getTeamMatchRoles(winningTeam.short);

  if (result.didWin === true) {
    if (result.wicketsTaken >= 3 && result.playerRuns < 35) {
      const bowlerLog = result.ballLog.filter((b) => b.role === 'bowling' && b.dismissal);
      const bowlerCounts = new Map<string, number>();
      for (const b of bowlerLog) {
        const key = b.bowlerName || winningRoles.captain.name;
        bowlerCounts.set(key, (bowlerCounts.get(key) ?? 0) + 1);
      }
      const topBowler = [...bowlerCounts.entries()].sort((a, b) => b[1] - a[1])[0];
      const name = topBowler?.[0] ?? getSquadBatter(winningTeam.short, 11).name;
      return {
        name,
        teamId: winningTeam.id,
        teamName: winningTeam.name,
        role: 'Leading Bowler',
        headlineStat: `${result.wicketsTaken} Wickets`,
        secondaryStat: `Match-winning spell vs ${opponentTeam.short}`,
      };
    }

    const batter = getSquadBatter(playerTeam.short, 1);
    const sr = result.playerBalls > 0 ? Math.round((result.playerRuns / result.playerBalls) * 100) : 0;
    return {
      name: batter.name,
      teamId: playerTeam.id,
      teamName: playerTeam.name,
      role: batter.role,
      headlineStat: `${result.playerRuns}* (${result.playerBalls}b)`,
      secondaryStat: `${result.fours}×4 · ${result.sixes}×6 · SR ${sr}`,
    };
  }

  if (result.didWin === false) {
    const oppLead = getSquadBatter(opponentTeam.short, 1);
    return {
      name: oppLead.name,
      teamId: opponentTeam.id,
      teamName: opponentTeam.name,
      role: oppLead.role,
      headlineStat: `${result.opponentRuns}/${result.opponentWickets}`,
      secondaryStat: `${opponentTeam.short} team innings`,
    };
  }

  return {
    name: winningRoles.captain.name,
    teamId: winningTeam.id,
    teamName: winningTeam.name,
    role: `${winningRoles.captain.role} (C)`,
    headlineStat: `${result.playerRuns}/${result.playerWickets}`,
    secondaryStat: `${result.fours}×4 · ${result.sixes}×6`,
  };
}

export interface CinematicCameraPose {
  pos: [number, number, number];
  lookAt: [number, number, number];
  fov: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export interface SampleCinematicCameraOptions {
  showTournamentTrophy?: boolean;
  winningSide?: 'batting' | 'bowling' | 'tie' | null;
}

/**
 * Computes isolated broadcast camera keyframes for every cinematic cutscene.
 * Completely independent from the gameplay camera controller.
 */
export function sampleCinematicCamera(
  cueId: CinematicCueId,
  rawProgress: number,
  role: InningsRole,
  aspect: number,
  options?: SampleCinematicCameraOptions
): CinematicCameraPose {
  const t = Math.max(0, Math.min(1, rawProgress));
  const e = smoothstep01(t);
  const portraitBoost = aspect < 0.8 ? 14 : 0;

  switch (cueId) {
    case 'stadium_opening': {
      // Sweeping aerial orbit over the completely empty stadium & square
      const angle = lerp(-0.82, 0.52, e);
      const r = lerp(56, 33, e);
      const y = lerp(26, 11.2, e);
      return {
        pos: [Math.sin(angle) * r, y, -Math.cos(angle) * r],
        lookAt: [0, 1.2, 0],
        fov: lerp(50, 44, e) + portraitBoost,
      };
    }
    case 'pitch_report': {
      // Unobstructed low-angle rail glide down the 22-yard pitch strip & stumps
      const z = lerp(-12.2, 10.6, e);
      const x = Math.sin(e * Math.PI) * 1.15 + lerp(-0.55, 0.65, e);
      const y = lerp(1.75, 1.18, e);
      return {
        pos: [x, y, z],
        lookAt: [0, 0.55, lerp(5.0, -3.5, e)],
        fov: 38 + portraitBoost,
      };
    }
    case 'squad_intro': {
      const angle = lerp(-0.28, 0.28, e);
      return {
        pos: [Math.sin(angle) * 29, 8.6, Math.cos(angle) * 25],
        lookAt: [0, 1.2, -1.5],
        fov: 45 + portraitBoost,
      };
    }
    case 'toss_ceremony': {
      // Clean centered framing of Umpire + both captains positioned above the compact bottom switch
      const driftX = lerp(-0.85, 0.85, e);
      return {
        pos: [driftX, 1.85, 6.2],
        lookAt: [0, 0.92, -0.6],
        fov: 38 + portraitBoost,
      };
    }
    case 'team_walkout': {
      // Side-front broadcast shot tracking the fielding XI walking onto the field in a single file line
      return {
        pos: [lerp(-7.2, -5.8, e), lerp(2.6, 2.3, e), lerp(-8.5, -13.5, e)],
        lookAt: [lerp(0.2, 0.0, e), 1.05, lerp(-21.0, -16.5, e)],
        fov: 40 + portraitBoost,
      };
    }
    case 'batsman_walkout': {
      // Smooth front-3/4 shot tracking BOTH opening batters walking in from the boundary together (not jumping to crease!)
      return {
        pos: [lerp(-5.6, -4.4, e), lerp(1.9, 1.75, e), lerp(14.5, 11.2, e)],
        lookAt: [0.0, 1.12, lerp(23.0, 17.5, e)],
        fov: 40 + portraitBoost,
      };
    }
    case 'batter_crossing': {
      // Front broadcast view looking down the pitch at the incoming batsman walking in, with outgoing batsman passing by
      const isPortrait = aspect < 0.8;
      return {
        pos: [
          lerp(-0.4, 0.4, e),
          isPortrait ? 1.70 : 1.50,
          lerp(10.5, 12.0, e),
        ],
        lookAt: [0.0, 1.10, lerp(22.0, 18.0, e)],
        fov: (isPortrait ? 40 : 36) + portraitBoost * 0.25,
      };
    }
    case 'bowler_intro': {
      const x = lerp(2.8, -1.6, e);
      return {
        pos: [x, 1.95, lerp(-19.5, -15.2, e)],
        lookAt: [0.35, 1.25, -11.8],
        fov: 38 + portraitBoost,
      };
    }
    case 'boundary_four': {
      return {
        pos: [lerp(-3.8, -1.8, e), 1.85, 12.2],
        lookAt: [0, 1.22, 8.2],
        fov: 38 + portraitBoost,
      };
    }
    case 'boundary_six': {
      return {
        pos: [lerp(3.2, 6.8, e), lerp(1.6, 5.2, e), lerp(12.6, 15.8, e)],
        lookAt: [0, lerp(1.8, 7.5, e), -12],
        fov: 44 + portraitBoost,
      };
    }
    case 'wicket_celebration': {
      return {
        pos: [lerp(-3.6, 3.2, e), 1.65, lerp(12.0, 13.4, e)],
        lookAt: [0, 0.92, 9.5],
        fov: 36 + portraitBoost,
      };
    }
    case 'fifty_celebration': {
      // Classic close-up hero framing for dignified 50 bat-raise toward pavilion
      const isPortrait = aspect < 0.8;
      return {
        pos: [
          lerp(isPortrait ? -1.15 : -1.55, isPortrait ? 0.85 : 1.05, e),
          lerp(1.46, 1.42, e),
          lerp(isPortrait ? 5.15 : 5.55, isPortrait ? 5.45 : 5.85, e),
        ],
        lookAt: [lerp(0.0, 0.12, e), 1.24, 8.75],
        fov: (isPortrait ? 42 : 35) + portraitBoost * 0.4,
      };
    }
    case 'century_celebration': {
      // Hero 3/4 side-front close-up framing the full horizontal Gun-Shot bat silhouette & sky salute
      const isPortrait = aspect < 0.8;
      return {
        pos: [
          lerp(isPortrait ? -1.75 : -2.35, isPortrait ? 0.72 : 0.96, e),
          lerp(1.44, 1.40, e),
          lerp(isPortrait ? 5.20 : 5.75, isPortrait ? 5.55 : 6.05, e),
        ],
        lookAt: [lerp(0.06, 0.14, e), 1.20, 8.75],
        fov: (isPortrait ? 42 : 35) + portraitBoost * 0.4,
      };
    }
    case 'match_win': {
      const isPortrait = aspect < 0.8;
      if (options?.showTournamentTrophy) {
        // Close-up front-facing broadcast view framing the full squad & overhead trophy lift
        return {
          pos: [
            lerp(isPortrait ? -0.28 : -0.45, isPortrait ? 0.28 : 0.45, e),
            lerp(1.46, 1.56, e),
            lerp(isPortrait ? 7.45 : 6.05, isPortrait ? 6.35 : 5.05, e),
          ],
          lookAt: [0, isPortrait ? 1.44 : 1.48, 0.75],
          fov: isPortrait ? 45 : 38,
        };
      }
      // Normal match win: close-up handshake / team chat first half (0..0.48), then follow players walking off calmly toward pavilion (-Z)
      const walkCamPhase = smoothstep01((t - 0.44) / 0.56);
      return {
        pos: [
          lerp(isPortrait ? -0.65 : -0.95, isPortrait ? 1.65 : 2.35, walkCamPhase),
          lerp(1.38, 1.72, walkCamPhase),
          lerp(isPortrait ? 5.65 : 4.65, isPortrait ? 4.45 : 3.85, walkCamPhase),
        ],
        lookAt: [0, lerp(1.06, 1.04, walkCamPhase), lerp(0.95, -2.85, walkCamPhase)],
        fov: isPortrait ? 44 : 37,
      };
    }
    case 'practice_intro': {
      return {
        pos: [lerp(-2.2, 0, e), lerp(3.4, 1.85, e), lerp(15.5, 11.2, e)],
        lookAt: [0, 1.05, -7.0],
        fov: (role === 'bowling' ? 48 : 44) + portraitBoost,
      };
    }
  }
}
