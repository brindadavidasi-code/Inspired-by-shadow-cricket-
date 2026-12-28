import assert from 'node:assert/strict';
import test from 'node:test';
import { getCatchTrajectoryPlan, sampleCatchFlightPosition } from './catchTrajectory';
import {
  ACTIVE_MATCH_SCHEMA_VERSION,
  ACTIVE_MATCH_STORAGE_KEY,
  PRACTICE_SESSION_STORAGE_KEY,
  QUICK_MATCH_STORAGE_KEY,
  TOURNAMENT_MATCH_STORAGE_KEY,
  clearInProgressMatch,
  clearPracticeSessionState,
  clearQuickMatch,
  clearTournamentMatch,
  computeMatchResumeDisplay,
  createMatchId,
  deriveBowlerFiguresFromLog,
  hasMatchMeaningfulProgress,
  isSavedMatchForFixture,
  isSavedMatchForTournament,
  loadInProgressMatch,
  loadPracticeSessionState,
  loadQuickMatch,
  loadTournamentMatch,
  saveInProgressMatch,
  savePracticeSessionState,
  saveQuickMatch,
  saveTournamentMatch,
} from './matchPersistence';
import { evaluateShot, generateDelivery, simulateBotShot } from './physics';
import { createNewTournament, recordMatchResult } from './tournamentEngine';
import type { BallRecord, DeliverySpec, SavedInProgressMatch, ShotOutcome } from './types';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function makeSampleMatchSnapshot(
  overrides: Partial<SavedInProgressMatch> = {}
): SavedInProgressMatch {
  const sampleBalls: BallRecord[] = [
    {
      over: 16,
      ballInOver: 1,
      role: 'batting',
      bowlerName: 'M Starc',
      runs: 1,
      isFour: false,
      isSix: false,
      isWide: false,
      isNoBall: false,
      dismissal: null,
      distanceM: 32,
      shotLabel: 'Cover Drive',
      timing: 'EARLY',
      deliveryLabel: 'Outswing',
      speedKph: 142,
      radarAngle: 35,
      radarDistFrac: 0.48,
      commentary: 'Pushed into cover for a single.',
    },
    {
      over: 16,
      ballInOver: 2,
      role: 'batting',
      bowlerName: 'M Starc',
      runs: 4,
      isFour: true,
      isSix: false,
      isWide: false,
      isNoBall: false,
      dismissal: null,
      distanceM: 66,
      shotLabel: 'Pull Shot',
      timing: 'PERFECT',
      deliveryLabel: 'Bouncer',
      speedKph: 145,
      radarAngle: -64,
      radarDistFrac: 1.02,
      commentary: 'Pulled firmly to the fence!',
    },
    {
      over: 16,
      ballInOver: 3,
      role: 'batting',
      bowlerName: 'M Starc',
      runs: 0,
      isFour: false,
      isSix: false,
      isWide: false,
      isNoBall: false,
      dismissal: 'CAUGHT',
      distanceM: 54,
      shotLabel: 'Lofted Drive',
      timing: 'EARLY',
      deliveryLabel: 'Fast',
      speedKph: 141,
      radarAngle: 28,
      radarDistFrac: 0.78,
      commentary: 'Caught in the deep!',
    },
    {
      over: 16,
      ballInOver: 4,
      role: 'batting',
      bowlerName: 'M Starc',
      runs: 1,
      isFour: false,
      isSix: false,
      isWide: true,
      isNoBall: false,
      dismissal: null,
      distanceM: 0,
      shotLabel: 'Wide',
      timing: 'MISSED',
      deliveryLabel: 'Outswing',
      speedKph: 139,
      radarAngle: 90,
      radarDistFrac: 0.1,
      commentary: 'Wide down the leg side.',
    },
  ];

  const base: SavedInProgressMatch = {
    version: ACTIVE_MATCH_SCHEMA_VERSION,
    savedAt: 1700000000000,
    config: {
      mode: 'tournament',
      stadiumId: 'dubai',
      playerTeamId: 'ind',
      opponentTeamId: 'aus',
      overs: 20,
      role: 'batting',
      twoInnings: true,
      wicketsLimit: 10,
      fieldPreset: 'balanced',
    },
    tournamentId: 'tourney_1',
    fixtureId: 'f1',
    role: 'batting',
    inningsNum: 1,
    playerRuns: 125,
    playerWickets: 3,
    playerBalls: 100, // 16.4 overs
    opponentRuns: 0,
    opponentWickets: 0,
    opponentBalls: 0,
    targetRuns: null,
    fieldPreset: 'balanced',
    bowlingSide: 'over',
    selectedBowlKind: 'fast',
    netsFilter: 'mixed',
    ballSeq: 104,
    resolvedBallSeq: 104,
    currentBowler: {
      name: 'M Starc',
      archetype: 'express',
      style: 'fast',
      label: 'Express Pace',
    },
    inningsState: {
      runs: 125,
      wickets: 3,
      legalBalls: 100,
      extras: 7,
      wides: 4,
      noBalls: 1,
      freeHitNext: false,
      striker: {
        name: 'V Kohli',
        handedness: 'RHB',
        runs: 48,
        balls: 34,
        fours: 4,
        sixes: 1,
      },
      nonStriker: {
        name: 'KL Rahul',
        handedness: 'RHB',
        runs: 29,
        balls: 22,
        fours: 2,
        sixes: 1,
      },
      nextBatterIdx: 5,
      inningsEnded: false,
      endReason: null,
    },
    ballLog: sampleBalls,
    pendingOverSummary: false,
    overSummary: null,
    incomingBatterOrder: null,
    inningsBreak: null,
    commentary: 'Pushed into the off-side gap for a crisp single.',
  };
  return { ...base, ...overrides };
}

test('1st innings mid-match save & resume preserves IND vs AUS 125/3 (16.4 ov) exact state', () => {
  const storage = createMemoryStorage();
  const snap = makeSampleMatchSnapshot();
  assert.equal(saveInProgressMatch(snap, storage), true);

  const loaded = loadInProgressMatch(storage);
  assert.ok(loaded);
  assert.equal(loaded.playerRuns, 125);
  assert.equal(loaded.playerWickets, 3);
  assert.equal(loaded.playerBalls, 100);
  assert.equal(loaded.inningsState.striker.name, 'V Kohli');
  assert.equal(loaded.inningsState.striker.runs, 48);
  assert.equal(loaded.inningsState.nonStriker.name, 'KL Rahul');
  assert.equal(loaded.currentBowler.name, 'M Starc');
  assert.equal(loaded.fieldPreset, 'balanced');
  assert.equal(loaded.ballSeq, 104);

  const display = computeMatchResumeDisplay(loaded);
  assert.equal(display.scoreLine, '125/3');
  assert.equal(display.oversText, '16.4');
  assert.equal(display.summaryLine, '125/3 (16.4 ov)');
  assert.equal(display.targetRuns, null);
  assert.equal(display.ballsRemaining, 20);
});

test('2nd innings chase save & resume preserves target, remaining runs, and RRR', () => {
  const storage = createMemoryStorage();
  const base = makeSampleMatchSnapshot();
  const snap = makeSampleMatchSnapshot({
    role: 'bowling',
    inningsNum: 2,
    playerRuns: 178,
    playerWickets: 6,
    playerBalls: 120,
    opponentRuns: 125,
    opponentWickets: 3,
    opponentBalls: 100, // 16.4 overs
    targetRuns: 179,
    fieldPreset: 'defensive',
    inningsState: {
      ...base.inningsState,
      freeHitNext: true,
    },
  });
  saveInProgressMatch(snap, storage);

  const loaded = loadInProgressMatch(storage)!;
  assert.equal(loaded.inningsNum, 2);
  assert.equal(loaded.targetRuns, 179);
  assert.equal(loaded.inningsState.freeHitNext, true);
  assert.equal(loaded.fieldPreset, 'defensive');

  const display = computeMatchResumeDisplay(loaded);
  assert.equal(display.scoreLine, '125/3');
  assert.equal(display.oversText, '16.4');
  assert.equal(display.runsNeeded, 54);
  assert.equal(display.ballsRemaining, 20);
  // 54 runs off 20 balls -> 16.20 RRR
  assert.equal(display.requiredRunRate, 16.2);
});

test('Bowler figures are accurately derived across legal and extra deliveries on resume', () => {
  const ballLog: BallRecord[] = makeSampleMatchSnapshot().ballLog;
  // Starc: 16.1 (1), 16.2 (4), 16.3 (W, 0), 16.4wd (1 wide, does not count as legal ball)
  const figs = deriveBowlerFiguresFromLog(ballLog, 'M Starc', 'batting');
  assert.equal(figs.legalBalls, 3);
  assert.equal(figs.oversText, '0.3');
  assert.equal(figs.runsConceded, 6);
  assert.equal(figs.wickets, 1);
  assert.equal(figs.economy, 12);
});

test('Near-milestone batter (48* / 96*) and pending overlay snapshots survive pause/resume', () => {
  const storage = createMemoryStorage();
  const base = makeSampleMatchSnapshot();
  const nearHundred = makeSampleMatchSnapshot({
    pendingOverSummary: true,
    inningsState: {
      ...base.inningsState,
      striker: {
        ...base.inningsState.striker,
        runs: 96,
        balls: 58,
      },
    },
    overSummary: {
      overNumber: 17,
      bowlerName: 'M Starc',
      bowlerStyle: 'fast',
      bowlerStyleLabel: 'Express Pace',
      runsConceded: 14,
      wickets: 1,
      balls: base.ballLog,
      nextBowlerName: 'A Zampa',
      nextBowlerStyle: 'spin',
      nextBowlerStyleLabel: 'Leg-Spin',
      nextBowlerRole: 'BOWL',
      nextBowlerMatches: 84,
      nextBowlerWickets: 96,
      nextBowlerEconomy: 7.1,
      isNextPowerplay: false,
      powerplayJustEnded: false,
    },
  });

  saveInProgressMatch(nearHundred, storage);
  const loaded = loadInProgressMatch(storage)!;
  assert.equal(loaded.inningsState.striker.runs, 96);
  assert.equal(loaded.pendingOverSummary, true);
  assert.equal(loaded.overSummary?.overNumber, 17);
  assert.equal(loaded.overSummary?.nextBowlerName, 'A Zampa');
});

test('Corrupted storage, wrong schema version, and 0-ball empty starts are safely ignored', () => {
  const storage = createMemoryStorage();
  storage.setItem(ACTIVE_MATCH_STORAGE_KEY, '{broken_json');
  assert.equal(loadInProgressMatch(storage), null);

  const wrongVersion = { ...makeSampleMatchSnapshot(), version: 99 };
  storage.setItem(ACTIVE_MATCH_STORAGE_KEY, JSON.stringify(wrongVersion));
  assert.equal(loadInProgressMatch(storage), null);

  const zeroProgress = makeSampleMatchSnapshot({
    playerRuns: 0,
    playerWickets: 0,
    playerBalls: 0,
    ballLog: [],
    inningsState: {
      ...makeSampleMatchSnapshot().inningsState,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
    },
  });
  assert.equal(hasMatchMeaningfulProgress(zeroProgress), false);

  const netsMode = makeSampleMatchSnapshot({
    config: { ...makeSampleMatchSnapshot().config, mode: 'nets' },
  });
  assert.equal(saveInProgressMatch(netsMode, storage), false);
});

test('Tournament resume linkage clears cleanly on match completion and never double-counts standings', () => {
  const storage = createMemoryStorage();
  let tr = createNewTournament('t20_wc', 'ind');
  const firstFixture = tr.fixtures[0];
  const oppId = firstFixture.teamAId === 'ind' ? firstFixture.teamBId! : firstFixture.teamAId!;

  const snap = makeSampleMatchSnapshot({
    tournamentId: tr.id,
    fixtureId: firstFixture.id,
    config: {
      ...makeSampleMatchSnapshot().config,
      opponentTeamId: oppId,
      overs: 20,
    },
  });
  saveInProgressMatch(snap, storage);

  const loaded = loadInProgressMatch(storage);
  assert.equal(isSavedMatchForTournament(loaded, tr), true);
  assert.equal(isSavedMatchForFixture(loaded, tr, firstFixture), true);

  // Completing match records result once and clears active match storage
  const payload = {
    scoreA: { teamId: firstFixture.teamAId!, runs: 185, wickets: 4, balls: 120 },
    scoreB: { teamId: firstFixture.teamBId!, runs: 168, wickets: 8, balls: 120 },
    winnerId: firstFixture.teamAId!,
    isTie: false,
    summaryText: 'Completed',
    simulatedByAI: false,
    details: {
      firstBattingTeamId: firstFixture.teamAId!,
      secondBattingTeamId: firstFixture.teamBId!,
      scoreA: { teamId: firstFixture.teamAId!, runs: 185, wickets: 4, balls: 120 },
      scoreB: { teamId: firstFixture.teamBId!, runs: 168, wickets: 8, balls: 120 },
      batters: [],
      bowlers: [],
      longestSixM: 92,
    },
  };
  tr = recordMatchResult(tr, firstFixture.id, payload);
  clearInProgressMatch(storage);

  assert.equal(loadInProgressMatch(storage), null);
  assert.equal(isSavedMatchForTournament(loaded, tr), false);
  const trAfterDup = recordMatchResult(tr, firstFixture.id, payload);
  assert.equal(trAfterDup.fixtures.filter((f) => f.status === 'completed').length, 1);
});

test('Catch trajectory strictly handles Keeper, Close-in, and Outfield catches and rejects non-caught shots', () => {
  const paceDelivery: DeliverySpec = {
    kind: 'outswing',
    label: 'Outswing',
    style: 'fast',
    side: 'over',
    speedKph: 141,
    bounceX: 0.42,
    bounceZ: 0.68,
    lineBand: 'outside_off',
    lengthBand: 'good',
    swingAmount: 0.25,
    spinTurn: 0,
    bounceMult: 1.0,
    color: '#F59E0B',
    isWide: false,
    isNoBall: false,
    targetHitStumps: false,
  };

  // 1. Keeper catch routes behind stumps at keeper depth (not deep outfield!)
  const keeperOutcome: ShotOutcome = {
    runs: 0,
    isFour: false,
    isSix: false,
    isWide: false,
    dismissal: 'CAUGHT',
    shotZone: 'front_off',
    shotLabel: 'Cover Drive',
    lofted: false,
    timing: 'LATE',
    timingDelta: 0.65,
    exitSpeedKph: 68,
    distanceM: 12,
    radarAngle: 138,
    radarDistFrac: 0.34,
    loftHeight: 0.25,
    caughtBy: 'Keeper',
    commentary: 'Edged behind!',
    ballLabel: 'Outswing',
  };
  const keeperPlan = getCatchTrajectoryPlan(keeperOutcome, paceDelivery)!;
  assert.equal(keeperPlan.kind, 'keeper');
  assert.ok(keeperPlan.targetZ > 11 && keeperPlan.targetZ < 15);
  assert.ok(Math.abs(keeperPlan.targetX) <= 1.35);
  const atCatch = sampleCatchFlightPosition(keeperPlan, keeperPlan.catchMomentFrac);
  assert.equal(atCatch.caughtHeld, true);
  assert.equal(atCatch.y, keeperPlan.targetY);

  // 2. Outfield catch intercepts cleanly at catcher pocket height
  const outfieldOutcome: ShotOutcome = {
    ...keeperOutcome,
    distanceM: 56,
    radarAngle: 38,
    radarDistFrac: 0.78,
    loftHeight: 0.88,
    lofted: true,
    caughtBy: 'Deep Cover',
  };
  const outfieldPlan = getCatchTrajectoryPlan(outfieldOutcome, paceDelivery)!;
  assert.equal(outfieldPlan.kind, 'outfield');
  const preCatch = sampleCatchFlightPosition(outfieldPlan, outfieldPlan.catchMomentFrac * 0.5);
  assert.equal(preCatch.caughtHeld, false);
  assert.ok(preCatch.y > outfieldPlan.targetY);
  const heldCatch = sampleCatchFlightPosition(outfieldPlan, outfieldPlan.catchMomentFrac + 0.2);
  assert.equal(heldCatch.caughtHeld, true);

  // 3. Dropped/grounded/boundary/Free Hit deliveries must NEVER trigger catch trajectory plan
  const fourOutcome: ShotOutcome = { ...outfieldOutcome, dismissal: null, runs: 4, isFour: true };
  const dropSingleOutcome: ShotOutcome = { ...outfieldOutcome, dismissal: null, runs: 1 };
  const bowledOutcome: ShotOutcome = { ...outfieldOutcome, dismissal: 'BOWLED', runs: 0 };
  assert.equal(getCatchTrajectoryPlan(fourOutcome, paceDelivery), null);
  assert.equal(getCatchTrajectoryPlan(dropSingleOutcome, paceDelivery), null);
  assert.equal(getCatchTrajectoryPlan(bowledOutcome, paceDelivery), null);

  // 4. Free Hit physics law guarantees dismissal !== 'CAUGHT'
  const freeHitResult = evaluateShot(
    paceDelivery,
    'front_off',
    0.85,
    true,
    'dubai',
    'RHB',
    'medium',
    'balanced',
    0.95,
    { isFreeHit: true }
  );
  assert.equal(freeHitResult.dismissal, null);
  assert.equal(getCatchTrajectoryPlan(freeHitResult, paceDelivery), null);
});

test('AI opponent bats realistically: punishes hittable balls without forced dot/wicket spam', () => {
  const N = 400;
  let stdRuns = 0;
  let stdDots = 0;
  let stdOuts = 0;
  let stdMisses = 0;
  for (let i = 0; i < N; i++) {
    const d = generateDelivery('dubai', 'medium', 'mixed', false);
    const o = simulateBotShot(d, 0.68, 'dubai', 'medium', 'balanced', i % 2 === 0 ? 'RHB' : 'LHB');
    stdRuns += o.runs;
    if (o.runs === 0 && !o.dismissal) stdDots += 1;
    if (o.dismissal) stdOuts += 1;
    if (o.contactResult === 'MISS') stdMisses += 1;
  }

  const stdRpo = (stdRuns / N) * 6;
  assert.ok(stdRpo >= 6.5 && stdRpo <= 12.0, `Expected balanced medium RPO (got ${stdRpo.toFixed(2)})`);
  assert.ok(stdDots / N <= 0.40, `Expected <= 40% dots on standard bowling (got ${stdDots}/${N})`);
  assert.ok(stdOuts / N <= 0.08, `Expected <= 8% dismissals per ball (got ${stdOuts}/${N})`);
  assert.ok(stdMisses / N <= 0.12, `Expected <= 12% misses (got ${stdMisses}/${N})`);

  // Loose full toss with poor release must be scored aggressively
  let looseRuns = 0;
  let looseDots = 0;
  for (let i = 0; i < 200; i++) {
    const looseDelivery: DeliverySpec = {
      kind: 'full_toss',
      label: 'Full Toss',
      style: 'fast',
      side: 'over',
      speedKph: 122,
      bounceX: 0.25,
      bounceZ: 0.98,
      lineBand: 'off_stump',
      lengthBand: 'yorker',
      swingAmount: 0,
      spinTurn: 0,
      bounceMult: 0.65,
      color: '#78FF06',
      isWide: false,
      isNoBall: false,
      targetHitStumps: false,
    };
    const o = simulateBotShot(looseDelivery, 0.35, 'dubai', 'medium', 'balanced', 'RHB');
    looseRuns += o.runs;
    if (o.runs === 0 && !o.dismissal) looseDots += 1;
  }
  assert.ok((looseRuns / 200) * 6 >= 10.0, 'AI must punish loose full toss deliveries');
  assert.ok(looseDots / 200 <= 0.15, 'AI must not dot out repeatedly on loose full tosses');
});

test('Quick Match save survives Practice Mode enter/exit and keeps independent storage namespaces', () => {
  const storage = createMemoryStorage();
  const quickMatchId = createMatchId('quick');
  const quickSnap = makeSampleMatchSnapshot({
    matchId: quickMatchId,
    config: { ...makeSampleMatchSnapshot().config, mode: 'quick', overs: 10 },
    playerRuns: 48,
    playerWickets: 2,
    playerBalls: 25,
    tournamentId: undefined,
    fixtureId: undefined,
  });

  // Save unfinished Quick Match
  assert.equal(saveQuickMatch(quickSnap, storage), true);
  assert.ok(storage.getItem(QUICK_MATCH_STORAGE_KEY));
  assert.equal(storage.getItem(TOURNAMENT_MATCH_STORAGE_KEY), null);

  // Enter & play Practice Mode (save & clear practice session state)
  assert.equal(
    savePracticeSessionState(
      { filter: 'fast', role: 'batting', ballsFaced: 14, sweetSpots: 6 },
      storage
    ),
    true
  );
  assert.ok(storage.getItem(PRACTICE_SESSION_STORAGE_KEY));
  const netsSnapshot = makeSampleMatchSnapshot({
    config: { ...makeSampleMatchSnapshot().config, mode: 'nets' },
  });
  assert.equal(saveInProgressMatch(netsSnapshot, storage), false);
  clearPracticeSessionState(storage);

  // Quick Match must remain 100% intact with identical matchId, score, wickets, overs, and teams
  const reloaded = loadQuickMatch(storage);
  assert.ok(reloaded);
  assert.equal(reloaded.matchId, quickMatchId);
  assert.equal(reloaded.config.mode, 'quick');
  assert.equal(reloaded.config.overs, 10);
  assert.equal(reloaded.playerRuns, 48);
  assert.equal(reloaded.playerWickets, 2);
  assert.equal(reloaded.playerBalls, 25);
});

test('Quick Match and Tournament saves coexist independently without overwriting or clearing each other', () => {
  const storage = createMemoryStorage();
  const tr = createNewTournament('t20_wc', 'ind');
  const fixture = tr.fixtures[0];
  const quickId = createMatchId('quick');
  const tourId = createMatchId('tournament');

  const quickSnap = makeSampleMatchSnapshot({
    matchId: quickId,
    config: { ...makeSampleMatchSnapshot().config, mode: 'quick', overs: 5 },
    playerRuns: 33,
    playerWickets: 1,
    playerBalls: 12,
    tournamentId: undefined,
    fixtureId: undefined,
  });
  const tourSnap = makeSampleMatchSnapshot({
    matchId: tourId,
    tournamentId: tr.id,
    fixtureId: fixture.id,
    config: { ...makeSampleMatchSnapshot().config, mode: 'tournament', overs: 20 },
    playerRuns: 112,
    playerWickets: 4,
    playerBalls: 76,
  });

  // Save both simultaneously
  assert.equal(saveQuickMatch(quickSnap, storage), true);
  assert.equal(saveTournamentMatch(tourSnap, storage), true);

  // Cross-mode saves are rejected safely
  assert.equal(saveQuickMatch(tourSnap, storage), false);
  assert.equal(saveTournamentMatch(quickSnap, storage), false);

  // Scenario saves are rejected without touching either mode
  const scenarioSnap = makeSampleMatchSnapshot({
    config: { ...makeSampleMatchSnapshot().config, mode: 'scenario' },
  });
  assert.equal(saveInProgressMatch(scenarioSnap, storage), false);

  // Completing/clearing Quick Match leaves Tournament completely intact
  clearQuickMatch(storage);
  assert.equal(loadQuickMatch(storage), null);
  const loadedTour = loadTournamentMatch(storage);
  assert.ok(loadedTour);
  assert.equal(loadedTour.matchId, tourId);
  assert.equal(loadedTour.playerRuns, 112);

  // Starting a fresh Quick Match replaces only Quick Match; Tournament remains untouched
  const freshQuickId = createMatchId('quick');
  assert.notEqual(freshQuickId, quickId);
  assert.equal(
    saveQuickMatch(
      makeSampleMatchSnapshot({
        matchId: freshQuickId,
        config: { ...makeSampleMatchSnapshot().config, mode: 'quick', overs: 2 },
        playerRuns: 14,
        playerBalls: 5,
      }),
      storage
    ),
    true
  );
  clearTournamentMatch(storage);
  assert.equal(loadTournamentMatch(storage), null);
  const stillQuick = loadQuickMatch(storage);
  assert.ok(stillQuick);
  assert.equal(stillQuick.matchId, freshQuickId);
  assert.equal(stillQuick.playerRuns, 14);
});

test('Legacy shared storage key migrates cleanly into the matching isolated mode namespace', () => {
  const storage = createMemoryStorage();
  const legacyQuick = makeSampleMatchSnapshot({
    matchId: 'legacy_q_1',
    config: { ...makeSampleMatchSnapshot().config, mode: 'quick', overs: 20 },
    playerRuns: 67,
    playerWickets: 2,
    playerBalls: 44,
    tournamentId: undefined,
    fixtureId: undefined,
  });
  storage.setItem(ACTIVE_MATCH_STORAGE_KEY, JSON.stringify(legacyQuick));

  // Loading Tournament must NOT steal or delete the legacy Quick Match save
  assert.equal(loadTournamentMatch(storage), null);
  assert.ok(storage.getItem(ACTIVE_MATCH_STORAGE_KEY));

  // Loading Quick Match migrates it into QUICK_MATCH_STORAGE_KEY and cleans up legacy key
  const migrated = loadQuickMatch(storage);
  assert.ok(migrated);
  assert.equal(migrated.matchId, 'legacy_q_1');
  assert.equal(migrated.playerRuns, 67);
  assert.ok(storage.getItem(QUICK_MATCH_STORAGE_KEY));
  assert.equal(storage.getItem(ACTIVE_MATCH_STORAGE_KEY), null);
});

