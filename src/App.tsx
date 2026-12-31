import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX, X } from 'lucide-react';
import { MatchView } from './components/MatchView';
import { MenuView } from './components/MenuView';
import { ResultsView } from './components/ResultsView';
import { TournamentView } from './components/TournamentView';

const MeshyModelPreview = lazy(() =>
  import('./components/MeshyModelPreview').then((m) => ({ default: m.MeshyModelPreview }))
);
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
import { DIFFICULTY_LABELS, DIFFICULTY_ORDER } from './game/difficulty';
import {
  COMMENTARY_LANGUAGE_OPTIONS,
  buildCommentarySettingsPatch,
  resolveCommentaryConfig,
} from './game/commentary/commentarySettings';
import {
  clearQuickMatch,
  clearTournamentMatch,
  createMatchId,
  isSavedMatchForFixture,
  isSavedMatchForTournament,
  loadQuickMatch,
  loadTournamentMatch,
  saveQuickMatch,
  saveTournamentMatch,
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
  GraphicsQualityPreference,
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
  const isMeshyPreview =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('preview') === 'meshy';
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
  const [autoToss, setAutoToss] = useState<boolean>(false);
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
  const [savedQuickMatch, setSavedQuickMatch] = useState<SavedInProgressMatch | null>(() =>
    loadQuickMatch()
  );
  const [savedTournamentMatch, setSavedTournamentMatch] = useState<SavedInProgressMatch | null>(() =>
    loadTournamentMatch()
  );
  const [resumingSavedMatch, setResumingSavedMatch] = useState<SavedInProgressMatch | null>(null);
  const [activeMatchId, setActiveMatchId] = useState<string | undefined>(undefined);
  const settingsOpenedAtRef = useRef(0);

  const openSettingsModal = () => {
    settingsOpenedAtRef.current = Date.now();
    setShowSettingsModal(true);
  };

  useEffect(() => {
    soundEngine.configure(settings.soundEnabled, settings.crowdEnabled, {
      crowdVolume: settings.crowdVolume ?? 0.55,
      paEnabled: settings.paEnabled !== false,
      paVolume: settings.paVolume ?? 0.45,
    });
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
    setResumingSavedMatch(savedMatchToResume);
    setActiveMatchId(savedMatchToResume?.matchId ?? createMatchId(cfg.mode));
    setMatchConfig(cfg);
    setMatchKey((k) => k + 1);
    setScreen('PLAYING');
  };

  const handleResumeQuickMatch = () => {
    if (!savedQuickMatch || savedQuickMatch.config.mode !== 'quick') return;
    soundEngine.playClick();
    launchMatch(savedQuickMatch.config, savedQuickMatch);
  };

  const handleDiscardSavedQuickMatch = () => {
    soundEngine.playClick();
    clearQuickMatch();
    setSavedQuickMatch(null);
    if (resumingSavedMatch?.config.mode === 'quick') {
      setResumingSavedMatch(null);
    }
  };

  const launchQuickMatch = () => {
    clearQuickMatch();
    setSavedQuickMatch(null);
    setResumingSavedMatch(null);
    const opp = opponentTeamId === playerTeamId ? TEAMS.find((t) => t.id !== playerTeamId)!.id : opponentTeamId;
    launchMatch({
      mode: 'quick',
      stadiumId,
      playerTeamId,
      opponentTeamId: opp,
      overs,
      role: startRole,
      autoToss,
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

  const handleStartNewTournament = (
    formatId: TournamentFormatId,
    chosenTeamId: string,
    options?: { overs?: number; difficulty?: SettingsState['difficulty'] }
  ) => {
    soundEngine.playClick();
    clearTournamentMatch();
    setSavedTournamentMatch(null);
    if (resumingSavedMatch?.config.mode === 'tournament') {
      setResumingSavedMatch(null);
    }
    const fresh = createNewTournament(formatId, chosenTeamId, Math.random, options);
    setSavedTournament(fresh);
    if (options?.difficulty && options.difficulty !== settings.difficulty) {
      updateSettings({ difficulty: options.difficulty });
    }
    setActiveTournamentMatchId(null);
    setTournamentScreenMode('dashboard');
  };

  const handleTournamentMatchStart = (fixture: TournamentFixture) => {
    if (!savedTournament || !fixture.teamAId || !fixture.teamBId || fixture.status !== 'upcoming') {
      return;
    }
    if (savedTournament.difficulty && savedTournament.difficulty !== settings.difficulty) {
      updateSettings({ difficulty: savedTournament.difficulty });
    }
    if (isSavedMatchForFixture(savedTournamentMatch, savedTournament, fixture)) {
      setActiveTournamentMatchId(fixture.id);
      launchMatch(savedTournamentMatch.config, savedTournamentMatch);
      return;
    }
    clearTournamentMatch();
    setSavedTournamentMatch(null);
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
      tournamentFormatId: savedTournament.formatId,
      isTournamentFinal: fixture.stage === 'FINAL',
    });
  };

  const handleContinueTournamentMatch = (fixture: TournamentFixture) => {
    if (
      !savedTournament ||
      !isSavedMatchForTournament(savedTournamentMatch, savedTournament) ||
      savedTournamentMatch.fixtureId !== fixture.id
    ) {
      handleTournamentMatchStart(fixture);
      return;
    }
    setActiveTournamentMatchId(fixture.id);
    launchMatch(savedTournamentMatch.config, savedTournamentMatch);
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

    if (summary.config.mode === 'quick') {
      clearQuickMatch();
      setSavedQuickMatch(null);
    } else if (summary.config.mode === 'tournament') {
      clearTournamentMatch();
      setSavedTournamentMatch(null);
    }
    setResumingSavedMatch(null);
    setActiveMatchId(undefined);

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
        tournamentFormatId={
          matchConfig.mode === 'tournament' ? savedTournament?.formatId : undefined
        }
        fixtureId={
          matchConfig.mode === 'tournament' ? activeTournamentMatchId ?? undefined : undefined
        }
        matchId={activeMatchId}
        initialSavedMatch={resumingSavedMatch}
        onPersistSnapshot={(snap) => {
          if (snap.config.mode === 'quick') {
            saveQuickMatch(snap);
            setSavedQuickMatch(snap);
          } else if (snap.config.mode === 'tournament') {
            saveTournamentMatch(snap);
            setSavedTournamentMatch(snap);
          }
        }}
        onUpdateSettings={updateSettings}
        onComplete={handleMatchComplete}
        onRestart={() => {
          if (matchConfig.mode === 'quick') {
            clearQuickMatch();
            setSavedQuickMatch(null);
          } else if (matchConfig.mode === 'tournament') {
            clearTournamentMatch();
            setSavedTournamentMatch(null);
          }
          setResumingSavedMatch(null);
          setActiveMatchId(createMatchId(matchConfig.mode));
          setMatchKey((k) => k + 1);
        }}
        onExit={() => {
          soundEngine.stopAmbientCrowd();
          if (matchConfig.mode === 'quick') {
            setSavedQuickMatch(loadQuickMatch());
          } else if (matchConfig.mode === 'tournament') {
            setSavedTournamentMatch(loadTournamentMatch());
          }
          setScreen(matchConfig.mode === 'tournament' ? 'TOURNAMENT' : 'MENU');
        }}
      />
    );
  }

  // TOURNAMENT SCREEN (Selection / Dashboard / Points / Fixtures / Knockouts / Champion)
  if (screen === 'TOURNAMENT') {
    return (
      <div className="min-h-[var(--app-height,100dvh)] bg-[#060E1F] text-slate-100">
        <TournamentView
          tournament={savedTournament}
          savedActiveMatch={savedTournamentMatch}
          screenMode={tournamentScreenMode}
          defaultTeamId={playerTeamId}
          defaultDifficulty={settings.difficulty}
          onChangeScreenMode={setTournamentScreenMode}
          onStartTournament={handleStartNewTournament}
          onPlayMatch={handleTournamentMatchStart}
          onContinueMatch={handleContinueTournamentMatch}
          onSimulateMatch={handleSimulateAIFixture}
          onSimulateToNextUserMatch={handleSimulateToNextUserMatch}
          onAbandonSaved={() => {
            clearSavedTournament();
            clearTournamentMatch();
            setSavedTournament(null);
            setSavedTournamentMatch(null);
            if (resumingSavedMatch?.config.mode === 'tournament') {
              setResumingSavedMatch(null);
            }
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
      <div className="min-h-[var(--app-height,100dvh)] bg-[#060E1F] text-slate-100">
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

  if (isMeshyPreview) {
    return (
      <Suspense fallback={<div className="h-[var(--app-height,100dvh)] w-full bg-slate-950 text-white grid place-items-center text-sm">Loading isolated 3D preview...</div>}>
        <MeshyModelPreview />
      </Suspense>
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
        autoToss={autoToss}
        twoInnings={twoInnings}
        fieldPreset={fieldPreset}
        onChangeStadium={setStadiumId}
        onChangePlayerTeam={setPlayerTeamId}
        onChangeOpponentTeam={setOpponentTeamId}
        onChangeOvers={setOvers}
        onChangeStartRole={setStartRole}
        onChangeAutoToss={setAutoToss}
        onChangeTwoInnings={setTwoInnings}
        onChangeFieldPreset={setFieldPreset}
        savedActiveMatch={savedQuickMatch}
        onUpdateSettings={updateSettings}
        onLaunchQuickMatch={launchQuickMatch}
        onResumeQuickMatch={handleResumeQuickMatch}
        onDiscardSavedQuickMatch={handleDiscardSavedQuickMatch}
        onLaunchNets={launchNets}
        onLaunchScenario={launchScenario}
        onOpenTournament={() => setScreen('TOURNAMENT')}
        onOpenSettings={openSettingsModal}
      />

      {/* SETTINGS MODAL */}
      {showSettingsModal && (
        <div
          className="fixed inset-0 z-50 bg-[#040914]/86 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe"
          onClick={(e) => {
            if (e.target !== e.currentTarget) return;
            // Prevent a delayed synthetic click from the opening tap (especially corner icon) from immediately closing the modal.
            if (Date.now() - settingsOpenedAtRef.current < 350) return;
            setShowSettingsModal(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ng-glass-strong ng-sheet-in w-full max-w-md safe-sheet-max overflow-y-auto rounded-3xl border border-[#F5C542]/40 p-5 sm:p-6"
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
                <div className="min-w-0">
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
                <div className="min-w-0">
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

              <div className="py-3.5">
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <div className="text-sm font-semibold text-white">Difficulty</div>
                    <div className="text-[11px] text-slate-400">Timing, bowling speed &amp; fielding</div>
                  </div>
                  <span className="text-[11px] font-mono-num font-bold uppercase text-[#F5C542]">
                    {DIFFICULTY_LABELS[settings.difficulty]}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {DIFFICULTY_ORDER.map((d) => (
                    <button
                      key={d}
                      type="button"
                      {...fastTap(() => updateSettings({ difficulty: d }))}
                      className={`min-h-[42px] px-1.5 rounded-xl text-[11px] font-bold border cursor-pointer transition-colors ${
                        settings.difficulty === d
                          ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                          : 'bg-[#071226] border-white/14 text-slate-300'
                      }`}
                    >
                      {DIFFICULTY_LABELS[d]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between py-3.5 gap-3">
                <div className="min-w-0">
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
                <div className="min-w-0">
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

              <div className="flex items-center justify-between py-3.5 gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">Crowd Ambience</div>
                  <div className="text-[11px] text-slate-400">Live stadium atmosphere</div>
                </div>
                <button
                  type="button"
                  {...fastTap(() => updateSettings({ crowdEnabled: !settings.crowdEnabled }))}
                  className={`px-4 min-h-[42px] min-w-[68px] shrink-0 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                    settings.crowdEnabled
                      ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                      : 'bg-[#071226] border-white/14 text-slate-300'
                  }`}
                >
                  {settings.crowdEnabled ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="flex items-center justify-between py-3.5 gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">Match Cinematics</div>
                  <div className="text-[11px] text-slate-400">Pre-match intros &amp; cutscenes</div>
                </div>
                <button
                  type="button"
                  {...fastTap(() =>
                    updateSettings({ cinematicsEnabled: !(settings.cinematicsEnabled !== false) })
                  )}
                  className={`px-4 min-h-[42px] min-w-[68px] rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                    settings.cinematicsEnabled !== false
                      ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                      : 'bg-[#071226] border-white/14 text-slate-300'
                  }`}
                >
                  {settings.cinematicsEnabled !== false ? 'ON' : 'OFF'}
                </button>
              </div>

              <div className="py-3.5 space-y-2">
                <div>
                  <div className="text-sm font-semibold text-white">3D Graphics Quality</div>
                  <div className="text-[11px] text-slate-400">
                    Lighting, shadows, textures &amp; mobile FPS balance
                  </div>
                </div>
                <div className="grid grid-cols-5 gap-1.5">
                  {([
                    { id: 'auto' as GraphicsQualityPreference, label: 'Auto' },
                    { id: 'low' as GraphicsQualityPreference, label: 'Low' },
                    { id: 'medium' as GraphicsQualityPreference, label: 'Med' },
                    { id: 'high' as GraphicsQualityPreference, label: 'High' },
                    { id: 'ultra' as GraphicsQualityPreference, label: 'Ultra' },
                  ]).map((q) => {
                    const active = (settings.graphicsQuality ?? 'auto') === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        {...fastTap(() => updateSettings({ graphicsQuality: q.id }))}
                        className={`min-h-[42px] rounded-xl text-[11px] font-bold border cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                            : 'bg-[#071226] border-white/14 text-slate-300'
                        }`}
                      >
                        {q.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="py-3.5 space-y-2.5">
                {(() => {
                  const commCfg = resolveCommentaryConfig(settings);
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-white">Commentary Language</div>
                          <div className="text-[11px] text-slate-400">
                            Audio-only broadcast (English / Hindi)
                          </div>
                        </div>
                        <span className="text-[10px] font-mono-num font-bold uppercase text-[#F5C542]">
                          {commCfg.language === 'hi' ? 'हिन्दी' : commCfg.language === 'en' ? 'English' : 'Off'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {COMMENTARY_LANGUAGE_OPTIONS.map((opt) => {
                          const active = commCfg.language === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              {...fastTap(() => updateSettings(buildCommentarySettingsPatch(opt.id)))}
                              className={`min-h-[42px] rounded-xl text-[11px] font-bold border cursor-pointer transition-colors ${
                                active
                                  ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                                  : 'bg-[#071226] border-white/14 text-slate-300'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex items-center gap-2.5 pt-0.5">
                        <span className="w-[96px] text-[10px] font-bold uppercase tracking-wider text-slate-300 shrink-0">
                          Voice Vol
                        </span>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={Math.round(commCfg.volume * 100)}
                          disabled={!commCfg.enabled}
                          onChange={(e) =>
                            updateSettings({ commentaryVolume: Number(e.target.value) / 100 })
                          }
                          className="flex-1 accent-[#F5C542] h-2 disabled:opacity-35"
                        />
                        <span className="w-9 text-right font-mono-num text-[11px] text-slate-300">
                          {Math.round(commCfg.volume * 100)}%
                        </span>
                      </div>
                    </>
                  );
                })()}
              </div>

              <div className="py-3.5 last:pb-0 space-y-2.5">
                <div>
                  <div className="text-sm font-semibold text-white">Stadium Audio Mix</div>
                  <div className="text-[11px] text-slate-400">
                    Independent levels for crowd, PA &amp; music
                  </div>
                </div>
                {([
                  {
                    label: 'Crowd',
                    enabled: settings.crowdEnabled,
                    volume: settings.crowdVolume ?? 0.55,
                    toggle: () => updateSettings({ crowdEnabled: !settings.crowdEnabled }),
                    setVol: (v: number) => updateSettings({ crowdVolume: v }),
                  },
                  {
                    label: 'Stadium PA',
                    enabled: settings.paEnabled !== false,
                    volume: settings.paVolume ?? 0.45,
                    toggle: () => updateSettings({ paEnabled: !(settings.paEnabled !== false) }),
                    setVol: (v: number) => updateSettings({ paVolume: v }),
                  },
                  {
                    label: 'Music',
                    enabled: settings.musicEnabled !== false,
                    volume: settings.musicVolume ?? 0.35,
                    toggle: () => updateSettings({ musicEnabled: !(settings.musicEnabled !== false) }),
                    setVol: (v: number) => updateSettings({ musicVolume: v }),
                  },
                ] as const).map((item) => (
                  <div key={item.label} className="flex items-center gap-2.5">
                    <button
                      type="button"
                      {...fastTap(item.toggle)}
                      className={`w-[96px] min-h-[40px] rounded-xl text-[10px] font-bold uppercase tracking-wider border shrink-0 cursor-pointer transition-colors ${
                        item.enabled
                          ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                          : 'bg-[#071226] border-white/14 text-slate-400'
                      }`}
                    >
                      {item.label}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(item.volume * 100)}
                      disabled={!item.enabled}
                      onChange={(e) => item.setVol(Number(e.target.value) / 100)}
                      className="flex-1 accent-[#F5C542] h-2 disabled:opacity-35"
                    />
                    <span className="w-9 text-right font-mono-num text-[11px] text-slate-300">
                      {Math.round(item.volume * 100)}%
                    </span>
                  </div>
                ))}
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
