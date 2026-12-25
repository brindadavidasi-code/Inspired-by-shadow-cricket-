import { useEffect, useState } from 'react';
import { Volume2, VolumeX, X } from 'lucide-react';
import { MatchView } from './components/MatchView';
import { MenuView } from './components/MenuView';
import { ResultsView } from './components/ResultsView';
import { TournamentView } from './components/TournamentView';
import { soundEngine } from './game/audio';
import { preloadAllPlayerModels } from './game/players/modelPreloader';
import { fastTap } from './utils/touchUtils';
import {
  TEAMS,
  getTeam,
  loadSettings,
  loadStats,
  saveSettings,
  saveStats,
} from './game/data';
import type {
  ControlMode,
  FieldPresetId,
  InningsRole,
  MatchConfig,
  MatchResultSummary,
  SavedStats,
  ScenarioDef,
  ScreenState,
  SettingsState,
  StadiumId,
  TournamentBracketMatch,
  TournamentState,
} from './game/types';

function createTournament(playerTeamId: string): TournamentState {
  const others = TEAMS.filter((t) => t.id !== playerTeamId)
    .sort(() => Math.random() - 0.5)
    .slice(0, 7)
    .map((t) => t.id);
  const participants = [playerTeamId, ...others];
  const stadiumOrder: StadiumId[] = ['london', 'dubai', 'mumbai'];
  return {
    playerTeamId,
    stadiumOrder,
    currentRound: 'QF',
    championId: null,
    matches: [
      { id: 'qf1', round: 'QF', teamAId: participants[0], teamBId: participants[1], winnerId: null },
      { id: 'qf2', round: 'QF', teamAId: participants[2], teamBId: participants[3], winnerId: null },
      { id: 'qf3', round: 'QF', teamAId: participants[4], teamBId: participants[5], winnerId: null },
      { id: 'qf4', round: 'QF', teamAId: participants[6], teamBId: participants[7], winnerId: null },
      { id: 'sf1', round: 'SF', teamAId: null, teamBId: null, winnerId: null },
      { id: 'sf2', round: 'SF', teamAId: null, teamBId: null, winnerId: null },
      { id: 'final', round: 'FINAL', teamAId: null, teamBId: null, winnerId: null },
    ],
  };
}

function simulateWinner(teamAId: string, teamBId: string): { winnerId: string; summary: string } {
  const a = getTeam(teamAId);
  const b = getTeam(teamBId);
  const scoreA = a.rating + Math.random() * 18;
  const scoreB = b.rating + Math.random() * 18;
  const winner = scoreA >= scoreB ? a : b;
  const runs = 20 + Math.floor(Math.random() * 16);
  const margin = 2 + Math.floor(Math.random() * 9);
  return { winnerId: winner.id, summary: `${winner.short} won (${runs} vs ${Math.max(8, runs - margin)})` };
}

export default function App() {
  const [screen, setScreen] = useState<ScreenState>('MENU');
  const [settings, setSettings] = useState<SettingsState>(() => loadSettings());
  const [stats, setStats] = useState<SavedStats>(() => loadStats());
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  // Match setup state
  const [stadiumId, setStadiumId] = useState<StadiumId>('mumbai');
  const [playerTeamId, setPlayerTeamId] = useState('ind');
  const [opponentTeamId, setOpponentTeamId] = useState('aus');
  const [overs, setOvers] = useState(2);
  const [startRole, setStartRole] = useState<InningsRole>('batting');
  const [twoInnings, setTwoInnings] = useState(true);
  const [fieldPreset, setFieldPreset] = useState<FieldPresetId>('balanced');

  const [matchConfig, setMatchConfig] = useState<MatchConfig | null>(null);
  const [matchKey, setMatchKey] = useState(0);
  const [lastResult, setLastResult] = useState<MatchResultSummary | null>(null);

  const [tournament, setTournament] = useState<TournamentState>(() => createTournament('ind'));
  const [activeTournamentMatchId, setActiveTournamentMatchId] = useState<string | null>(null);

  useEffect(() => {
    soundEngine.configure(settings.soundEnabled, settings.crowdEnabled);
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    preloadAllPlayerModels();
  }, []);

  const updateSettings = (patch: Partial<SettingsState>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const launchMatch = (cfg: MatchConfig) => {
    soundEngine.playClick();
    setMatchConfig(cfg);
    setMatchKey((k) => k + 1);
    setScreen('PLAYING');
  };

  const launchQuickMatch = () => {
    const opp = opponentTeamId === playerTeamId ? TEAMS.find((t) => t.id !== playerTeamId)!.id : opponentTeamId;
    launchMatch({
      mode: 'quick',
      stadiumId,
      playerTeamId,
      opponentTeamId: opp,
      overs,
      role: startRole,
      twoInnings,
      wicketsLimit: Math.min(10, Math.max(3, overs * 2)),
      fieldPreset,
    });
  };

  const launchNets = (filter: 'mixed' | 'fast' | 'spin' = 'mixed') => {
    launchMatch({
      mode: 'nets',
      stadiumId,
      playerTeamId,
      opponentTeamId: opponentTeamId === playerTeamId ? 'aus' : opponentTeamId,
      overs: 99,
      role: 'batting',
      twoInnings: false,
      wicketsLimit: 99,
      netsFilter: filter,
      fieldPreset: 'balanced',
    });
  };

  const launchScenario = (sc: ScenarioDef) => {
    launchMatch({
      mode: 'scenario',
      stadiumId: sc.stadiumId,
      playerTeamId: sc.playerTeamId,
      opponentTeamId: sc.opponentTeamId,
      overs: Math.ceil(sc.ballsRemaining / 6),
      role: sc.role,
      twoInnings: false,
      targetRuns: sc.targetRuns,
      wicketsLimit: sc.wicketsLeft,
      scenarioId: sc.id,
      fieldPreset: sc.role === 'bowling' ? 'defensive' : 'balanced',
    });
  };

  const handleTournamentMatchStart = (m: TournamentBracketMatch) => {
    if (!m.teamAId || !m.teamBId) return;
    const oppId = m.teamAId === tournament.playerTeamId ? m.teamBId : m.teamAId;
    const stId =
      m.round === 'QF'
        ? tournament.stadiumOrder[0]
        : m.round === 'SF'
          ? tournament.stadiumOrder[1]
          : tournament.stadiumOrder[2];
    setActiveTournamentMatchId(m.id);
    launchMatch({
      mode: 'tournament',
      stadiumId: stId,
      playerTeamId: tournament.playerTeamId,
      opponentTeamId: oppId,
      overs: 2,
      role: 'batting',
      twoInnings: true,
      wicketsLimit: 4,
      fieldPreset: 'balanced',
    });
  };

  const advanceTournament = (matchId: string, didWin: boolean, summaryText: string) => {
    setTournament((prev) => {
      const nextMatches = prev.matches.map((m) => ({ ...m }));
      const cur = nextMatches.find((m) => m.id === matchId);
      if (!cur || !cur.teamAId || !cur.teamBId) return prev;
      const oppId = cur.teamAId === prev.playerTeamId ? cur.teamBId : cur.teamAId;
      cur.winnerId = didWin ? prev.playerTeamId : oppId;
      cur.scoreSummary = summaryText;

      // Simulate sibling matches in the same round
      for (const m of nextMatches) {
        if (m.round === cur.round && m.id !== cur.id && !m.winnerId && m.teamAId && m.teamBId) {
          const sim = simulateWinner(m.teamAId, m.teamBId);
          m.winnerId = sim.winnerId;
          m.scoreSummary = sim.summary;
        }
      }

      // Populate next round slots
      let nextRound: TournamentState['currentRound'] = prev.currentRound;
      let championId: string | null = prev.championId;

      if (cur.round === 'QF') {
        const qf1 = nextMatches.find((m) => m.id === 'qf1')!;
        const qf2 = nextMatches.find((m) => m.id === 'qf2')!;
        const qf3 = nextMatches.find((m) => m.id === 'qf3')!;
        const qf4 = nextMatches.find((m) => m.id === 'qf4')!;
        const sf1 = nextMatches.find((m) => m.id === 'sf1')!;
        const sf2 = nextMatches.find((m) => m.id === 'sf2')!;
        sf1.teamAId = qf1.winnerId;
        sf1.teamBId = qf2.winnerId;
        sf2.teamAId = qf3.winnerId;
        sf2.teamBId = qf4.winnerId;
        nextRound = didWin ? 'SF' : 'DONE';
        if (!didWin) {
          // Simulate remaining to finish bracket
          const s1 = simulateWinner(sf1.teamAId!, sf1.teamBId!);
          const s2 = simulateWinner(sf2.teamAId!, sf2.teamBId!);
          sf1.winnerId = s1.winnerId;
          sf1.scoreSummary = s1.summary;
          sf2.winnerId = s2.winnerId;
          sf2.scoreSummary = s2.summary;
          const fn = nextMatches.find((m) => m.id === 'final')!;
          fn.teamAId = sf1.winnerId;
          fn.teamBId = sf2.winnerId;
          const fSim = simulateWinner(fn.teamAId, fn.teamBId);
          fn.winnerId = fSim.winnerId;
          fn.scoreSummary = fSim.summary;
          championId = fSim.winnerId;
        }
      } else if (cur.round === 'SF') {
        const sf1 = nextMatches.find((m) => m.id === 'sf1')!;
        const sf2 = nextMatches.find((m) => m.id === 'sf2')!;
        const fn = nextMatches.find((m) => m.id === 'final')!;
        fn.teamAId = sf1.winnerId;
        fn.teamBId = sf2.winnerId;
        if (didWin) {
          nextRound = 'FINAL';
        } else {
          const fSim = simulateWinner(fn.teamAId!, fn.teamBId!);
          fn.winnerId = fSim.winnerId;
          fn.scoreSummary = fSim.summary;
          championId = fSim.winnerId;
          nextRound = 'DONE';
        }
      } else if (cur.round === 'FINAL') {
        championId = cur.winnerId;
        nextRound = 'DONE';
      }

      return { ...prev, matches: nextMatches, currentRound: nextRound, championId };
    });
  };

  const handleMatchComplete = (summary: MatchResultSummary) => {
    const newRecord = summary.config.mode !== 'nets' && summary.playerRuns > stats.highScore;
    summary.earnedNewRecord = newRecord;

    const updatedStats: SavedStats = {
      ...stats,
      matchesPlayed: stats.matchesPlayed + (summary.config.mode === 'nets' ? 0 : 1),
      matchesWon: stats.matchesWon + (summary.didWin ? 1 : 0),
      highScore: Math.max(stats.highScore, summary.playerRuns),
      totalRuns: stats.totalRuns + summary.playerRuns,
      totalSixes: stats.totalSixes + summary.sixes,
      totalFours: stats.totalFours + summary.fours,
      totalWickets: stats.totalWickets + summary.wicketsTaken,
      longestSixM: Math.max(stats.longestSixM, summary.longestSixM),
      perfectShots: stats.perfectShots + summary.bestTimingCount,
      scenariosCompleted:
        summary.config.mode === 'scenario' && summary.didWin && summary.config.scenarioId
          ? Array.from(new Set([...stats.scenariosCompleted, summary.config.scenarioId]))
          : stats.scenariosCompleted,
      tournamentsWon:
        summary.config.mode === 'tournament' &&
        summary.didWin &&
        activeTournamentMatchId === 'final'
          ? stats.tournamentsWon + 1
          : stats.tournamentsWon,
    };

    setStats(updatedStats);
    saveStats(updatedStats);

    if (summary.config.mode === 'tournament' && activeTournamentMatchId) {
      advanceTournament(
        activeTournamentMatchId,
        Boolean(summary.didWin),
        `${summary.playerRuns}/${summary.playerWickets} vs ${summary.opponentRuns}/${summary.opponentWickets}`
      );
    }

    setLastResult(summary);
    setScreen('RESULTS');
  };

  // ACTIVE PLAY SCREEN
  if (screen === 'PLAYING' && matchConfig) {
    return (
      <MatchView
        key={matchKey}
        config={matchConfig}
        settings={settings}
        cameraEnabled={settings.controlMode === 'camera'}
        onUpdateSettings={updateSettings}
        onComplete={handleMatchComplete}
        onRestart={() => setMatchKey((k) => k + 1)}
        onExit={() => {
          soundEngine.stopAmbientCrowd();
          setScreen(matchConfig.mode === 'tournament' ? 'TOURNAMENT' : 'MENU');
        }}
      />
    );
  }

  // TOURNAMENT BRACKET SCREEN
  if (screen === 'TOURNAMENT') {
    return (
      <div className="min-h-screen bg-[#090F1B] text-slate-100">
        <TournamentView
          tournament={tournament}
          onPlayMatch={handleTournamentMatchStart}
          onBack={() => setScreen('MENU')}
          onReset={() => {
            setTournament(createTournament(playerTeamId));
            setActiveTournamentMatchId(null);
          }}
        />
      </div>
    );
  }

  // RESULTS SCREEN
  if (screen === 'RESULTS' && lastResult) {
    return (
      <div className="min-h-screen bg-[#090F1B] text-slate-100">
        <ResultsView
          result={lastResult}
          handedness={settings.handedness}
          onPlayAgain={() => {
            setMatchKey((k) => k + 1);
            setScreen('PLAYING');
          }}
          onMenu={() => setScreen('MENU')}
          onReturnToTournament={
            lastResult.config.mode === 'tournament'
              ? () => setScreen('TOURNAMENT')
              : undefined
          }
        />
      </div>
    );
  }

  // MAIN MENU — REDESIGNED 9:16 GLASSMORPHISM HOME SCREEN
  return (
    <>
      <MenuView
        stats={stats}
        settings={settings}
        stadiumId={stadiumId}
        playerTeamId={playerTeamId}
        opponentTeamId={opponentTeamId}
        overs={overs}
        startRole={startRole}
        twoInnings={twoInnings}
        fieldPreset={fieldPreset}
        onChangeStadium={setStadiumId}
        onChangePlayerTeam={(id) => {
          setPlayerTeamId(id);
          setTournament(createTournament(id));
        }}
        onChangeOpponentTeam={setOpponentTeamId}
        onChangeOvers={setOvers}
        onChangeStartRole={setStartRole}
        onChangeTwoInnings={setTwoInnings}
        onChangeFieldPreset={setFieldPreset}
        onUpdateSettings={updateSettings}
        onLaunchQuickMatch={launchQuickMatch}
        onLaunchNets={launchNets}
        onLaunchScenario={launchScenario}
        onOpenTournament={() => setScreen('TOURNAMENT')}
        onOpenSettings={() => setShowSettingsModal(true)}
      />

      {/* SETTINGS MODAL */}
      {showSettingsModal && (
        <div className="fixed inset-0 z-50 bg-[#090F1B]/88 flex items-center justify-center pt-safe pb-safe px-safe">
          <div className="w-full max-w-md max-h-[calc(var(--app-height,100dvh)-2rem)] overflow-y-auto rounded-2xl border border-white/15 bg-[#0F192E] p-5 sm:p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="font-display text-3xl text-white">Settings</h2>
              <button
                type="button"
                {...fastTap(() => setShowSettingsModal(false))}
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-200">Batting Handedness</span>
                <div className="flex gap-1">
                  {(['RHB', 'LHB'] as const).map((h) => (
                    <button
                      key={h}
                      type="button"
                      {...fastTap(() => updateSettings({ handedness: h }))}
                      className={`px-3.5 py-2 min-h-[38px] rounded text-xs font-mono-num font-bold cursor-pointer ${
                        settings.handedness === h
                          ? 'bg-[#78FF06] text-[#090F1B]'
                          : 'bg-white/10 text-slate-300'
                      }`}
                    >
                      {h}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-sm text-slate-200">Batting Control Mode</span>
                <div className="flex gap-1">
                  {([
                    { id: 'camera' as ControlMode, label: 'Camera' },
                    { id: 'swipe' as ControlMode, label: 'Swipe' },
                    { id: 'buttons' as ControlMode, label: 'Buttons' },
                  ]).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      {...fastTap(() => updateSettings({ controlMode: m.id }))}
                      className={`px-3 py-2 min-h-[38px] rounded text-xs font-bold cursor-pointer ${
                        settings.controlMode === m.id ? 'bg-[#78FF06] text-[#090F1B]' : 'bg-white/10 text-slate-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-200">Pitch Bounce Ring</span>
                <button
                  type="button"
                  {...fastTap(() => updateSettings({ showBounceRing: !settings.showBounceRing }))}
                  className={`px-4 py-2 min-h-[38px] rounded text-xs font-bold cursor-pointer ${
                    settings.showBounceRing ? 'bg-[#78FF06] text-[#090F1B]' : 'bg-white/10 text-slate-300'
                  }`}
                >
                  {settings.showBounceRing ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-200">SFX Audio</span>
                <button
                  type="button"
                  {...fastTap(() => updateSettings({ soundEnabled: !settings.soundEnabled }))}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded bg-white/10 text-xs font-semibold text-white cursor-pointer"
                >
                  {settings.soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#78FF06]" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
                  {settings.soundEnabled ? 'Enabled' : 'Muted'}
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-200">Stadium Crowd Ambience</span>
                <button
                  type="button"
                  {...fastTap(() => updateSettings({ crowdEnabled: !settings.crowdEnabled }))}
                  className={`px-4 py-2 min-h-[38px] rounded text-xs font-bold cursor-pointer ${
                    settings.crowdEnabled ? 'bg-[#78FF06] text-[#090F1B]' : 'bg-white/10 text-slate-300'
                  }`}
                >
                  {settings.crowdEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <button
              type="button"
              {...fastTap(() => setShowSettingsModal(false))}
              className="mt-6 w-full py-3 min-h-[46px] rounded-lg bg-[#78FF06] text-[#090F1B] font-bold text-sm cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
}
