import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPreMatchSequence,
  CINEMATIC_CUE_SPECS,
  computePlayerOfTheMatch,
  computeResultingRole,
  decideAiTossChoice,
  flipTossCoin,
  getTeamMatchRoles,
  getTossDisplayData,
  resolveCompleteToss,
  sampleCinematicCamera,
  type CinematicCueId,
} from './cinematicEngine';
import {
  BroadcastCommentaryTracker,
  buildBroadcastLine,
  getPitchReportData,
} from './broadcastCommentary';
import { getStadium, getTeam } from '../data';
import type { MatchConfig, MatchResultSummary } from '../types';

const baseConfig: MatchConfig = {
  mode: 'quick',
  playerTeamId: 'ind',
  opponentTeamId: 'aus',
  stadiumId: 'mumbai',
  overs: 5,
  wicketsLimit: 10,
  role: 'batting',
  fieldPreset: 'balanced',
  twoInnings: true,
};

function makeResult(overrides: Partial<MatchResultSummary> = {}): MatchResultSummary {
  return {
    config: baseConfig,
    title: 'INDIA WIN',
    subtitle: 'Won by 14 runs',
    didWin: true,
    playerRuns: 62,
    playerWickets: 2,
    playerBalls: 30,
    opponentRuns: 48,
    opponentWickets: 4,
    opponentBalls: 30,
    fours: 6,
    sixes: 3,
    bestTimingCount: 9,
    longestSixM: 94,
    wicketsTaken: 4,
    earnedNewRecord: false,
    isTie: false,
    ballLog: [],
    ...overrides,
  };
}

test('buildPreMatchSequence returns exact broadcast sequence (Empty Stadium -> Pitch -> Toss -> Squad XI -> Line Walkout -> Batters Entry)', () => {
  assert.deepEqual(buildPreMatchSequence(baseConfig, true, false), [
    'stadium_opening',
    'pitch_report',
    'toss_ceremony',
    'squad_intro',
    'team_walkout',
    'batsman_walkout',
  ]);
  assert.deepEqual(
    buildPreMatchSequence({ ...baseConfig, mode: 'tournament' }, true, false),
    [
      'stadium_opening',
      'pitch_report',
      'toss_ceremony',
      'squad_intro',
      'team_walkout',
      'batsman_walkout',
    ]
  );
  assert.deepEqual(
    buildPreMatchSequence({ ...baseConfig, autoToss: true }, true, false),
    ['stadium_opening', 'pitch_report', 'squad_intro', 'team_walkout', 'batsman_walkout']
  );
  assert.deepEqual(
    buildPreMatchSequence({ ...baseConfig, mode: 'scenario' }, true, false),
    ['batsman_walkout']
  );
  assert.deepEqual(
    buildPreMatchSequence({ ...baseConfig, mode: 'nets' }, true, false),
    ['practice_intro']
  );
  assert.deepEqual(buildPreMatchSequence(baseConfig, true, true), []);
  assert.deepEqual(buildPreMatchSequence(baseConfig, false, false), []);
});

test('Manual toss coin flip and role mapping are exact and unbiased', () => {
  assert.equal(flipTossCoin(() => 0.1), 'HEADS');
  assert.equal(flipTossCoin(() => 0.9), 'TAILS');

  // Scenario 1: Heads win -> Bat => player bats first
  assert.equal(computeResultingRole('player', 'bat'), 'batting');
  // Scenario 2: Tails win -> Bowl => player bowls first
  assert.equal(computeResultingRole('player', 'bowl'), 'bowling');
  // Scenario 3: Toss loss -> AI bats => player bowls first; AI bowls => player bats first
  assert.equal(computeResultingRole('opponent', 'bat'), 'bowling');
  assert.equal(computeResultingRole('opponent', 'bowl'), 'batting');
});

test('decideAiTossChoice and resolveCompleteToss produce consistent single-source-of-truth results', () => {
  const london = getStadium('london');
  const mumbai = getStadium('mumbai');

  const seamPick = decideAiTossChoice(london, 5, () => 0.1);
  assert.equal(seamPick.decision, 'bowl');
  assert.ok(seamPick.reason.length > 0);

  const flatPick = decideAiTossChoice(mumbai, 50, () => 0.95);
  assert.equal(flatPick.decision, 'bat');
  assert.ok(flatPick.reason.length > 0);

  // Forced player win (call HEADS, coin lands HEADS)
  const won = resolveCompleteToss('HEADS', mumbai, 5, () => 0.2);
  assert.equal(won.userCall, 'HEADS');
  assert.equal(won.coinResult, 'HEADS');
  assert.equal(won.winner, 'player');
  assert.equal(won.resultingRole, computeResultingRole('player', won.decision));

  // Forced player loss (call HEADS, coin lands TAILS)
  const seq = [0.8, 0.2];
  let idx = 0;
  const lost = resolveCompleteToss('HEADS', london, 5, () => seq[idx++]);
  assert.equal(lost.userCall, 'HEADS');
  assert.equal(lost.coinResult, 'TAILS');
  assert.equal(lost.winner, 'opponent');
  assert.equal(lost.resultingRole, computeResultingRole('opponent', lost.decision));
});

test('getTeamMatchRoles resolves distinct real C, VC, and WK from actual squads', () => {
  for (const short of ['IND', 'AUS', 'ENG', 'PAK', 'SA']) {
    const roles = getTeamMatchRoles(short);
    assert.equal(roles.squad.length, 11);
    assert.ok(roles.captain.name.length > 0);
    assert.ok(roles.viceCaptain.name.length > 0);
    assert.notEqual(roles.captain.id, roles.viceCaptain.id);
    assert.equal(roles.wicketkeeper.role, 'Wicketkeeper');
  }
});

test('getTossDisplayData matches resolved manual toss with zero contradiction', () => {
  const ind = getTeam('ind');
  const aus = getTeam('aus');
  const resolved = {
    userCall: 'TAILS' as const,
    coinResult: 'TAILS' as const,
    winner: 'player' as const,
    decision: 'bowl' as const,
    resultingRole: 'bowling' as const,
    reason: 'elected to bowl first',
  };
  const disp = getTossDisplayData(baseConfig, ind, aus, resolved);
  assert.equal(disp.winnerTeam.id, ind.id);
  assert.equal(disp.decision, 'bowl');
  assert.equal(disp.coinSide, 'TAILS');
  assert.ok(disp.summaryLine.includes('bowl first'));
});

test('computePlayerOfTheMatch returns dynamic real squad players for win, bowling win, loss, and tie', () => {
  const ind = getTeam('ind');
  const aus = getTeam('aus');

  const batWin = computePlayerOfTheMatch(makeResult({ didWin: true, playerRuns: 62 }), ind, aus);
  assert.equal(batWin.teamId, ind.id);
  assert.ok(batWin.headlineStat.includes('62'));

  const bowlWin = computePlayerOfTheMatch(
    makeResult({
      didWin: true,
      playerRuns: 24,
      wicketsTaken: 4,
      ballLog: [
        {
          over: 0,
          ballInOver: 1,
          role: 'bowling',
          runs: 0,
          isFour: false,
          isSix: false,
          isWide: false,
          isNoBall: false,
          dismissal: 'BOWLED',
          timing: 'PERFECT',
          shotLabel: 'Defend',
          deliveryLabel: 'Yorker',
          distanceM: 0,
          speedKph: 142,
          bowlerName: 'A. Sharma',
          radarAngle: 0,
          radarDistFrac: 0,
          commentary: 'Bowled!',
        },
      ],
    }),
    ind,
    aus
  );
  assert.equal(bowlWin.teamId, ind.id);
  assert.equal(bowlWin.name, 'A. Sharma');
  assert.equal(bowlWin.headlineStat, '4 Wickets');

  const loss = computePlayerOfTheMatch(makeResult({ didWin: false }), ind, aus);
  assert.equal(loss.teamId, aus.id);
  assert.ok(loss.name.length > 0);

  const tie = computePlayerOfTheMatch(makeResult({ didWin: null }), ind, aus);
  assert.ok(tie.role.includes('(C)'));
});

test('sampleCinematicCamera returns finite valid coordinates across all cues and aspects', () => {
  const cueIds = Object.keys(CINEMATIC_CUE_SPECS) as CinematicCueId[];
  for (const cueId of cueIds) {
    assert.ok(CINEMATIC_CUE_SPECS[cueId].durationSec > 0);
    for (const aspect of [16 / 9, 9 / 19.5]) {
      for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
        const pose = sampleCinematicCamera(cueId, progress, 'batting', aspect, {
          showTournamentTrophy: cueId === 'match_win',
          winningSide: 'batting',
        });
        for (const v of [...pose.pos, ...pose.lookAt, pose.fov]) {
          assert.ok(Number.isFinite(v), `Non-finite camera value for ${cueId} at ${progress}`);
        }
        assert.ok(pose.fov >= 28 && pose.fov <= 72);
      }
    }
  }

  // Normal match_win should track walk-off toward -Z in second half, distinct from tournament trophy podium
  const trophyLate = sampleCinematicCamera('match_win', 0.95, 'batting', 16 / 9, {
    showTournamentTrophy: true,
    winningSide: 'batting',
  });
  const normalLate = sampleCinematicCamera('match_win', 0.95, 'batting', 16 / 9, {
    showTournamentTrophy: false,
    winningSide: 'batting',
  });
  assert.ok(normalLate.lookAt[2] < trophyLate.lookAt[2]);
});

test('getPitchReportData dynamically classifies venues from real StadiumDef physics', () => {
  const mumbai = getStadium('mumbai');
  const london = getStadium('london');
  const islamabad = getStadium('islamabad');
  const dubai = getStadium('dubai');

  const rMumbai = getPitchReportData(mumbai, 20);
  const rLondon = getPitchReportData(london, 20);
  const rIsl = getPitchReportData(islamabad, 20);
  const rDubai = getPitchReportData(dubai, 20);

  assert.equal(rMumbai.verdict, 'Batting-Friendly');
  assert.equal(rLondon.verdict, 'Bowling-Friendly');
  assert.equal(rIsl.verdict, 'Bowling-Friendly');
  assert.ok(rIsl.spinRating > rLondon.spinRating);
  assert.ok(rLondon.paceRating > rIsl.paceRating);
  assert.ok(rDubai.expectedParScore > 0);
  assert.ok(rMumbai.analysisText.includes(mumbai.name));
});

test('buildBroadcastLine and BroadcastCommentaryTracker cover all cues without duplicate lines', () => {
  const ind = getTeam('ind');
  const aus = getTeam('aus');
  const mumbai = getStadium('mumbai');
  const pitchReport = getPitchReportData(mumbai, 5);
  const indRoles = getTeamMatchRoles(ind.short);
  const ausRoles = getTeamMatchRoles(aus.short);

  const ctx = {
    playerTeam: ind,
    opponentTeam: aus,
    playerCaptain: indRoles.captain.name,
    opponentCaptain: ausRoles.captain.name,
    stadium: mumbai,
    overs: 5,
    mode: 'quick' as const,
    openingBatterName: indRoles.squad[0].name,
    openingNonStrikerName: indRoles.squad[1].name,
    openingBowlerName: 'M. Starc',
    battingFirstTeam: ind,
    bowlingFirstTeam: aus,
    resolvedToss: {
      userCall: 'HEADS' as const,
      coinResult: 'HEADS' as const,
      winner: 'player' as const,
      decision: 'bat' as const,
      resultingRole: 'batting' as const,
      reason: 'elected to bat first',
    },
    pitchReport,
    winnerTitle: 'INDIA WIN',
  };

  assert.ok(buildBroadcastLine('stadium_opening', ctx).includes(mumbai.name));
  assert.ok(buildBroadcastLine('pitch_report', ctx).toLowerCase().includes('batting-friendly'));
  assert.ok(buildBroadcastLine('team_walkout', ctx).includes(indRoles.captain.name));
  assert.ok(buildBroadcastLine('toss_decision', ctx).includes('bat first'));
  assert.ok(buildBroadcastLine('batsman_walkout', ctx).includes(indRoles.squad[1].name));
  assert.ok(buildBroadcastLine('match_start', ctx).length > 10);

  const tracker = new BroadcastCommentaryTracker();
  assert.equal(tracker.markIfNew('stadium_opening'), true);
  assert.equal(tracker.markIfNew('stadium_opening'), false);
  assert.equal(tracker.hasSpoken('stadium_opening'), true);
  tracker.reset();
  assert.equal(tracker.markIfNew('stadium_opening'), true);
});
