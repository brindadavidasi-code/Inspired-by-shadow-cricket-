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
import {
  clearInProgressMatch,
  isSavedMatchForFixture,
  isSavedMatchForTournament,
  loadInProgressMatch,
  saveInProgressMatch,
} from './game/matchPersistence';
import {
  clearSavedTournament,
  convertMatchResultToPayload,
  createNewTournament,
  loadSavedTournament,
  recordMatchResult,
  saveTournament,
  simulateFixtureById,
  simulateUntilUserMatch,
} from './game/tournamentEngine';
import type {
  ControlMode,
  FieldPresetId,
  InningsRole,
  MatchConfig,
  MatchResultSummary,
  SavedInProgressMatch,
  SavedStats,
  ScenarioDef,
  ScreenState,
  SettingsState,
  StadiumId,
  TournamentFixture,
  TournamentFormatId,
  TournamentState,
} from './game/types';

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

  const [savedTournament, setSavedTournament] = useState<TournamentState | null>(() =>
    loadSavedTournament()
  );
  const [tournamentScreenMode, setTournamentScreenMode] = useState<'select' | 'dashboard'>(() =>
    loadSavedTournament() ? 'dashboard' : 'select'
  );
  const [activeTournamentMatchId, setActiveTournamentMatchId] = useState<string | null>(null);
  const [savedActiveMatch, setSavedActiveMatch] = useState<SavedInProgressMatch | null>(() =>
    loadInProgressMatch()
  );
  const [resumingSavedMatch, setResumingSavedMatch] = useState<SavedInProgressMatch | null>(null);

  useEffect(() => {
    soundEngine.configure(settings.soundEnabled, settings.crowdEnabled);
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    if (savedTournament) {
      saveTournament(savedTournament);
    }
  }, [savedTournament]);

  useEffect(() => {
    preloadAllPlayerModels();
  }, []);

  const updateSettings = (patch: Partial<SettingsState>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const launchMatch = (cfg: MatchConfig, savedMatchToResume: SavedInProgressMatch | null = null) => {
    soundEngine.playClick();
    if (!savedMatchToResume) {
      clearInProgressMatch();
      setSavedActiveMatch(null);
    }
    setResumingSavedMatch(savedMatchToResume);
    setMatchConfig(cfg);
    setMatchKey((k) => k + 1);
    setScreen('PLAYING');
  };

  const handleResumeQuickMatch = () => {
    if (!savedActiveMatch || savedActiveMatch.config.mode !== 'quick') return;
    soundEngine.playClick();
    launchMatch(savedActiveMatch.config, savedActiveMatch);
  };

  const handleDiscardSavedQuickMatch = () => {
    soundEngine.playClick();
    clearInProgressMatch();
    setSavedActiveMatch(null);
    setResumingSavedMatch(null);
  };

  const launchQuickMatch = () => {
    clearInProgressMatch();
    setSavedActiveMatch(null);
    setResumingSavedMatch(null);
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

  const launchNets = (
    filter: 'mixed' | 'fast' | 'spin' = 'mixed',
    role: InningsRole = 'batting'
  ) => {
    launchMatch({
      mode: 'nets',
      stadiumId,
      playerTeamId,
      opponentTeamId: opponentTeamId === playerTeamId ? 'aus' : opponentTeamId,
      overs: 99,
      role,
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

  const handleStartNewTournament = (formatId: TournamentFormatId, chosenTeamId: string) => {
    soundEngine.playClick();
    clearInProgressMatch();
    setSavedActiveMatch(null);
    setResumingSavedMatch(null);
    const fresh = createNewTournament(formatId, chosenTeamId);
    setSavedTournament(fresh);
    setActiveTournamentMatchId(null);
    setTournamentScreenMode('dashboard');
  };

  const handleTournamentMatchStart = (fixture: TournamentFixture) => {
    if (!savedTournament || !fixture.teamAId || !fixture.teamBId || fixture.status !== 'upcoming') {
      return;
    }
    if (isSavedMatchForFixture(savedActiveMatch, savedTournament, fixture)) {
      setActiveTournamentMatchId(fixture.id);
      launchMatch(savedActiveMatch.config, savedActiveMatch);
      return;
    }
    const oppId =
      fixture.teamAId === savedTournament.playerTeamId ? fixture.teamBId : fixture.teamAId;
    setActiveTournamentMatchId(fixture.id);
    launchMatch({
      mode: 'tournament',
      stadiumId: fixture.stadiumId,
      playerTeamId: savedTournament.playerTeamId,
      opponentTeamId: oppId,
      overs: savedTournament.overs,
      role: 'batting',
      twoInnings: true,
      wicketsLimit: savedTournament.wicketsLimit,
      fieldPreset: 'balanced',
    });
  };

  const handleContinueTournamentMatch = (fixture: TournamentFixture) => {
    if (
      !savedTournament ||
      !isSavedMatchForTournament(savedActiveMatch, savedTournament) ||
      savedActiveMatch.fixtureId !== fixture.id
    ) {
      handleTournamentMatchStart(fixture);
      return;
    }
    setActiveTournamentMatchId(fixture.id);
    launchMatch(savedActiveMatch.config, savedActiveMatch);
  };

  const handleSimulateAIFixture = (fixtureId: string) => {
    soundEngine.playClick();
    setSavedTournament((prev) => (prev ? simulateFixtureById(prev, fixtureId) : prev));
  };

  const handleSimulateToNextUserMatch = () => {
    soundEngine.playClick();
    setSavedTournament((prev) => (prev ? simulateUntilUserMatch(prev) : prev));
  };

  const handleMatchComplete = (summary: MatchResultSummary) => {
    const newRecord = summary.config.mode !== 'nets' && summary.playerRuns > stats.highScore;
    summary.earnedNewRecord = newRecord;

    clearInProgressMatch();
    setSavedActiveMatch(null);
    setResumingSavedMatch(null);

    let wonFinalTournament = false;
    if (
      summary.config.mode === 'tournament' &&
      savedTournament &&
      activeTournamentMatchId
    ) {
      const targetFixture = savedTournament.fixtures.find(
        (f) => f.id === activeTournamentMatchId
      );
      if (targetFixture && targetFixture.status !== 'completed') {
        const payload = convertMatchResultToPayload(targetFixture, summary);
        wonFinalTournament =
          targetFixture.id === 'final' && payload.winnerId === savedTournament.playerTeamId;
        const updated = recordMatchResult(savedTournament, activeTournamentMatchId, payload);
        setSavedTournament(updated);
      }
      setActiveTournamentMatchId(null);
    }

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
      tournamentsWon: wonFinalTournament ? stats.tournamentsWon + 1 : stats.tournamentsWon,
    };

    setStats(updatedStats);
    saveStats(updatedStats);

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
        tournamentId={matchConfig.mode === 'tournament' ? savedTournament?.id : undefined}
        fixtureId={
          matchConfig.mode === 'tournament' ? activeTournamentMatchId ?? undefined : undefined
        }
        initialSavedMatch={resumingSavedMatch}
        onPersistSnapshot={(snap) => {
          saveInProgressMatch(snap);
          setSavedActiveMatch(snap);
        }}
        onUpdateSettings={updateSettings}
        onComplete={handleMatchComplete}
        onRestart={() => {
          clearInProgressMatch();
          setSavedActiveMatch(null);
          setResumingSavedMatch(null);
          setMatchKey((k) => k + 1);
        }}
        onExit={() => {
          soundEngine.stopAmbientCrowd();
          const latest = loadInProgressMatch();
          setSavedActiveMatch(latest);
          setScreen(matchConfig.mode === 'tournament' ? 'TOURNAMENT' : 'MENU');
        }}
      />
    );
  }

  // TOURNAMENT SCREEN (Selection / Dashboard / Points / Fixtures / Knockouts / Champion)
  if (screen === 'TOURNAMENT') {
    return (
      <div className="min-h-screen bg-[#060E1F] text-slate-100">
        <TournamentView
          tournament={savedTournament}
          savedActiveMatch={savedActiveMatch}
          screenMode={tournamentScreenMode}
          defaultTeamId={playerTeamId}
          onChangeScreenMode={setTournamentScreenMode}
          onStartTournament={handleStartNewTournament}
          onPlayMatch={handleTournamentMatchStart}
          onContinueMatch={handleContinueTournamentMatch}
          onSimulateMatch={handleSimulateAIFixture}
          onSimulateToNextUserMatch={handleSimulateToNextUserMatch}
          onAbandonSaved={() => {
            clearSavedTournament();
            clearInProgressMatch();
            setSavedTournament(null);
            setSavedActiveMatch(null);
            setResumingSavedMatch(null);
            setActiveTournamentMatchId(null);
            setTournamentScreenMode('select');
          }}
          onBackToMenu={() => setScreen('MENU')}
        />
      </div>
    );
  }

  // RESULTS SCREEN
  if (screen === 'RESULTS' && lastResult) {
    return (
      <div className="min-h-screen bg-[#060E1F] text-slate-100">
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
              ? () => {
                  setTournamentScreenMode('dashboard');
                  setScreen('TOURNAMENT');
                }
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
        onChangePlayerTeam={setPlayerTeamId}
        onChangeOpponentTeam={setOpponentTeamId}
        onChangeOvers={setOvers}
        onChangeStartRole={setStartRole}
        onChangeTwoInnings={setTwoInnings}
        onChangeFieldPreset={setFieldPreset}
        savedActiveMatch={savedActiveMatch}
        onUpdateSettings={updateSettings}
        onLaunchQuickMatch={launchQuickMatch}
        onResumeQuickMatch={handleResumeQuickMatch}
        onDiscardSavedQuickMatch={handleDiscardSavedQuickMatch}
        onLaunchNets={launchNets}
        onLaunchScenario={launchScenario}
        onOpenTournament={() => setScreen('TOURNAMENT')}
        onOpenSettings={() => setShowSettingsModal(true)}
      />

      {/* SETTINGS MODAL */}
      {showSettingsModal && (
        <div
          className="fixed inset-0 z-50 bg-[#040914]/86 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe"
          onClick={() => setShowSettingsModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ng-glass-strong ng-sheet-in w-full max-w-md max-h-[calc(var(--app-height,100dvh)-2rem)] overflow-y-auto rounded-3xl border border-[#F5C542]/40 p-5 sm:p-6"
          >
            <div className="flex items-center justify-between mb-5">
              <div>
                <div className="text-[10px] font-mono-num uppercase tracking-[0.18em] text-[#F5C542]">
                  Preferences
                </div>
                <h2 className="font-display text-3xl text-white leading-none mt-0.5">Settings</h2>
              </div>
              <button
                type="button"
                {...fastTap(() => setShowSettingsModal(false))}
                aria-label="Close Settings"
                className="w-11 h-11 rounded-xl bg-white/8 border border-white/12 flex items-center justify-center text-slate-200 hover:bg-white/16 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="divide-y divide-white/8">
              <div className="flex items-center justify-between py-3.5 first:pt-0 gap-3">
                <div>
                  <div className="text-sm font-semibold text-white">Batting Handedness</div>
                  <div className="text-[11px] text-slate-400">Stance &amp; shot wheel orientation</div>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  {(['RHB', 'LHB'] as const).map((h) => (
                    <button
                      key={h}
                      type="button"
                      {...fastTap(() => updateSettings({ handedness: h }))}
                      className={`px-3.5 min-h-[42px] rounded-xl text-xs font-mono-num font-bold border cursor-pointer transition-colors ${
                        settings.handedness === h
                          ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                          : 'bg-[#071226] border-white/14 text-slate-300'
                      }`}
                    >
                      {h}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between py-3.5 gap-3">
                <div>
                  <div className="text-sm font-semibold text-white">Control Mode</div>
                  <div className="text-[11px] text-slate-400">Motion camera or touch swipe</div>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  {([
                    { id: 'camera' as ControlMode, label: 'Camera' },
                    { id: 'swipe' as ControlMode, label: 'Swipe' },
                  ]).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      {...fastTap(() => updateSettings({ controlMode: m.id }))}
                      className={`px-3.5 min-h-[42px] rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                        settings.controlMode === m.id
                          ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                          : 'bg-[#071226] border-white/14 text-slate-300'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between py-3.5 gap-3">
                <div>
                  <div className="text-sm font-semibold text-white">Pitch Bounce Ring</div>
                  <div className="text-[11px] text-slate-400">Show landing marker on pitch</div>
                </div>
                <button
                  type="button"
                  {...fastTap(() => updateSettings({ showBounceRing: !settings.showBounceRing }))}
                  className={`px-4 min-h-[42px] min-w-[68px] rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                    settings.showBounceRing
                      ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                      : 'bg-[#071226] border-white/14 text-slate-300'
                  }`}
                >
                  {settings.showBounceRing ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="flex items-center justify-between py-3.5 gap-3">
                <div>
                  <div className="text-sm font-semibold text-white">Match SFX</div>
                  <div className="text-[11px] text-slate-400">Bat, stumps &amp; UI audio</div>
                </div>
                <button
                  type="button"
                  {...fastTap(() => updateSettings({ soundEnabled: !settings.soundEnabled }))}
                  className={`inline-flex items-center justify-center gap-1.5 px-3.5 min-h-[42px] rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                    settings.soundEnabled
                      ? 'bg-[#F5C542]/18 border-[#F5C542]/60 text-[#FDE047]'
                      : 'bg-[#071226] border-white/14 text-slate-300'
                  }`}
                >
                  {settings.soundEnabled ? (
                    <Volume2 className="w-3.5 h-3.5 text-[#F5C542]" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  {settings.soundEnabled ? 'ON' : 'Muted'}
                </button>
              </div>

              <div className="flex items-center justify-between py-3.5 last:pb-0 gap-3">
                <div>
                  <div className="text-sm font-semibold text-white">Crowd Ambience</div>
                  <div className="text-[11px] text-slate-400">Live stadium atmosphere</div>
                </div>
                <button
                  type="button"
                  {...fastTap(() => updateSettings({ crowdEnabled: !settings.crowdEnabled }))}
                  className={`px-4 min-h-[42px] min-w-[68px] rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                    settings.crowdEnabled
                      ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                      : 'bg-[#071226] border-white/14 text-slate-300'
                  }`}
                >
                  {settings.crowdEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            <button
              type="button"
              {...fastTap(() => setShowSettingsModal(false))}
              className="ng-gold-cta mt-6 w-full min-h-[48px] rounded-2xl font-extrabold text-sm tracking-wide uppercase cursor-pointer"
            >
              Save &amp; Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}
