import { formatOvers, getTeam } from './data';
import type {
  BallRecord,
  InningsRole,
  SavedInProgressMatch,
  TournamentFixture,
  TournamentState,
} from './types';

export const ACTIVE_MATCH_STORAGE_KEY = 'nextgen_cricket_active_match_v1';
export const ACTIVE_MATCH_SCHEMA_VERSION = 1;

export interface MatchResumeDisplay {
  teamAId: string;
  teamAShort: string;
  teamBId: string;
  teamBShort: string;
  battingTeamId: string;
  battingTeamShort: string;
  bowlingTeamShort: string;
  scoreLine: string; // e.g. "125/3"
  oversText: string; // e.g. "16.4"
  maxOvers: number;
  inningsNum: 1 | 2;
  role: InningsRole;
  targetRuns: number | null;
  runsNeeded: number | null;
  ballsRemaining: number;
  requiredRunRate: number | null;
  strikerName: string;
  strikerScore: string;
  nonStrikerName: string;
  nonStrikerScore: string;
  bowlerName: string;
  bowlerFigures: string;
  summaryLine: string; // e.g. "125/3 (16.4 ov)"
}

export interface BowlerFigures {
  bowlerName: string;
  legalBalls: number;
  oversText: string;
  runsConceded: number;
  wickets: number;
  economy: number;
}

function getDefaultStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in private contexts
  }
  return null;
}

export function hasMatchMeaningfulProgress(snap: SavedInProgressMatch): boolean {
  if (!snap || !snap.inningsState) return false;
  if (snap.config.mode === 'nets') return false;
  return (
    snap.inningsNum === 2 ||
    snap.inningsBreak !== null ||
    snap.ballLog.length > 0 ||
    snap.inningsState.legalBalls > 0 ||
    snap.inningsState.runs > 0 ||
    snap.inningsState.wickets > 0 ||
    snap.playerBalls > 0 ||
    snap.opponentBalls > 0
  );
}

export function isValidSavedInProgressMatch(raw: unknown): raw is SavedInProgressMatch {
  if (!raw || typeof raw !== 'object') return false;
  const s = raw as Partial<SavedInProgressMatch>;
  if (s.version !== ACTIVE_MATCH_SCHEMA_VERSION) return false;
  if (!s.config || typeof s.config !== 'object') return false;
  if (s.config.mode === 'nets') return false;
  if (s.inningsNum !== 1 && s.inningsNum !== 2) return false;
  if (s.role !== 'batting' && s.role !== 'bowling') return false;
  if (!s.inningsState || typeof s.inningsState !== 'object') return false;
  if (!s.inningsState.striker || !s.inningsState.nonStriker) return false;
  if (!Array.isArray(s.ballLog)) return false;
  if (typeof s.playerRuns !== 'number' || typeof s.opponentRuns !== 'number') return false;
  if (typeof s.playerBalls !== 'number' || typeof s.opponentBalls !== 'number') return false;
  if (!s.currentBowler || typeof s.currentBowler.name !== 'string') return false;
  return true;
}

export function serializeInProgressMatch(snap: SavedInProgressMatch): string {
  return JSON.stringify({
    ...snap,
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    savedAt: snap.savedAt || Date.now(),
  });
}

export function saveInProgressMatch(
  snap: SavedInProgressMatch,
  storage: Storage | null = getDefaultStorage()
): boolean {
  if (!storage || !isValidSavedInProgressMatch(snap)) return false;
  try {
    storage.setItem(ACTIVE_MATCH_STORAGE_KEY, serializeInProgressMatch(snap));
    return true;
  } catch {
    return false;
  }
}

export function loadInProgressMatch(
  storage: Storage | null = getDefaultStorage()
): SavedInProgressMatch | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACTIVE_MATCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isValidSavedInProgressMatch(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearInProgressMatch(
  storage: Storage | null = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(ACTIVE_MATCH_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

export function isSavedMatchForTournament(
  saved: SavedInProgressMatch | null | undefined,
  tournament: TournamentState | null | undefined
): saved is SavedInProgressMatch {
  if (!saved || !tournament) return false;
  if (saved.config.mode !== 'tournament') return false;
  if (saved.tournamentId !== tournament.id) return false;
  if (!saved.fixtureId) return false;
  const fixture = tournament.fixtures.find((f) => f.id === saved.fixtureId);
  if (!fixture || fixture.status !== 'upcoming') return false;
  return hasMatchMeaningfulProgress(saved);
}

export function isSavedMatchForFixture(
  saved: SavedInProgressMatch | null | undefined,
  tournament: TournamentState | null | undefined,
  fixture: TournamentFixture | null | undefined
): saved is SavedInProgressMatch {
  if (!fixture || !isSavedMatchForTournament(saved, tournament)) return false;
  return saved.fixtureId === fixture.id;
}

export function deriveBowlerFiguresFromLog(
  ballLog: BallRecord[],
  bowlerName: string,
  role: InningsRole
): BowlerFigures {
  const relevant = ballLog.filter(
    (b) => b.role === role && b.bowlerName === bowlerName
  );
  let legalBalls = 0;
  let runsConceded = 0;
  let wickets = 0;
  for (const b of relevant) {
    if (!b.isWide && !b.isNoBall) {
      legalBalls += 1;
    }
    runsConceded += b.runs;
    if (b.dismissal) {
      wickets += 1;
    }
  }
  const economy =
    legalBalls > 0 ? Number(((runsConceded / legalBalls) * 6).toFixed(2)) : 0;
  return {
    bowlerName,
    legalBalls,
    oversText: formatOvers(legalBalls),
    runsConceded,
    wickets,
    economy,
  };
}

export function computeMatchResumeDisplay(
  saved: SavedInProgressMatch
): MatchResumeDisplay {
  const playerTeam = getTeam(saved.config.playerTeamId);
  const oppTeam = getTeam(saved.config.opponentTeamId);
  const battingIsPlayer = saved.role === 'batting';
  const battingTeam = battingIsPlayer ? playerTeam : oppTeam;
  const bowlingTeam = battingIsPlayer ? oppTeam : playerTeam;

  const runs = battingIsPlayer ? saved.playerRuns : saved.opponentRuns;
  const wickets = battingIsPlayer ? saved.playerWickets : saved.opponentWickets;
  const legalBalls = battingIsPlayer ? saved.playerBalls : saved.opponentBalls;

  const maxBalls = saved.config.overs * 6;
  const ballsRemaining = Math.max(0, maxBalls - legalBalls);
  const runsNeeded =
    saved.targetRuns !== null ? Math.max(0, saved.targetRuns - runs) : null;
  const requiredRunRate =
    runsNeeded !== null && ballsRemaining > 0
      ? Number(((runsNeeded / ballsRemaining) * 6).toFixed(2))
      : runsNeeded === 0
        ? 0
        : null;

  const bowlerFigs = deriveBowlerFiguresFromLog(
    saved.ballLog,
    saved.currentBowler.name,
    saved.role
  );

  const scoreLine = `${runs}/${wickets}`;
  const oversText = formatOvers(legalBalls);

  return {
    teamAId: playerTeam.id,
    teamAShort: playerTeam.short,
    teamBId: oppTeam.id,
    teamBShort: oppTeam.short,
    battingTeamId: battingTeam.id,
    battingTeamShort: battingTeam.short,
    bowlingTeamShort: bowlingTeam.short,
    scoreLine,
    oversText,
    maxOvers: saved.config.overs,
    inningsNum: saved.inningsNum,
    role: saved.role,
    targetRuns: saved.targetRuns,
    runsNeeded,
    ballsRemaining,
    requiredRunRate,
    strikerName: saved.inningsState.striker.name,
    strikerScore: `${saved.inningsState.striker.runs} (${saved.inningsState.striker.balls})`,
    nonStrikerName: saved.inningsState.nonStriker.name,
    nonStrikerScore: `${saved.inningsState.nonStriker.runs} (${saved.inningsState.nonStriker.balls})`,
    bowlerName: saved.currentBowler.name,
    bowlerFigures: `${bowlerFigs.wickets}/${bowlerFigs.runsConceded} (${bowlerFigs.oversText})`,
    summaryLine: `${scoreLine} (${oversText} ov)`,
  };
}
