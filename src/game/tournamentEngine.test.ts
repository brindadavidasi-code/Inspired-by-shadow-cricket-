import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateStandings,
  convertMatchResultToPayload,
  createNewTournament,
  getStandingsForGroup,
  loadSavedTournament,
  recordMatchResult,
  saveTournament,
  simulateFixtureById,
  simulateTournamentMatch,
  simulateUntilUserMatch,
} from './tournamentEngine';
import type { MatchResultSummary } from './types';

function makeRng(seed = 42): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test('ODI World Cup initializes at Match 1 with 50 overs locked and 48 fixtures', () => {
  const tr = createNewTournament('odi_wc', 'ind', makeRng(1));
  assert.equal(tr.overs, 50);
  assert.equal(tr.wicketsLimit, 10);
  assert.equal(tr.stage, 'GROUP');
  assert.equal(tr.currentMatchNumber, 1);
  assert.equal(tr.championId, null);
  assert.equal(tr.participantTeamIds.length, 10);
  assert.equal(tr.fixtures.filter((f) => f.stage === 'GROUP').length, 45);
  assert.equal(tr.fixtures.filter((f) => f.stage === 'SF').length, 2);
  assert.equal(tr.fixtures.filter((f) => f.stage === 'FINAL').length, 1);
  assert.equal(tr.fixtures.length, 48);

  const m1 = tr.fixtures[0];
  assert.equal(m1.matchNumber, 1);
  assert.equal(m1.status, 'upcoming');
  assert.ok(m1.teamAId === 'ind' || m1.teamBId === 'ind', 'Match 1 must involve user team');

  const sf1 = tr.fixtures.find((f) => f.id === 'sf1')!;
  const fin = tr.fixtures.find((f) => f.id === 'final')!;
  assert.equal(sf1.status, 'locked');
  assert.equal(sf1.teamAId, null);
  assert.equal(fin.status, 'locked');
});

test('T20 World Cup initializes at Match 1 with 20 overs locked and 2 groups of 5', () => {
  const tr = createNewTournament('t20_wc', 'pak', makeRng(2));
  assert.equal(tr.overs, 20);
  assert.equal(tr.wicketsLimit, 10);
  assert.equal(tr.stage, 'GROUP');
  assert.equal(tr.currentMatchNumber, 1);
  assert.equal(tr.groups.A.length, 5);
  assert.equal(tr.groups.B.length, 5);
  assert.ok(tr.groups.A.includes('pak'));
  assert.equal(tr.fixtures.filter((f) => f.stage === 'GROUP').length, 20);
  assert.equal(tr.fixtures.length, 23);

  const m1 = tr.fixtures[0];
  assert.equal(m1.matchNumber, 1);
  assert.ok(m1.teamAId === 'pak' || m1.teamBId === 'pak');
});

test('Official ICC NRR includes full allotted overs for all-out innings', () => {
  const tr = createNewTournament('t20_wc', 'ind', makeRng(3));
  const f = tr.fixtures[0];
  const oppId = f.teamAId === 'ind' ? f.teamBId! : f.teamAId!;

  // IND bowled out for 180 in 17.0 overs (102 balls); opponent chased 181/3 in 18.0 overs (108 balls)
  const payload = {
    scoreA: {
      teamId: f.teamAId!,
      runs: f.teamAId === 'ind' ? 180 : 181,
      wickets: f.teamAId === 'ind' ? 10 : 3,
      balls: f.teamAId === 'ind' ? 102 : 108,
    },
    scoreB: {
      teamId: f.teamBId!,
      runs: f.teamBId === 'ind' ? 180 : 181,
      wickets: f.teamBId === 'ind' ? 10 : 3,
      balls: f.teamBId === 'ind' ? 102 : 108,
    },
    winnerId: oppId,
    isTie: false,
    summaryText: `${oppId} won by 7 wkts`,
    simulatedByAI: false,
    details: {
      firstBattingTeamId: 'ind',
      secondBattingTeamId: oppId,
      scoreA: { teamId: 'ind', runs: 180, wickets: 10, balls: 102 },
      scoreB: { teamId: oppId, runs: 181, wickets: 3, balls: 108 },
      batters: [],
      bowlers: [],
      longestSixM: 88,
    },
  };

  const next = recordMatchResult(tr, f.id, payload);
  const standings = calculateStandings(next);
  const indRow = standings.find((r) => r.teamId === 'ind')!;
  const oppRow = standings.find((r) => r.teamId === oppId)!;

  assert.equal(indRow.played, 1);
  assert.equal(indRow.lost, 1);
  assert.equal(indRow.points, 0);
  // (180 / 20) - (181 / 18) = 9.000 - 10.05556 = -1.056
  assert.equal(indRow.nrr, -1.056);

  assert.equal(oppRow.played, 1);
  assert.equal(oppRow.won, 1);
  assert.equal(oppRow.points, 2);
  assert.equal(oppRow.nrr, 1.056);
});

test('Recording the same match twice is strictly idempotent', () => {
  const rng = makeRng(4);
  let tr = createNewTournament('t20_wc', 'aus', rng);
  // Find an AI match and simulate it
  const aiMatch = tr.fixtures.find(
    (f) => f.status === 'upcoming' && f.teamAId !== 'aus' && f.teamBId !== 'aus'
  )!;
  const simPayload = simulateTournamentMatch(aiMatch, tr.overs, tr.wicketsLimit, rng);

  const once = recordMatchResult(tr, aiMatch.id, simPayload);
  const twice = recordMatchResult(once, aiMatch.id, simPayload);

  assert.deepEqual(twice, once);
});

test('Full T20 WC progression checks A1vB2 & B1vA2 pairings and locks Champion until Final', () => {
  const rng = makeRng(101);
  let tr = createNewTournament('t20_wc', 'ind', rng);

  // Play all 20 group matches (first match uses MatchResultSummary path)
  const m1 = tr.fixtures[0];
  const opp1 = m1.teamAId === 'ind' ? m1.teamBId! : m1.teamAId!;
  const summary: MatchResultSummary = {
    config: {
      mode: 'tournament',
      stadiumId: m1.stadiumId,
      playerTeamId: 'ind',
      opponentTeamId: opp1,
      overs: 20,
      role: 'batting',
      twoInnings: true,
      wicketsLimit: 10,
      fieldPreset: 'balanced',
    },
    playerRuns: 174,
    playerWickets: 5,
    playerBalls: 120,
    opponentRuns: 160,
    opponentWickets: 8,
    opponentBalls: 120,
    didWin: true,
    isTie: false,
    title: 'India Win',
    subtitle: 'Won by 14 runs.',
    ballLog: [
      {
        over: 0,
        ballInOver: 1,
        runs: 6,
        isWide: false,
        isFour: false,
        isSix: true,
        dismissal: null,
        shotLabel: 'Pull Shot',
        timing: 'PERFECT',
        deliveryLabel: 'Fast',
        speedKph: 142,
        distanceM: 94,
        radarAngle: -60,
        radarDistFrac: 1.05,
        commentary: 'Massive six!',
        role: 'batting',
        bowlerName: 'A. Bowler',
      },
      {
        over: 0,
        ballInOver: 2,
        runs: 0,
        isWide: false,
        isFour: false,
        isSix: false,
        dismissal: 'BOWLED',
        shotLabel: 'Cover Drive',
        timing: 'MISSED',
        deliveryLabel: 'Yorker',
        speedKph: 144,
        distanceM: 0,
        radarAngle: 0,
        radarDistFrac: 0.1,
        commentary: 'Clean bowled!',
        role: 'bowling',
        bowlerName: 'T. Rawat',
      },
    ],
    bestTimingCount: 12,
    longestSixM: 94,
    fours: 16,
    sixes: 7,
    wicketsTaken: 8,
  };

  tr = recordMatchResult(tr, m1.id, convertMatchResultToPayload(m1, summary));
  assert.equal(tr.fixtures[0].status, 'completed');
  assert.equal(tr.stage, 'GROUP');
  assert.equal(tr.championId, null);

  for (const f of tr.fixtures.filter((x) => x.stage === 'GROUP' && x.status !== 'completed')) {
    tr = simulateFixtureById(tr, f.id, rng, true);
  }

  assert.equal(tr.stage, 'SF');
  assert.equal(tr.championId, null);

  const tableA = getStandingsForGroup(tr, 'A');
  const tableB = getStandingsForGroup(tr, 'B');
  const sf1 = tr.fixtures.find((f) => f.id === 'sf1')!;
  const sf2 = tr.fixtures.find((f) => f.id === 'sf2')!;
  const fin = tr.fixtures.find((f) => f.id === 'final')!;

  assert.equal(sf1.status, 'upcoming');
  assert.equal(sf1.teamAId, tableA[0].teamId);
  assert.equal(sf1.teamBId, tableB[1].teamId);
  assert.equal(sf2.status, 'upcoming');
  assert.equal(sf2.teamAId, tableB[0].teamId);
  assert.equal(sf2.teamBId, tableA[1].teamId);
  assert.equal(fin.status, 'locked');

  // Complete SF1 -> Final must STILL stay locked until SF2 completes
  tr = simulateFixtureById(tr, sf1.id, rng, true);
  assert.equal(tr.fixtures.find((f) => f.id === 'final')!.status, 'locked');
  assert.equal(tr.championId, null);

  // Complete SF2 -> Final unlocks
  tr = simulateFixtureById(tr, sf2.id, rng, true);
  const unlockedFinal = tr.fixtures.find((f) => f.id === 'final')!;
  assert.equal(tr.stage, 'FINAL');
  assert.equal(unlockedFinal.status, 'upcoming');
  assert.equal(unlockedFinal.teamAId, tr.fixtures.find((f) => f.id === 'sf1')!.winnerId);
  assert.equal(unlockedFinal.teamBId, tr.fixtures.find((f) => f.id === 'sf2')!.winnerId);
  assert.equal(tr.championId, null);

  // Complete Final -> Champion crowned
  tr = simulateFixtureById(tr, unlockedFinal.id, rng, true);
  assert.equal(tr.stage, 'COMPLETED');
  assert.ok(tr.championId !== null);
  assert.equal(tr.championId, tr.fixtures.find((f) => f.id === 'final')!.winnerId);
  assert.ok(tr.playerLeaders.length > 0);
});

test('Full ODI World Cup progression checks 1v4 and 2v3 pairings across 48 matches', () => {
  const rng = makeRng(2025);
  let tr = createNewTournament('odi_wc', 'eng', rng);

  for (const f of tr.fixtures.filter((x) => x.stage === 'GROUP')) {
    tr = simulateFixtureById(tr, f.id, rng, true);
  }

  assert.equal(tr.stage, 'SF');
  const table = getStandingsForGroup(tr, 'ALL');
  assert.equal(table.length, 10);
  table.forEach((row) => assert.equal(row.played, 9));

  const sf1 = tr.fixtures.find((f) => f.id === 'sf1')!;
  const sf2 = tr.fixtures.find((f) => f.id === 'sf2')!;
  assert.equal(sf1.teamAId, table[0].teamId);
  assert.equal(sf1.teamBId, table[3].teamId);
  assert.equal(sf2.teamAId, table[1].teamId);
  assert.equal(sf2.teamBId, table[2].teamId);

  tr = simulateFixtureById(tr, sf1.id, rng, true);
  tr = simulateFixtureById(tr, sf2.id, rng, true);
  tr = simulateFixtureById(tr, 'final', rng, true);
  assert.equal(tr.stage, 'COMPLETED');
  assert.ok(tr.championId !== null);
});

test('simulateUntilUserMatch never skips user fixtures and Save/Resume preserves state', () => {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  };

  const rng = makeRng(77);
  let tr = createNewTournament('t20_wc', 'aus', rng);
  // Complete Match 1 (user match), then simulateUntilUserMatch should stop on user's second match
  tr = simulateFixtureById(tr, tr.fixtures[0].id, rng, true);
  tr = simulateUntilUserMatch(tr, rng);

  const next = tr.fixtures.find((f) => f.status === 'upcoming')!;
  assert.ok(next.teamAId === 'aus' || next.teamBId === 'aus');

  saveTournament(tr);
  const restored = loadSavedTournament();
  assert.ok(restored !== null);
  assert.deepEqual(restored, tr);
});

test('All tournament formats accept custom overs and difficulty options and preserve legacy saves', () => {
  const rng = makeRng(303);

  const odi = createNewTournament('odi_wc', 'ind', rng, { overs: 10, difficulty: 'hard' });
  assert.equal(odi.overs, 10);
  assert.equal(odi.wicketsLimit, 10);
  assert.equal(odi.difficulty, 'hard');
  assert.equal(odi.fixtures.length, 48);

  const t20 = createNewTournament('t20_wc', 'pak', rng, { overs: 5, difficulty: 'expert' });
  assert.equal(t20.overs, 5);
  assert.equal(t20.wicketsLimit, 6);
  assert.equal(t20.difficulty, 'expert');
  assert.equal(t20.fixtures.length, 23);

  const ko = createNewTournament('knockout_cup', 'aus', rng, { overs: 20, difficulty: 'easy' });
  assert.equal(ko.overs, 20);
  assert.equal(ko.wicketsLimit, 10);
  assert.equal(ko.difficulty, 'easy');
  assert.equal(ko.fixtures.length, 7);

  // Legacy tournament without difficulty loads cleanly
  const legacy = createNewTournament('odi_wc', 'eng', rng);
  assert.equal(legacy.difficulty, undefined);
  assert.equal(legacy.overs, 50);
  assert.equal(legacy.wicketsLimit, 10);
});
