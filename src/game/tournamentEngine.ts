import { STADIUMS, TEAMS, formatOvers, getStadium, getTeam } from './data';
import { normalizeDifficulty } from './difficulty';
import { getSquadBatter, getSquadBowlerRotation, getTeamSquad } from './squads';
import type {
  BallRecord,
  Difficulty,
  MatchResultSummary,
  StadiumId,
  TournamentFixture,
  TournamentFormatConfig,
  TournamentFormatId,
  TournamentInningsScore,
  TournamentMatchDetails,
  TournamentPlayerAggregate,
  TournamentPlayerMatchBatter,
  TournamentPlayerMatchBowler,
  TournamentStage,
  TournamentStandingRow,
  TournamentState,
} from './types';

export const TOURNAMENT_STORAGE_KEY = 'nextgen_cricket_tournament_v2';
const TOURNAMENT_SCHEMA_VERSION = 2;

export const TOURNAMENT_FORMATS: Record<TournamentFormatId, TournamentFormatConfig> = {
  odi_wc: {
    id: 'odi_wc',
    name: 'ODI World Cup',
    shortName: 'ODI World Cup',
    subtitle: '10 Teams · Single League · Top 4 Qualify',
    badge: '50 OVERS',
    overs: 50,
    wicketsLimit: 10,
    teamCount: 10,
    hasGroups: true,
    groupLabels: ['ALL'],
    qualifyPerGroup: 4,
    totalMatches: 48, // 45 league + 2 SF + 1 Final
    finalStadiumId: 'london',
  },
  t20_wc: {
    id: 't20_wc',
    name: 'T20 World Cup',
    shortName: 'T20 World Cup',
    subtitle: '2 Groups of 5 · Top 2 Per Group Qualify',
    badge: '20 OVERS',
    overs: 20,
    wicketsLimit: 10,
    teamCount: 10,
    hasGroups: true,
    groupLabels: ['A', 'B'],
    qualifyPerGroup: 2,
    totalMatches: 23, // 20 group + 2 SF + 1 Final
    finalStadiumId: 'mumbai',
  },
  knockout_cup: {
    id: 'knockout_cup',
    name: 'NextGen Knockout Cup',
    shortName: 'Knockout Cup',
    subtitle: '8 Teams · Sudden Death · Quick Sprint',
    badge: '2 OVERS',
    overs: 2,
    wicketsLimit: 4,
    teamCount: 8,
    hasGroups: false,
    groupLabels: [],
    qualifyPerGroup: 0,
    totalMatches: 7, // 4 QF + 2 SF + 1 Final
    finalStadiumId: 'mumbai',
  },
};

export const TOURNAMENT_FORMAT_LIST: TournamentFormatConfig[] = [
  TOURNAMENT_FORMATS.odi_wc,
  TOURNAMENT_FORMATS.t20_wc,
  TOURNAMENT_FORMATS.knockout_cup,
];

export const TOURNAMENT_OVER_PRESETS: readonly number[] = [2, 5, 10, 20, 50] as const;

export function getTournamentWicketsLimit(overs: number): number {
  const safeOvers = Math.max(1, Math.min(50, Math.round(overs)));
  if (safeOvers <= 2) return 4;
  if (safeOvers <= 5) return 6;
  return 10;
}

export interface CreateTournamentOptions {
  overs?: number;
  difficulty?: Difficulty;
}

export interface RecordedMatchPayload {
  scoreA: TournamentInningsScore;
  scoreB: TournamentInningsScore;
  winnerId: string | null;
  isTie: boolean;
  summaryText: string;
  simulatedByAI: boolean;
  details: TournamentMatchDetails;
  finalMatchSummary?: MatchResultSummary | null;
}

function getEffectiveMaxWickets(wicketsLimit: number): number {
  return Math.min(10, Math.max(1, Math.floor(wicketsLimit)));
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function randRange(rng: () => number, min: number, max: number): number {
  return min + rng() * (max - min);
}

function randInt(rng: () => number, min: number, max: number): number {
  return Math.floor(randRange(rng, min, max + 1));
}

function pickStadium(index: number): StadiumId {
  return STADIUMS[index % STADIUMS.length].id;
}

/**
 * Generates balanced single round-robin rounds using the Circle Method.
 * Each round returns an array of [teamAId, teamBId] pairs (no BYEs).
 */
function generateCircleRoundRobin(teamIds: string[]): Array<Array<[string, string]>> {
  const list = [...teamIds];
  const hasBye = list.length % 2 === 1;
  if (hasBye) {
    list.push('__BYE__');
  }
  const n = list.length;
  const roundsCount = n - 1;
  const half = n / 2;
  const rounds: Array<Array<[string, string]>> = [];

  for (let r = 0; r < roundsCount; r++) {
    const pairs: Array<[string, string]> = [];
    for (let i = 0; i < half; i++) {
      const a = list[i];
      const b = list[n - 1 - i];
      if (a !== '__BYE__' && b !== '__BYE__') {
        pairs.push(r % 2 === 0 ? [a, b] : [b, a]);
      }
    }
    rounds.push(pairs);
    // Rotate everything except index 0
    const last = list.pop()!;
    list.splice(1, 0, last);
  }
  return rounds;
}

/**
 * Reorders Round 1 pairs so that a match featuring `playerTeamId` is placed first (Match 1).
 */
function prioritizePlayerInRoundOne(
  rounds: Array<Array<[string, string]>>,
  playerTeamId: string
): Array<Array<[string, string]>> {
  if (rounds.length === 0) return rounds;
  const roundIdx = rounds.findIndex((r) =>
    r.some(([a, b]) => a === playerTeamId || b === playerTeamId)
  );
  if (roundIdx > 0) {
    const [targetRound] = rounds.splice(roundIdx, 1);
    rounds.unshift(targetRound);
  }
  const r1 = rounds[0];
  const pIdx = r1.findIndex(([a, b]) => a === playerTeamId || b === playerTeamId);
  if (pIdx > 0) {
    const [match] = r1.splice(pIdx, 1);
    r1.unshift(match);
  }
  return rounds;
}

export function createNewTournament(
  formatId: TournamentFormatId,
  playerTeamId: string,
  rng: () => number = Math.random,
  options?: CreateTournamentOptions
): TournamentState {
  const fmt = TOURNAMENT_FORMATS[formatId];
  const validPlayer = getTeam(playerTeamId).id;
  const chosenOvers =
    typeof options?.overs === 'number' && Number.isFinite(options.overs) && options.overs >= 1
      ? Math.max(1, Math.min(50, Math.round(options.overs)))
      : fmt.overs;
  const chosenWicketsLimit =
    chosenOvers === fmt.overs ? fmt.wicketsLimit : getTournamentWicketsLimit(chosenOvers);
  const chosenDifficulty = options?.difficulty ? normalizeDifficulty(options.difficulty) : undefined;
  const allTeamIds = TEAMS.map((t) => t.id);

  const fixtures: TournamentFixture[] = [];
  const groups: Record<string, string[]> = {};
  let participantTeamIds: string[] = [];
  let initialStage: TournamentStage = 'GROUP';

  if (formatId === 'odi_wc') {
    // 10 teams, single round-robin league (45 matches) + SF1 + SF2 + Final
    const others = allTeamIds.filter((id) => id !== validPlayer);
    // Shuffle opponents deterministically via rng for varied fixture order while always starting at Match 1
    const shuffledOthers = [...others].sort(() => rng() - 0.5);
    participantTeamIds = [validPlayer, ...shuffledOthers];
    groups.ALL = [...participantTeamIds];

    const rounds = prioritizePlayerInRoundOne(
      generateCircleRoundRobin(participantTeamIds),
      validPlayer
    );

    let matchNo = 1;
    for (const round of rounds) {
      for (const [a, b] of round) {
        fixtures.push({
          id: `grp-${matchNo}`,
          matchNumber: matchNo,
          stage: 'GROUP',
          groupId: 'ALL',
          label: `Match ${matchNo} · League Stage`,
          stadiumId: pickStadium(matchNo - 1),
          teamAId: a,
          teamBId: b,
          status: 'upcoming',
          winnerId: null,
          isTie: false,
          scoreA: null,
          scoreB: null,
        });
        matchNo++;
      }
    }

    fixtures.push(
      {
        id: 'sf1',
        matchNumber: matchNo++,
        stage: 'SF',
        groupId: 'KO',
        label: 'Semifinal 1 (1st vs 4th)',
        stadiumId: 'mumbai',
        teamAId: null,
        teamBId: null,
        status: 'locked',
        winnerId: null,
        isTie: false,
        scoreA: null,
        scoreB: null,
      },
      {
        id: 'sf2',
        matchNumber: matchNo++,
        stage: 'SF',
        groupId: 'KO',
        label: 'Semifinal 2 (2nd vs 3rd)',
        stadiumId: 'dubai',
        teamAId: null,
        teamBId: null,
        status: 'locked',
        winnerId: null,
        isTie: false,
        scoreA: null,
        scoreB: null,
      },
      {
        id: 'final',
        matchNumber: matchNo++,
        stage: 'FINAL',
        groupId: 'KO',
        label: 'Grand Final',
        stadiumId: fmt.finalStadiumId,
        teamAId: null,
        teamBId: null,
        status: 'locked',
        winnerId: null,
        isTie: false,
        scoreA: null,
        scoreB: null,
      }
    );
  } else if (formatId === 't20_wc') {
    // 10 teams -> Group A (5 teams) & Group B (5 teams), seeded evenly by rating, player placed in Group A
    const sortedOthers = TEAMS.filter((t) => t.id !== validPlayer).sort((a, b) => b.rating - a.rating);
    const groupA: string[] = [validPlayer];
    const groupB: string[] = [];

    sortedOthers.forEach((team, idx) => {
      if (groupA.length < 5 && (idx % 2 === 1 || groupB.length >= 5)) {
        groupA.push(team.id);
      } else {
        groupB.push(team.id);
      }
    });

    groups.A = groupA;
    groups.B = groupB;
    participantTeamIds = [...groupA, ...groupB];

    const roundsA = prioritizePlayerInRoundOne(generateCircleRoundRobin(groupA), validPlayer);
    const roundsB = generateCircleRoundRobin(groupB);
    const maxRounds = Math.max(roundsA.length, roundsB.length);

    let matchNo = 1;
    for (let r = 0; r < maxRounds; r++) {
      for (const [a, b] of roundsA[r] ?? []) {
        fixtures.push({
          id: `grp-a-${matchNo}`,
          matchNumber: matchNo,
          stage: 'GROUP',
          groupId: 'A',
          label: `Match ${matchNo} · Group A`,
          stadiumId: pickStadium(matchNo - 1),
          teamAId: a,
          teamBId: b,
          status: 'upcoming',
          winnerId: null,
          isTie: false,
          scoreA: null,
          scoreB: null,
        });
        matchNo++;
      }
      for (const [a, b] of roundsB[r] ?? []) {
        fixtures.push({
          id: `grp-b-${matchNo}`,
          matchNumber: matchNo,
          stage: 'GROUP',
          groupId: 'B',
          label: `Match ${matchNo} · Group B`,
          stadiumId: pickStadium(matchNo - 1),
          teamAId: a,
          teamBId: b,
          status: 'upcoming',
          winnerId: null,
          isTie: false,
          scoreA: null,
          scoreB: null,
        });
        matchNo++;
      }
    }

    fixtures.push(
      {
        id: 'sf1',
        matchNumber: matchNo++,
        stage: 'SF',
        groupId: 'KO',
        label: 'Semifinal 1 (A1 vs B2)',
        stadiumId: 'dubai',
        teamAId: null,
        teamBId: null,
        status: 'locked',
        winnerId: null,
        isTie: false,
        scoreA: null,
        scoreB: null,
      },
      {
        id: 'sf2',
        matchNumber: matchNo++,
        stage: 'SF',
        groupId: 'KO',
        label: 'Semifinal 2 (B1 vs A2)',
        stadiumId: 'london',
        teamAId: null,
        teamBId: null,
        status: 'locked',
        winnerId: null,
        isTie: false,
        scoreA: null,
        scoreB: null,
      },
      {
        id: 'final',
        matchNumber: matchNo++,
        stage: 'FINAL',
        groupId: 'KO',
        label: 'Grand Final',
        stadiumId: fmt.finalStadiumId,
        teamAId: null,
        teamBId: null,
        status: 'locked',
        winnerId: null,
        isTie: false,
        scoreA: null,
        scoreB: null,
      }
    );
  } else {
    // knockout_cup: 8 teams (QF1..QF4 -> SF1..SF2 -> FINAL), Match 1 is QF1 (player)
    initialStage = 'QF';
    const others = TEAMS.filter((t) => t.id !== validPlayer)
      .sort(() => rng() - 0.5)
      .slice(0, 7)
      .map((t) => t.id);
    participantTeamIds = [validPlayer, ...others];

    const qfPairs: Array<[string, string]> = [
      [participantTeamIds[0], participantTeamIds[1]],
      [participantTeamIds[2], participantTeamIds[3]],
      [participantTeamIds[4], participantTeamIds[5]],
      [participantTeamIds[6], participantTeamIds[7]],
    ];

    qfPairs.forEach(([a, b], idx) => {
      fixtures.push({
        id: `qf${idx + 1}`,
        matchNumber: idx + 1,
        stage: 'QF',
        groupId: 'KO',
        label: `Match ${idx + 1} · Quarterfinal ${idx + 1}`,
        stadiumId: pickStadium(idx),
        teamAId: a,
        teamBId: b,
        status: 'upcoming',
        winnerId: null,
        isTie: false,
        scoreA: null,
        scoreB: null,
      });
    });

    fixtures.push(
      {
        id: 'sf1',
        matchNumber: 5,
        stage: 'SF',
        groupId: 'KO',
        label: 'Match 5 · Semifinal 1',
        stadiumId: 'dubai',
        teamAId: null,
        teamBId: null,
        status: 'locked',
        winnerId: null,
        isTie: false,
        scoreA: null,
        scoreB: null,
      },
      {
        id: 'sf2',
        matchNumber: 6,
        stage: 'SF',
        groupId: 'KO',
        label: 'Match 6 · Semifinal 2',
        stadiumId: 'london',
        teamAId: null,
        teamBId: null,
        status: 'locked',
        winnerId: null,
        isTie: false,
        scoreA: null,
        scoreB: null,
      },
      {
        id: 'final',
        matchNumber: 7,
        stage: 'FINAL',
        groupId: 'KO',
        label: 'Match 7 · Grand Final',
        stadiumId: fmt.finalStadiumId,
        teamAId: null,
        teamBId: null,
        status: 'locked',
        winnerId: null,
        isTie: false,
        scoreA: null,
        scoreB: null,
      }
    );
  }

  const now = Date.now();
  const baseState: TournamentState = {
    id: `tr_${formatId}_${now}_${Math.floor(rng() * 10000)}`,
    version: TOURNAMENT_SCHEMA_VERSION,
    formatId,
    name: fmt.name,
    overs: chosenOvers,
    wicketsLimit: chosenWicketsLimit,
    ...(chosenDifficulty ? { difficulty: chosenDifficulty } : {}),
    playerTeamId: validPlayer,
    participantTeamIds,
    groups,
    fixtures,
    standings: [],
    playerLeaders: [],
    stage: initialStage,
    currentMatchNumber: 1,
    championId: null,
    runnerUpId: null,
    finalMatchSummary: null,
    createdAt: now,
    updatedAt: now,
  };

  baseState.standings = calculateStandings(baseState);
  return baseState;
}

/**
 * Computes official cricket standings + ICC Net Run Rate (NRR) from completed Group Stage matches.
 * - All-out innings (wickets >= maxWickets) count as having faced full `maxOvers * 6` balls.
 * - Win = 2 pts, Tie = 1 pt each, Loss = 0 pts.
 * - Sort order: Points DESC -> Wins DESC -> NRR DESC -> Team Rating DESC.
 */
export function calculateStandings(tournament: TournamentState): TournamentStandingRow[] {
  const fmt = TOURNAMENT_FORMATS[tournament.formatId];
  if (!fmt.hasGroups) return [];

  const maxBalls = tournament.overs * 6;
  const maxWkts = getEffectiveMaxWickets(tournament.wicketsLimit);
  const rowsMap = new Map<string, TournamentStandingRow>();

  for (const groupId of fmt.groupLabels) {
    const teamIds = tournament.groups[groupId] ?? [];
    for (const teamId of teamIds) {
      rowsMap.set(`${groupId}:${teamId}`, {
        teamId,
        groupId,
        played: 0,
        won: 0,
        lost: 0,
        tied: 0,
        points: 0,
        runsFor: 0,
        ballsFacedForNrr: 0,
        runsAgainst: 0,
        ballsBowledForNrr: 0,
        nrr: 0,
        qualified: false,
      });
    }
  }

  for (const f of tournament.fixtures) {
    if (f.stage !== 'GROUP' || f.status !== 'completed' || !f.scoreA || !f.scoreB) continue;
    if (f.groupId !== 'ALL' && f.groupId !== 'A' && f.groupId !== 'B') continue;

    const rowA = rowsMap.get(`${f.groupId}:${f.scoreA.teamId}`);
    const rowB = rowsMap.get(`${f.groupId}:${f.scoreB.teamId}`);
    if (!rowA || !rowB) continue;

    // ICC All-Out Rule: if team is bowled out, denominator is full allotted overs
    const aBallsNrr = f.scoreA.wickets >= maxWkts ? maxBalls : Math.max(1, f.scoreA.balls);
    const bBallsNrr = f.scoreB.wickets >= maxWkts ? maxBalls : Math.max(1, f.scoreB.balls);

    rowA.played += 1;
    rowB.played += 1;

    rowA.runsFor += f.scoreA.runs;
    rowA.ballsFacedForNrr += aBallsNrr;
    rowA.runsAgainst += f.scoreB.runs;
    rowA.ballsBowledForNrr += bBallsNrr;

    rowB.runsFor += f.scoreB.runs;
    rowB.ballsFacedForNrr += bBallsNrr;
    rowB.runsAgainst += f.scoreA.runs;
    rowB.ballsBowledForNrr += aBallsNrr;

    if (f.isTie || f.scoreA.runs === f.scoreB.runs) {
      rowA.tied += 1;
      rowB.tied += 1;
      rowA.points += 1;
      rowB.points += 1;
    } else if (f.winnerId === f.scoreA.teamId) {
      rowA.won += 1;
      rowA.points += 2;
      rowB.lost += 1;
    } else if (f.winnerId === f.scoreB.teamId) {
      rowB.won += 1;
      rowB.points += 2;
      rowA.lost += 1;
    }
  }

  const allRows: TournamentStandingRow[] = [];

  for (const groupId of fmt.groupLabels) {
    const groupRows = (tournament.groups[groupId] ?? [])
      .map((teamId) => rowsMap.get(`${groupId}:${teamId}`)!)
      .filter(Boolean);

    for (const row of groupRows) {
      const rateFor = row.ballsFacedForNrr > 0 ? row.runsFor / (row.ballsFacedForNrr / 6) : 0;
      const rateAgainst = row.ballsBowledForNrr > 0 ? row.runsAgainst / (row.ballsBowledForNrr / 6) : 0;
      row.nrr = Number((rateFor - rateAgainst).toFixed(3));
    }

    groupRows.sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.won !== a.won) return b.won - a.won;
      if (Math.abs(b.nrr - a.nrr) > 0.0001) return b.nrr - a.nrr;
      return getTeam(b.teamId).rating - getTeam(a.teamId).rating;
    });

    const groupComplete = tournament.fixtures
      .filter((f) => f.stage === 'GROUP' && f.groupId === groupId)
      .every((f) => f.status === 'completed');

    groupRows.forEach((row, idx) => {
      // Highlight current/final qualification cut-off slot when played > 0 or group complete
      row.qualified = idx < fmt.qualifyPerGroup && (groupComplete || row.played > 0);
      allRows.push(row);
    });
  }

  return allRows;
}

export function getStandingsForGroup(
  tournament: TournamentState,
  groupId: 'ALL' | 'A' | 'B'
): TournamentStandingRow[] {
  return tournament.standings.filter((r) => r.groupId === groupId);
}

function computePlayerLeaders(fixtures: TournamentFixture[]): TournamentPlayerAggregate[] {
  const map = new Map<string, TournamentPlayerAggregate>();

  const ensure = (name: string, teamId: string): TournamentPlayerAggregate => {
    const key = `${teamId}:${name}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        name,
        teamId,
        matches: 0,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        wickets: 0,
        runsConceded: 0,
        ballsBowled: 0,
        longestSixM: 0,
        bestBowlingWickets: 0,
        bestBowlingRuns: 0,
      };
      map.set(key, entry);
    }
    return entry;
  };

  for (const f of fixtures) {
    if (f.status !== 'completed' || !f.details) continue;
    const seenInMatch = new Set<string>();

    for (const b of f.details.batters) {
      const agg = ensure(b.name, b.teamId);
      const key = `${b.teamId}:${b.name}`;
      if (!seenInMatch.has(key)) {
        agg.matches += 1;
        seenInMatch.add(key);
      }
      agg.runs += b.runs;
      agg.ballsFaced += b.balls;
      agg.fours += b.fours;
      agg.sixes += b.sixes;
      if (f.details.longestSixM > agg.longestSixM && b.sixes > 0) {
        agg.longestSixM = f.details.longestSixM;
      }
    }

    for (const bw of f.details.bowlers) {
      const agg = ensure(bw.name, bw.teamId);
      const key = `${bw.teamId}:${bw.name}`;
      if (!seenInMatch.has(key)) {
        agg.matches += 1;
        seenInMatch.add(key);
      }
      agg.wickets += bw.wickets;
      agg.runsConceded += bw.runsConceded;
      agg.ballsBowled += bw.balls;
      if (
        bw.wickets > agg.bestBowlingWickets ||
        (bw.wickets === agg.bestBowlingWickets &&
          bw.wickets > 0 &&
          bw.runsConceded < agg.bestBowlingRuns)
      ) {
        agg.bestBowlingWickets = bw.wickets;
        agg.bestBowlingRuns = bw.runsConceded;
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    const scoreA = a.runs + a.wickets * 22;
    const scoreB = b.runs + b.wickets * 22;
    return scoreB - scoreA;
  });
}

function generateSimInningsPlayers(
  battingTeamId: string,
  bowlingTeamId: string,
  score: TournamentInningsScore,
  overs: number,
  rng: () => number
): {
  batters: TournamentPlayerMatchBatter[];
  bowlers: TournamentPlayerMatchBowler[];
  longestSixM: number;
} {
  const batShort = getTeam(battingTeamId).short;
  const bowlShort = getTeam(bowlingTeamId).short;
  const squad = getTeamSquad(batShort);
  const bowlerRotation = getSquadBowlerRotation(bowlShort);

  // Distribute ~88% of team runs across top 4-5 batters
  const batterCount = clamp(Math.min(5, score.wickets + 2), 2, 5);
  const extras = Math.min(score.runs, Math.max(0, Math.round(score.runs * 0.05)));
  let remainingRuns = Math.max(0, score.runs - extras);
  let remainingBalls = Math.max(batterCount, score.balls);
  const batters: TournamentPlayerMatchBatter[] = [];
  let maxSixDist = 0;

  for (let i = 0; i < batterCount; i++) {
    const p = squad[i] ?? getSquadBatter(batShort, i + 1);
    const isLast = i === batterCount - 1;
    const share = isLast ? 1 : randRange(rng, 0.2, 0.45);
    const runs = isLast ? remainingRuns : Math.min(remainingRuns, Math.round(remainingRuns * share));
    remainingRuns -= runs;
    const minBalls = Math.min(remainingBalls, Math.max(1, Math.round(runs * 0.65)));
    const balls = isLast
      ? Math.max(1, remainingBalls)
      : clamp(Math.round(runs * randRange(rng, 0.68, 1.15)), minBalls, Math.max(1, remainingBalls - (batterCount - 1 - i)));
    remainingBalls = Math.max(0, remainingBalls - balls);

    const sixes = Math.min(Math.floor(runs / 6), overs >= 20 ? Math.floor(runs / 18) : Math.floor(runs / 10));
    const fours = Math.min(Math.floor((runs - sixes * 6) / 4), Math.max(0, Math.round(runs / 9)));
    if (sixes > 0) {
      maxSixDist = Math.max(maxSixDist, randInt(rng, 78, 108));
    }
    batters.push({
      name: p.name,
      teamId: battingTeamId,
      runs,
      balls,
      fours,
      sixes,
      out: i < score.wickets,
    });
  }

  // Distribute wickets & runs conceded across up to 4 bowlers
  const activeBowlers = overs <= 2 ? bowlerRotation.slice(0, 2) : bowlerRotation;
  let remWickets = score.wickets;
  let remConceded = score.runs;
  let remBowledBalls = score.balls;
  const bowlers: TournamentPlayerMatchBowler[] = [];

  for (let i = 0; i < activeBowlers.length; i++) {
    const bw = activeBowlers[i];
    const isLast = i === activeBowlers.length - 1;
    const wkts = isLast
      ? remWickets
      : Math.min(remWickets, randInt(rng, 0, Math.max(1, Math.ceil(remWickets / 2))));
    remWickets -= wkts;

    const balls = isLast
      ? Math.max(0, remBowledBalls)
      : Math.min(remBowledBalls, Math.max(6, Math.round(score.balls / activeBowlers.length)));
    remBowledBalls -= balls;

    const conceded = isLast
      ? Math.max(0, remConceded)
      : Math.min(remConceded, Math.round(score.runs / activeBowlers.length + randRange(rng, -6, 6)));
    remConceded -= conceded;

    if (balls > 0 || wkts > 0) {
      bowlers.push({
        name: bw.name,
        teamId: bowlingTeamId,
        wickets: wkts,
        runsConceded: Math.max(0, conceded),
        balls,
      });
    }
  }

  return { batters, bowlers, longestSixM: maxSixDist };
}

/**
 * Simulates any AI vs AI fixture realistically using team ratings, stadium conditions,
 * and tournament overs/wickets rules. Resolves Super Over ties automatically in Knockouts.
 */
export function simulateTournamentMatch(
  fixture: TournamentFixture,
  overs: number,
  wicketsLimit: number,
  rng: () => number = Math.random
): RecordedMatchPayload {
  if (!fixture.teamAId || !fixture.teamBId) {
    throw new Error(`Cannot simulate fixture ${fixture.id} with unassigned teams.`);
  }

  const teamA = getTeam(fixture.teamAId);
  const teamB = getTeam(fixture.teamBId);
  const stadium = getStadium(fixture.stadiumId);
  const maxWkts = getEffectiveMaxWickets(wicketsLimit);
  const maxBalls = overs * 6;

  // Toss winner picks who bats first
  const aBatsFirst = rng() < 0.5;
  const firstId = aBatsFirst ? teamA.id : teamB.id;
  const secondId = aBatsFirst ? teamB.id : teamA.id;
  const firstTeam = getTeam(firstId);
  const secondTeam = getTeam(secondId);

  // Format-specific par run rate modulated by stadium & team rating
  const baseRpo =
    overs >= 50
      ? 5.65 // ~282 avg in 50 overs
      : overs >= 20
        ? 8.45 // ~169 avg in 20 overs
        : 10.2; // ~20 avg in 2 overs

  const pitchScoringFactor =
    (stadium.outfieldSpeed * 0.6 + stadium.bounceFactor * 0.4) /
    (0.85 + stadium.swingFactor * 0.1 + stadium.spinFactor * 0.08);

  const firstRatingMult = 0.88 + (firstTeam.rating - 80) * 0.012;
  const secondBowlerMult = 1.04 - (secondTeam.rating - 80) * 0.008;
  const firstProjectedRpo = baseRpo * pitchScoringFactor * firstRatingMult * secondBowlerMult * randRange(rng, 0.82, 1.18);

  let firstWickets = clamp(
    Math.round(
      (overs >= 50 ? randRange(rng, 4.5, 10.3) : overs >= 20 ? randRange(rng, 3.5, 9.6) : randRange(rng, 0.5, 4.2)) -
        (firstTeam.rating - secondTeam.rating) * 0.08
    ),
    0,
    maxWkts
  );

  let firstBalls = maxBalls;
  if (firstWickets >= maxWkts) {
    firstWickets = maxWkts;
    // All out slightly early 65% of the time in 20/50 over formats
    const minFrac = overs <= 2 ? 0.65 : 0.78;
    firstBalls = rng() < 0.7 ? randInt(rng, Math.floor(maxBalls * minFrac), maxBalls) : maxBalls;
  }

  const firstRuns = Math.max(
    overs <= 2 ? 8 : 65,
    Math.round(firstProjectedRpo * (firstBalls / 6))
  );

  // Second innings chase logic
  const target = firstRuns + 1;
  const ratingEdge = (secondTeam.rating - firstTeam.rating) * 0.028;
  const chaseWinProb = clamp(0.49 + ratingEdge + (overs >= 50 ? 0.0 : 0.02), 0.16, 0.84);
  const tieRoll = rng();
  const isNaturalTie = tieRoll < 0.022;
  const secondWins = !isNaturalTie && rng() < chaseWinProb;

  let secondRuns: number;
  let secondWickets: number;
  let secondBalls: number;

  if (isNaturalTie) {
    secondRuns = firstRuns;
    secondWickets = clamp(randInt(rng, Math.max(1, Math.floor(maxWkts * 0.5)), maxWkts), 1, maxWkts);
    secondBalls = maxBalls;
  } else if (secondWins) {
    const extraMargin = overs <= 2 ? randInt(rng, 0, 4) : randInt(rng, 0, 5);
    secondRuns = target + extraMargin;
    secondWickets = clamp(
      Math.round(randRange(rng, 1, Math.max(1, maxWkts - 2))),
      0,
      maxWkts - 1
    );
    const minChaseBalls = Math.max(overs <= 2 ? 5 : Math.floor(maxBalls * 0.74), Math.floor(maxBalls * 0.72));
    secondBalls = randInt(rng, minChaseBalls, maxBalls);
  } else {
    const maxDeficit = overs <= 2 ? 12 : overs >= 50 ? 78 : 42;
    const deficit = randInt(rng, 2, Math.min(maxDeficit, Math.max(4, firstRuns - 4)));
    secondRuns = Math.max(0, firstRuns - deficit);
    const bowledOut = deficit > maxDeficit * 0.45 && rng() < 0.55;
    if (bowledOut) {
      secondWickets = maxWkts;
      secondBalls = randInt(rng, Math.floor(maxBalls * 0.72), maxBalls);
    } else {
      secondWickets = clamp(randInt(rng, Math.max(2, Math.floor(maxWkts * 0.45)), maxWkts - 1), 1, maxWkts - 1);
      secondBalls = maxBalls;
    }
  }

  const scoreFirst: TournamentInningsScore = {
    teamId: firstId,
    runs: firstRuns,
    wickets: firstWickets,
    balls: firstBalls,
  };
  const scoreSecond: TournamentInningsScore = {
    teamId: secondId,
    runs: secondRuns,
    wickets: secondWickets,
    balls: secondBalls,
  };

  const scoreA = aBatsFirst ? scoreFirst : scoreSecond;
  const scoreB = aBatsFirst ? scoreSecond : scoreFirst;

  const isKnockout = fixture.stage !== 'GROUP';
  let winnerId: string | null = null;
  let isTie = false;
  let summaryText = '';

  if (secondRuns > firstRuns) {
    winnerId = secondId;
    const wktsLeft = maxWkts - secondWickets;
    summaryText = `${secondTeam.short} won by ${wktsLeft} wkt${wktsLeft === 1 ? '' : 's'}`;
  } else if (firstRuns > secondRuns) {
    winnerId = firstId;
    const margin = firstRuns - secondRuns;
    summaryText = `${firstTeam.short} won by ${margin} run${margin === 1 ? '' : 's'}`;
  } else if (isKnockout) {
    // Super Over tie-breaker in Knockouts
    const aWinsSuperOver =
      teamA.rating !== teamB.rating ? rng() < 0.5 + (teamA.rating - teamB.rating) * 0.02 : rng() < 0.5;
    winnerId = aWinsSuperOver ? teamA.id : teamB.id;
    isTie = false;
    summaryText = `${getTeam(winnerId).short} won (Super Over)`;
  } else {
    isTie = true;
    summaryText = 'Match Tied';
  }

  const sim1 = generateSimInningsPlayers(firstId, secondId, scoreFirst, overs, rng);
  const sim2 = generateSimInningsPlayers(secondId, firstId, scoreSecond, overs, rng);

  const allBatters = [...sim1.batters, ...sim2.batters];
  const allBowlers = [...sim1.bowlers, ...sim2.bowlers];
  const topBat = [...allBatters].sort((x, y) => y.runs - x.runs)[0];
  const topBowl = [...allBowlers].sort((x, y) => y.wickets - x.wickets || x.runsConceded - y.runsConceded)[0];
  const motm =
    topBowl && topBowl.wickets >= 3 && (!topBat || topBowl.wickets * 24 > topBat.runs)
      ? topBowl.name
      : topBat?.name;

  return {
    scoreA,
    scoreB,
    winnerId,
    isTie,
    summaryText,
    simulatedByAI: true,
    details: {
      firstBattingTeamId: firstId,
      secondBattingTeamId: secondId,
      scoreA,
      scoreB,
      batters: allBatters,
      bowlers: allBowlers,
      longestSixM: Math.max(sim1.longestSixM, sim2.longestSixM),
      manOfTheMatch: motm,
    },
  };
}

function extractUserMatchDetails(
  fixture: TournamentFixture,
  summary: MatchResultSummary,
  scoreA: TournamentInningsScore,
  scoreB: TournamentInningsScore
): TournamentMatchDetails {
  const playerTeamId = summary.config.playerTeamId;
  const oppTeamId = summary.config.opponentTeamId;
  const playerShort = getTeam(playerTeamId).short;
  const oppShort = getTeam(oppTeamId).short;

  // Reconstruct user's batters sequentially from batting ballLog
  const battersMap = new Map<string, TournamentPlayerMatchBatter>();
  const batLogs = summary.ballLog.filter((b: BallRecord) => b.role === 'batting');

  let strikerIdx = 1;
  let nonStrikerIdx = 2;
  let nextIdx = 3;

  const touchBatter = (idx: number): TournamentPlayerMatchBatter => {
    const p = getSquadBatter(playerShort, idx);
    let b = battersMap.get(p.name);
    if (!b) {
      b = { name: p.name, teamId: playerTeamId, runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
      battersMap.set(p.name, b);
    }
    return b;
  };

  if (batLogs.length > 0) {
    touchBatter(1);
    touchBatter(2);
  }

  for (const ball of batLogs) {
    const cur = touchBatter(strikerIdx);
    const batRuns = ball.isWide ? 0 : ball.isNoBall ? Math.max(0, ball.runs - 1) : ball.runs;
    cur.runs += batRuns;
    if (!ball.isWide) cur.balls += 1;
    if (ball.isFour) cur.fours += 1;
    if (ball.isSix) cur.sixes += 1;
    if (ball.dismissal) {
      cur.out = true;
      if (nextIdx <= 11) {
        strikerIdx = nextIdx++;
        touchBatter(strikerIdx);
      }
    } else if (batRuns % 2 === 1) {
      const tmp = strikerIdx;
      strikerIdx = nonStrikerIdx;
      nonStrikerIdx = tmp;
    }
    if (!ball.isWide && !ball.isNoBall && ball.ballInOver === 6) {
      const tmp = strikerIdx;
      strikerIdx = nonStrikerIdx;
      nonStrikerIdx = tmp;
    }
  }

  // Reconstruct bowlers from ballLog
  const bowlersMap = new Map<string, TournamentPlayerMatchBowler>();
  for (const ball of summary.ballLog) {
    if (!ball.bowlerName) continue;
    const bwTeamId = ball.role === 'batting' ? oppTeamId : playerTeamId;
    const key = `${bwTeamId}:${ball.bowlerName}`;
    let bw = bowlersMap.get(key);
    if (!bw) {
      bw = { name: ball.bowlerName, teamId: bwTeamId, wickets: 0, runsConceded: 0, balls: 0 };
      bowlersMap.set(key, bw);
    }
    bw.runsConceded += ball.runs;
    if (!ball.isWide && !ball.isNoBall) bw.balls += 1;
    if (ball.dismissal) bw.wickets += 1;
  }

  // Supplement opponent batting summary so scorecard always displays both teams cleanly
  const oppScore = playerTeamId === scoreA.teamId ? scoreB : scoreA;
  const oppSquadBat = generateSimInningsPlayers(
    oppTeamId,
    playerTeamId,
    oppScore,
    summary.config.overs,
    () => 0.45
  );

  const playerBatters = Array.from(battersMap.values());
  const allBatters = [...playerBatters, ...oppSquadBat.batters];
  const recordedBowlers = Array.from(bowlersMap.values());
  const playerBowlers = recordedBowlers.filter((b) => b.teamId === playerTeamId);
  const allBowlers =
    playerBowlers.length > 0 ? recordedBowlers : [...recordedBowlers, ...oppSquadBat.bowlers];

  const firstBattingTeamId = summary.config.role === 'batting' ? playerTeamId : oppTeamId;
  const secondBattingTeamId = firstBattingTeamId === playerTeamId ? oppTeamId : playerTeamId;

  const topBat = [...allBatters].sort((x, y) => y.runs - x.runs)[0];
  const topBowl = [...allBowlers].sort((x, y) => y.wickets - x.wickets || x.runsConceded - y.runsConceded)[0];
  const motm =
    topBowl && topBowl.wickets >= 3 && (!topBat || topBowl.wickets * 24 > topBat.runs)
      ? topBowl.name
      : topBat?.name ?? getSquadBatter(playerShort, 1).name;

  // Avoid unused import warning for oppShort if needed cleanly
  void oppShort;
  void fixture;

  return {
    firstBattingTeamId,
    secondBattingTeamId,
    scoreA,
    scoreB,
    batters: allBatters,
    bowlers: allBowlers,
    longestSixM: Math.max(summary.longestSixM, oppSquadBat.longestSixM),
    manOfTheMatch: motm,
  };
}

export function convertMatchResultToPayload(
  fixture: TournamentFixture,
  summary: MatchResultSummary
): RecordedMatchPayload {
  const playerTeamId = summary.config.playerTeamId;
  const oppTeamId = summary.config.opponentTeamId;
  const teamAId = fixture.teamAId ?? playerTeamId;

  const playerInnings: TournamentInningsScore = {
    teamId: playerTeamId,
    runs: summary.playerRuns,
    wickets: summary.playerWickets,
    balls: summary.playerBalls,
  };
  const oppInnings: TournamentInningsScore = {
    teamId: oppTeamId,
    runs: summary.opponentRuns,
    wickets: summary.opponentWickets,
    balls: summary.opponentBalls,
  };

  const scoreA = teamAId === playerTeamId ? playerInnings : oppInnings;
  const scoreB = teamAId === playerTeamId ? oppInnings : playerInnings;

  const isKnockout = fixture.stage !== 'GROUP';
  let winnerId: string | null = null;
  let isTie = summary.isTie;
  let summaryText = `${getTeam(playerTeamId).short} ${summary.playerRuns}/${summary.playerWickets} vs ${getTeam(oppTeamId).short} ${summary.opponentRuns}/${summary.opponentWickets}`;

  if (summary.didWin === true) {
    winnerId = playerTeamId;
    isTie = false;
  } else if (summary.didWin === false && !summary.isTie) {
    winnerId = oppTeamId;
    isTie = false;
  } else if (summary.isTie) {
    if (isKnockout) {
      // Tie-breaker in Knockouts (Super Over advantage by boundary count, then player team edge)
      winnerId = summary.sixes * 2 + summary.fours >= 3 ? playerTeamId : oppTeamId;
      isTie = false;
      summaryText = `${getTeam(winnerId).short} won (Super Over)`;
    } else {
      winnerId = null;
      isTie = true;
      summaryText = 'Match Tied';
    }
  }

  return {
    scoreA,
    scoreB,
    winnerId,
    isTie,
    summaryText,
    simulatedByAI: false,
    details: extractUserMatchDetails(fixture, summary, scoreA, scoreB),
    finalMatchSummary: fixture.stage === 'FINAL' ? summary : undefined,
  };
}

/**
 * Records a completed fixture result and advances tournament progression strictly by stage.
 * Idempotent: calling twice on an already-completed fixture returns the exact same state.
 */
export function recordMatchResult(
  tournament: TournamentState,
  fixtureId: string,
  payload: RecordedMatchPayload
): TournamentState {
  const targetIdx = tournament.fixtures.findIndex((f) => f.id === fixtureId);
  if (targetIdx === -1) return tournament;
  const existing = tournament.fixtures[targetIdx];
  if (existing.status === 'completed') {
    return tournament;
  }

  const nextFixtures = tournament.fixtures.map((f) => ({ ...f }));
  const cur = nextFixtures[targetIdx];

  cur.status = 'completed';
  cur.scoreA = payload.scoreA;
  cur.scoreB = payload.scoreB;
  cur.winnerId = payload.winnerId;
  cur.isTie = payload.isTie;
  cur.summaryText = payload.summaryText;
  cur.simulatedByAI = payload.simulatedByAI;
  cur.details = payload.details;

  const working: TournamentState = {
    ...tournament,
    fixtures: nextFixtures,
    updatedAt: Date.now(),
  };

  // Always recompute standings from all completed GROUP matches (guarantees zero drift)
  working.standings = calculateStandings(working);
  working.playerLeaders = computePlayerLeaders(working.fixtures);

  let nextStage: TournamentStage = working.stage;
  let championId = working.championId;
  let runnerUpId = working.runnerUpId;
  let finalMatchSummary = payload.finalMatchSummary ?? working.finalMatchSummary;

  if (working.formatId === 'odi_wc' || working.formatId === 't20_wc') {
    const groupFixtures = working.fixtures.filter((f) => f.stage === 'GROUP');
    const groupDone = groupFixtures.every((f) => f.status === 'completed');
    const sf1 = working.fixtures.find((f) => f.id === 'sf1');
    const sf2 = working.fixtures.find((f) => f.id === 'sf2');
    const fin = working.fixtures.find((f) => f.id === 'final');

    if (groupDone && sf1 && sf2 && sf1.status === 'locked' && sf2.status === 'locked') {
      if (working.formatId === 'odi_wc') {
        const table = getStandingsForGroup(working, 'ALL');
        sf1.teamAId = table[0]?.teamId ?? null;
        sf1.teamBId = table[3]?.teamId ?? null;
        sf2.teamAId = table[1]?.teamId ?? null;
        sf2.teamBId = table[2]?.teamId ?? null;
      } else {
        const tableA = getStandingsForGroup(working, 'A');
        const tableB = getStandingsForGroup(working, 'B');
        sf1.teamAId = tableA[0]?.teamId ?? null;
        sf1.teamBId = tableB[1]?.teamId ?? null;
        sf2.teamAId = tableB[0]?.teamId ?? null;
        sf2.teamBId = tableA[1]?.teamId ?? null;
      }
      sf1.status = 'upcoming';
      sf2.status = 'upcoming';
      nextStage = 'SF';
    }

    if (
      sf1?.status === 'completed' &&
      sf2?.status === 'completed' &&
      fin &&
      fin.status === 'locked'
    ) {
      fin.teamAId = sf1.winnerId;
      fin.teamBId = sf2.winnerId;
      fin.status = 'upcoming';
      nextStage = 'FINAL';
    }

    if (fin?.status === 'completed') {
      championId = fin.winnerId;
      runnerUpId = fin.winnerId === fin.teamAId ? fin.teamBId : fin.teamAId;
      nextStage = 'COMPLETED';
      if (!finalMatchSummary && payload.finalMatchSummary) {
        finalMatchSummary = payload.finalMatchSummary;
      }
    }
  } else {
    // knockout_cup progression: QF -> SF -> FINAL -> COMPLETED
    const qfs = working.fixtures.filter((f) => f.stage === 'QF');
    const sf1 = working.fixtures.find((f) => f.id === 'sf1');
    const sf2 = working.fixtures.find((f) => f.id === 'sf2');
    const fin = working.fixtures.find((f) => f.id === 'final');

    if (
      qfs.every((q) => q.status === 'completed') &&
      sf1 &&
      sf2 &&
      sf1.status === 'locked' &&
      sf2.status === 'locked'
    ) {
      sf1.teamAId = qfs[0].winnerId;
      sf1.teamBId = qfs[1].winnerId;
      sf2.teamAId = qfs[2].winnerId;
      sf2.teamBId = qfs[3].winnerId;
      sf1.status = 'upcoming';
      sf2.status = 'upcoming';
      nextStage = 'SF';
    }

    if (
      sf1?.status === 'completed' &&
      sf2?.status === 'completed' &&
      fin &&
      fin.status === 'locked'
    ) {
      fin.teamAId = sf1.winnerId;
      fin.teamBId = sf2.winnerId;
      fin.status = 'upcoming';
      nextStage = 'FINAL';
    }

    if (fin?.status === 'completed') {
      championId = fin.winnerId;
      runnerUpId = fin.winnerId === fin.teamAId ? fin.teamBId : fin.teamAId;
      nextStage = 'COMPLETED';
    }
  }

  const nextUpcoming = working.fixtures.find((f) => f.status === 'upcoming');
  working.stage = nextStage;
  working.championId = championId;
  working.runnerUpId = runnerUpId;
  working.finalMatchSummary = finalMatchSummary ?? null;
  working.currentMatchNumber = nextUpcoming ? nextUpcoming.matchNumber : working.fixtures.length;

  return working;
}

export function isUserMatch(fixture: TournamentFixture, playerTeamId: string): boolean {
  return fixture.teamAId === playerTeamId || fixture.teamBId === playerTeamId;
}

export function getNextScheduledFixture(tournament: TournamentState): TournamentFixture | null {
  return tournament.fixtures.find((f) => f.status === 'upcoming') ?? null;
}

export function getUserNextFixture(tournament: TournamentState): TournamentFixture | null {
  return (
    tournament.fixtures.find(
      (f) => f.status === 'upcoming' && isUserMatch(f, tournament.playerTeamId)
    ) ?? null
  );
}

/**
 * Simulates a single specific upcoming AI fixture. Refuses to AI-simulate a user-team match
 * unless `allowUserMatch` is explicitly passed (e.g. never in normal UI flow).
 */
export function simulateFixtureById(
  tournament: TournamentState,
  fixtureId: string,
  rng: () => number = Math.random,
  allowUserMatch = false
): TournamentState {
  const f = tournament.fixtures.find((item) => item.id === fixtureId);
  if (!f || f.status !== 'upcoming' || !f.teamAId || !f.teamBId) return tournament;
  if (!allowUserMatch && isUserMatch(f, tournament.playerTeamId)) return tournament;
  const payload = simulateTournamentMatch(f, tournament.overs, tournament.wicketsLimit, rng);
  return recordMatchResult(tournament, f.id, payload);
}

/**
 * Chronologically simulates AI fixtures in matchNumber order until the next scheduled
 * user-team match (or end of current stage / tournament if eliminated).
 */
export function simulateUntilUserMatch(
  tournament: TournamentState,
  rng: () => number = Math.random
): TournamentState {
  let current = tournament;
  let guard = 0;
  while (guard < 64) {
    guard++;
    const next = getNextScheduledFixture(current);
    if (!next || isUserMatch(next, current.playerTeamId)) break;
    current = simulateFixtureById(current, next.id, rng, false);
  }
  return current;
}

export function formatScoreLine(score: TournamentInningsScore | null): string {
  if (!score) return '—';
  return `${score.runs}/${score.wickets} (${formatOvers(score.balls)})`;
}

export function formatNrr(nrr: number): string {
  const sign = nrr > 0 ? '+' : '';
  return `${sign}${nrr.toFixed(3)}`;
}

export function saveTournament(state: TournamentState): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(TOURNAMENT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function loadSavedTournament(): TournamentState | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(TOURNAMENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<TournamentState>;
    if (
      !parsed ||
      parsed.version !== TOURNAMENT_SCHEMA_VERSION ||
      !parsed.formatId ||
      !TOURNAMENT_FORMATS[parsed.formatId] ||
      !Array.isArray(parsed.fixtures) ||
      parsed.fixtures.length === 0
    ) {
      return null;
    }
    return parsed as TournamentState;
  } catch {
    return null;
  }
}

export function clearSavedTournament(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(TOURNAMENT_STORAGE_KEY);
  } catch {
    // ignore
  }
}
