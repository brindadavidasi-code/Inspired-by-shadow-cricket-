import { formatOvers, getTeam } from './data';
import type {
  BallRecord,
  GameMode,
  InningsRole,
  SavedInProgressMatch,
  TournamentFixture,
  TournamentState,
} from './types';

// Legacy shared key kept solely for backward-compatible migration.
export const ACTIVE_MATCH_STORAGE_KEY = 'nextgen_cricket_active_match_v1';

// Isolated per-mode storage namespaces so modes never overwrite or clear each other.
export const QUICK_MATCH_STORAGE_KEY = 'nextgen_cricket_quick_match_v1';
export const TOURNAMENT_MATCH_STORAGE_KEY = 'nextgen_cricket_tournament_match_v1';
export const PRACTICE_SESSION_STORAGE_KEY = 'nextgen_cricket_practice_session_v1';

export const ACTIVE_MATCH_SCHEMA_VERSION = 1;
export const PRACTICE_SESSION_SCHEMA_VERSION = 1;

export interface PracticeSessionState {
  version: number;
  updatedAt: number;
  filter: 'mixed' | 'fast' | 'spin';
  role: InningsRole;
  ballsFaced: number;
  sweetSpots: number;
}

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

export function createMatchId(mode: GameMode): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${mode}_${Date.now()}_${rand}`;
}

export function getStorageKeyForMode(mode: GameMode): string | null {
  if (mode === 'quick') return QUICK_MATCH_STORAGE_KEY;
  if (mode === 'tournament') return TOURNAMENT_MATCH_STORAGE_KEY;
  return null;
}

export function hasMatchMeaningfulProgress(snap: SavedInProgressMatch): boolean {
  if (!snap || !snap.inningsState) return false;
  if (snap.config.mode === 'nets' || snap.config.mode === 'scenario') return false;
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
  if (s.config.mode === 'nets' || s.config.mode === 'scenario') return false;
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
    matchId: snap.matchId || createMatchId(snap.config.mode),
  });
}

function parseSavedMatch(raw: string | null): SavedInProgressMatch | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isValidSavedInProgressMatch(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function saveMatchForMode(
  snap: SavedInProgressMatch,
  expectedMode: 'quick' | 'tournament',
  storage: Storage | null
): boolean {
  if (!storage || !isValidSavedInProgressMatch(snap)) return false;
  if (snap.config.mode !== expectedMode) return false;
  const key = getStorageKeyForMode(expectedMode);
  if (!key) return false;
  try {
    storage.setItem(key, serializeInProgressMatch(snap));
    return true;
  } catch {
    return false;
  }
}

function loadMatchForMode(
  expectedMode: 'quick' | 'tournament',
  storage: Storage | null
): SavedInProgressMatch | null {
  if (!storage) return null;
  const key = getStorageKeyForMode(expectedMode);
  if (!key) return null;
  try {
    const direct = parseSavedMatch(storage.getItem(key));
    if (direct && direct.config.mode === expectedMode) {
      return direct;
    }
    // One-time safe migration from legacy shared storage key if it holds this mode.
    const legacy = parseSavedMatch(storage.getItem(ACTIVE_MATCH_STORAGE_KEY));
    if (legacy && legacy.config.mode === expectedMode) {
      try {
        storage.setItem(key, serializeInProgressMatch(legacy));
        storage.removeItem(ACTIVE_MATCH_STORAGE_KEY);
      } catch {
        // Still return migrated data in memory even if write fails.
      }
      return legacy;
    }
    return null;
  } catch {
    return null;
  }
}

function clearMatchForMode(
  expectedMode: 'quick' | 'tournament',
  storage: Storage | null
): void {
  if (!storage) return;
  const key = getStorageKeyForMode(expectedMode);
  if (!key) return;
  try {
    storage.removeItem(key);
    // Only remove legacy key if it stores a match belonging to this exact mode.
    const legacy = parseSavedMatch(storage.getItem(ACTIVE_MATCH_STORAGE_KEY));
    if (legacy && legacy.config.mode === expectedMode) {
      storage.removeItem(ACTIVE_MATCH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage removal errors
  }
}

// --- Explicit Mode-Isolated Quick Match Persistence ---
export function saveQuickMatch(
  snap: SavedInProgressMatch,
  storage: Storage | null = getDefaultStorage()
): boolean {
  return saveMatchForMode(snap, 'quick', storage);
}

export function loadQuickMatch(
  storage: Storage | null = getDefaultStorage()
): SavedInProgressMatch | null {
  return loadMatchForMode('quick', storage);
}

export function clearQuickMatch(
  storage: Storage | null = getDefaultStorage()
): void {
  clearMatchForMode('quick', storage);
}

// --- Explicit Mode-Isolated Tournament Match Persistence ---
export function saveTournamentMatch(
  snap: SavedInProgressMatch,
  storage: Storage | null = getDefaultStorage()
): boolean {
  return saveMatchForMode(snap, 'tournament', storage);
}

export function loadTournamentMatch(
  storage: Storage | null = getDefaultStorage()
): SavedInProgressMatch | null {
  return loadMatchForMode('tournament', storage);
}

export function clearTournamentMatch(
  storage: Storage | null = getDefaultStorage()
): void {
  clearMatchForMode('tournament', storage);
}

// --- Independent Practice Mode Session Persistence (never touches match saves) ---
export function savePracticeSessionState(
  state: Omit<PracticeSessionState, 'version' | 'updatedAt'> & { updatedAt?: number },
  storage: Storage | null = getDefaultStorage()
): boolean {
  if (!storage) return false;
  try {
    const payload: PracticeSessionState = {
      version: PRACTICE_SESSION_SCHEMA_VERSION,
      updatedAt: state.updatedAt ?? Date.now(),
      filter: state.filter,
      role: state.role,
      ballsFaced: Math.max(0, Math.floor(state.ballsFaced)),
      sweetSpots: Math.max(0, Math.floor(state.sweetSpots)),
    };
    storage.setItem(PRACTICE_SESSION_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadPracticeSessionState(
  storage: Storage | null = getDefaultStorage()
): PracticeSessionState | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(PRACTICE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PracticeSessionState>;
    if (parsed.version !== PRACTICE_SESSION_SCHEMA_VERSION) return null;
    if (parsed.filter !== 'mixed' && parsed.filter !== 'fast' && parsed.filter !== 'spin') {
      return null;
    }
    if (parsed.role !== 'batting' && parsed.role !== 'bowling') return null;
    return {
      version: PRACTICE_SESSION_SCHEMA_VERSION,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
      filter: parsed.filter,
      role: parsed.role,
      ballsFaced: typeof parsed.ballsFaced === 'number' ? parsed.ballsFaced : 0,
      sweetSpots: typeof parsed.sweetSpots === 'number' ? parsed.sweetSpots : 0,
    };
  } catch {
    return null;
  }
}

export function clearPracticeSessionState(
  storage: Storage | null = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(PRACTICE_SESSION_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}

// --- Mode-Routed Compatible Wrappers ---
export function saveInProgressMatch(
  snap: SavedInProgressMatch,
  storage: Storage | null = getDefaultStorage()
): boolean {
  if (!storage || !isValidSavedInProgressMatch(snap)) return false;
  if (snap.config.mode === 'quick') {
    return saveQuickMatch(snap, storage);
  }
  if (snap.config.mode === 'tournament') {
    return saveTournamentMatch(snap, storage);
  }
  return false;
}

export function loadInProgressMatch(
  storage: Storage | null = getDefaultStorage(),
  mode?: 'quick' | 'tournament'
): SavedInProgressMatch | null {
  if (!storage) return null;
  if (mode === 'quick') return loadQuickMatch(storage);
  if (mode === 'tournament') return loadTournamentMatch(storage);
  return (
    loadTournamentMatch(storage) ??
    loadQuickMatch(storage) ??
    parseSavedMatch(storage.getItem(ACTIVE_MATCH_STORAGE_KEY))
  );
}

export function clearInProgressMatch(
  storage: Storage | null = getDefaultStorage(),
  mode?: 'quick' | 'tournament'
): void {
  if (!storage) return;
  if (mode === 'quick') {
    clearQuickMatch(storage);
    return;
  }
  if (mode === 'tournament') {
    clearTournamentMatch(storage);
    return;
  }
  try {
    storage.removeItem(QUICK_MATCH_STORAGE_KEY);
    storage.removeItem(TOURNAMENT_MATCH_STORAGE_KEY);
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
