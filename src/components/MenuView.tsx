import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  BarChart3,
  Check,
  ChevronsRight,
  Coins,
  Diamond,
  Gamepad2,
  Home,
  LogOut,
  MapPin,
  Play,
  Settings,
  Target,
  Trophy,
  User,
  X,
} from 'lucide-react';
import { HomeHero3D } from './HomeHero3D';
import { PracticeSetupView } from './PracticeSetupView';
import { QuickMatchSetup } from './QuickMatchSetup';
import { SCENARIOS, TEAMS, getStadium, getTeam } from '../game/data';
import { soundEngine } from '../game/audio';
import { fastTap } from '../utils/touchUtils';
import type {
  FieldPresetId,
  InningsRole,
  SavedStats,
  SavedInProgressMatch,
  ScenarioDef,
  SettingsState,
  StadiumId,
} from '../game/types';
import {
  computeMatchResumeDisplay,
  hasMatchMeaningfulProgress,
} from '../game/matchPersistence';

type HomeNavTab = 'home' | 'stats' | 'achievements' | 'more';
type HomeModal = null | 'quick_match' | 'practice' | 'exit';

interface MenuViewProps {
  stats: SavedStats;
  settings: SettingsState;
  stadiumId: StadiumId;
  playerTeamId: string;
  opponentTeamId: string;
  overs: number;
  startRole: InningsRole;
  twoInnings: boolean;
  fieldPreset: FieldPresetId;
  onChangeStadium: (id: StadiumId) => void;
  onChangePlayerTeam: (id: string) => void;
  onChangeOpponentTeam: (id: string) => void;
  onChangeOvers: (ov: number) => void;
  onChangeStartRole: (role: InningsRole) => void;
  onChangeTwoInnings: (v: boolean) => void;
  onChangeFieldPreset: (fp: FieldPresetId) => void;
  savedActiveMatch: SavedInProgressMatch | null;
  onUpdateSettings: (patch: Partial<SettingsState>) => void;
  onLaunchQuickMatch: () => void;
  onResumeQuickMatch: () => void;
  onDiscardSavedQuickMatch: () => void;
  onLaunchNets: (filter: 'mixed' | 'fast' | 'spin', role: InningsRole) => void;
  onLaunchScenario: (sc: ScenarioDef) => void;
  onOpenTournament: () => void;
  onOpenSettings: () => void;
}

interface AchievementDef {
  id: string;
  title: string;
  desc: string;
  current: number;
  target: number;
}

function getPlayerProgress(stats: SavedStats) {
  const xp =
    stats.totalRuns * 2 +
    stats.matchesWon * 60 +
    stats.totalSixes * 15 +
    stats.totalWickets * 25 +
    stats.tournamentsWon * 180 +
    stats.scenariosCompleted.length * 45;
  const level = Math.max(1, Math.floor(xp / 250) + 1);
  const levelXp = xp % 250;
  const progressPct = Math.min(100, Math.round((levelXp / 250) * 100));

  const coins =
    stats.totalRuns * 5 +
    stats.matchesWon * 100 +
    stats.totalFours * 10 +
    stats.totalSixes * 25;
  const diamonds =
    stats.tournamentsWon * 50 +
    stats.scenariosCompleted.length * 15 +
    stats.matchesWon * 5;

  const winRate =
    stats.matchesPlayed > 0
      ? Math.round((stats.matchesWon / stats.matchesPlayed) * 100)
      : 0;

  return { level, levelXp, progressPct, coins, diamonds, winRate };
}

function buildAchievements(stats: SavedStats): AchievementDef[] {
  return [
    {
      id: 'first_match',
      title: 'Crease Debut',
      desc: 'Play your first match',
      current: stats.matchesPlayed,
      target: 1,
    },
    {
      id: 'first_win',
      title: 'Match Winner',
      desc: 'Win 3 matches',
      current: stats.matchesWon,
      target: 3,
    },
    {
      id: 'runs_100',
      title: 'Century Maker',
      desc: 'Score 100 career runs',
      current: stats.totalRuns,
      target: 100,
    },
    {
      id: 'sixes_10',
      title: 'Six Machine',
      desc: 'Hit 10 career sixes',
      current: stats.totalSixes,
      target: 10,
    },
    {
      id: 'wickets_5',
      title: 'Strike Bowler',
      desc: 'Claim 5 wickets',
      current: stats.totalWickets,
      target: 5,
    },
    {
      id: 'scenarios_3',
      title: 'Clutch Finisher',
      desc: 'Clear 3 scenarios',
      current: stats.scenariosCompleted.length,
      target: 3,
    },
    {
      id: 'cup_1',
      title: 'Champion',
      desc: 'Win the Championship Cup',
      current: stats.tournamentsWon,
      target: 1,
    },
  ];
}

function tryNativeExit(): boolean {
  const cap = (window as unknown as {
    Capacitor?: { Plugins?: { App?: { exitApp?: () => void } } };
  }).Capacitor;
  if (cap?.Plugins?.App?.exitApp) {
    try {
      cap.Plugins.App.exitApp();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function MenuView({
  stats,
  settings,
  stadiumId,
  playerTeamId,
  opponentTeamId,
  overs,
  startRole,
  twoInnings,
  fieldPreset,
  onChangeStadium,
  onChangePlayerTeam,
  onChangeOpponentTeam,
  onChangeOvers,
  onChangeStartRole,
  onChangeTwoInnings,
  onChangeFieldPreset,
  savedActiveMatch,
  onUpdateSettings,
  onLaunchQuickMatch,
  onResumeQuickMatch,
  onDiscardSavedQuickMatch,
  onLaunchNets,
  onLaunchScenario,
  onOpenTournament,
  onOpenSettings,
}: MenuViewProps) {
  const [navTab, setNavTab] = useState<HomeNavTab>('home');
  const [modal, setModal] = useState<HomeModal>(null);
  const [exitNotice, setExitNotice] = useState<string | null>(null);
  const [heroReady, setHeroReady] = useState(false);

  const handleHeroReady = useCallback(() => {
    setHeroReady(true);
  }, []);

  useEffect(() => {
    if (heroReady) return;
    const t = window.setTimeout(() => setHeroReady(true), 3200);
    return () => window.clearTimeout(t);
  }, [heroReady]);

  const activeStadium = getStadium(stadiumId);
  const playerTeam = getTeam(playerTeamId);
  const resolvedOpponentId =
    opponentTeamId === playerTeamId
      ? (TEAMS.find((t) => t.id !== playerTeamId)?.id ?? 'aus')
      : opponentTeamId;
  const opponentTeam = getTeam(resolvedOpponentId);
  const progress = useMemo(() => getPlayerProgress(stats), [stats]);
  const achievements = useMemo(() => buildAchievements(stats), [stats]);
  const unlockedCount = useMemo(
    () => achievements.filter((a) => a.current >= a.target).length,
    [achievements]
  );
  const hasSavedQuickMatch = useMemo(
    () =>
      Boolean(
        savedActiveMatch &&
          savedActiveMatch.config.mode === 'quick' &&
          hasMatchMeaningfulProgress(savedActiveMatch)
      ),
    [savedActiveMatch]
  );
  const savedQuickMatchDisplay = useMemo(
    () =>
      hasSavedQuickMatch && savedActiveMatch
        ? computeMatchResumeDisplay(savedActiveMatch)
        : null,
    [hasSavedQuickMatch, savedActiveMatch]
  );

  const handleNavClick = (tab: HomeNavTab) => {
    soundEngine.playClick();
    setModal(null);
    setNavTab(tab);
  };

  const openModal = (m: HomeModal) => {
    soundEngine.playClick();
    setNavTab('home');
    setExitNotice(null);
    setModal(m);
  };

  const handleConfirmExit = () => {
    soundEngine.playClick();
    const exited = tryNativeExit();
    if (!exited) {
      setExitNotice('Use your device Home or Back button to exit the app.');
    }
  };

  const handleSwapTeams = () => {
    soundEngine.playClick();
    const prevPlayer = playerTeamId;
    const prevOpp = resolvedOpponentId;
    onChangePlayerTeam(prevOpp);
    onChangeOpponentTeam(prevPlayer);
  };

  const menuButtons: Array<{
    id: string;
    title: string;
    subtitle: string;
    isPrimary?: boolean;
    className: string;
    iconWrapClass: string;
    chevronClass: string;
    icon: React.ReactNode;
    onClick: () => void;
  }> = [
    {
      id: 'quick_match',
      title: 'Quick Match',
      subtitle: `${playerTeam.short} vs ${opponentTeam.short} · ${overs} Over${overs > 1 ? 's' : ''}`,
      isPrimary: true,
      className:
        'border-[#F5C542] bg-gradient-to-r from-[#2D230C]/92 via-[#1A2034]/90 to-[#0B1730]/88 shadow-[0_8px_26px_rgba(245,197,66,0.24),inset_0_1px_0_rgba(253,224,71,0.42)] hover:brightness-110',
      iconWrapClass:
        'bg-gradient-to-br from-[#FDE047] to-[#D49B1A] text-[#060E1F] shadow-[0_4px_14px_rgba(245,197,66,0.4)]',
      chevronClass: 'text-[#F5C542]',
      icon: <Play className="w-5 h-5 sm:w-5.5 sm:h-5.5 fill-current translate-x-[1px]" />,
      onClick: () => openModal('quick_match'),
    },
    {
      id: 'tournament',
      title: 'Tournament',
      subtitle: 'World Cup & Knockouts',
      className:
        'border-[#F5C542]/38 bg-gradient-to-r from-[#10203E]/90 to-[#071124]/88 shadow-[0_8px_22px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.12)] hover:border-[#F5C542]/70',
      iconWrapClass:
        'bg-[#F5C542]/15 border border-[#F5C542]/40 text-[#F5C542]',
      chevronClass: 'text-[#F5C542]/80',
      icon: <Trophy className="w-5 h-5 sm:w-5.5 sm:h-5.5" />,
      onClick: () => {
        soundEngine.playClick();
        onOpenTournament();
      },
    },
    {
      id: 'practice',
      title: 'Practice Nets',
      subtitle: 'Pace, Spin & Scenarios',
      className:
        'border-white/14 bg-gradient-to-r from-[#0E1C36]/88 to-[#060E1F]/88 shadow-[0_8px_22px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.1)] hover:border-white/30',
      iconWrapClass:
        'bg-white/8 border border-white/16 text-slate-100',
      chevronClass: 'text-slate-300',
      icon: <Target className="w-5 h-5 sm:w-5.5 sm:h-5.5" />,
      onClick: () => openModal('practice'),
    },
    {
      id: 'settings',
      title: 'Settings',
      subtitle: `${settings.controlMode === 'camera' ? 'Camera' : 'Swipe'} · ${settings.handedness}`,
      className:
        'border-white/14 bg-gradient-to-r from-[#0E1C36]/88 to-[#060E1F]/88 shadow-[0_8px_22px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.1)] hover:border-white/30',
      iconWrapClass:
        'bg-white/8 border border-white/16 text-slate-100',
      chevronClass: 'text-slate-300',
      icon: <Settings className="w-5 h-5 sm:w-5.5 sm:h-5.5" />,
      onClick: () => {
        soundEngine.playClick();
        onOpenSettings();
      },
    },
    {
      id: 'exit',
      title: 'Exit Game',
      subtitle: 'Save & Close',
      className:
        'border-white/10 bg-gradient-to-r from-[#1A1320]/84 to-[#070E1B]/86 shadow-[0_6px_18px_rgba(0,0,0,0.38)] hover:border-red-400/45',
      iconWrapClass:
        'bg-red-500/12 border border-red-400/28 text-red-300',
      chevronClass: 'text-slate-400',
      icon: <LogOut className="w-5 h-5" />,
      onClick: () => openModal('exit'),
    },
  ];

  return (
    <div className="relative w-full h-[var(--app-height,100dvh)] overflow-hidden select-none bg-[#060E1F] text-white">
      {/* LIVE 3D STADIUM & EXISTING REAL CRICKET PLAYER MODEL (UNTOUCHED) */}
      <HomeHero3D
        stadiumId={stadiumId}
        fallbackImage={activeStadium.image}
        onReady={handleHeroReady}
      />

      {/* Broadcast navy readability scrims (keeps right-side 3D player crisp & visible) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_75%_65%,rgba(8,20,44,0.04)_0%,rgba(6,14,31,0.34)_56%,rgba(4,9,20,0.72)_100%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-[#050B18]/88 via-[#071329]/45 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-36 bg-gradient-to-t from-[#040914]/92 via-[#060E1F]/44 to-transparent"
      />

      {/* FOREGROUND UI LAYER */}
      <div className="relative z-10 h-full w-full max-w-5xl mx-auto flex flex-col justify-between">
        {/* TOP BROADCAST PROFILE & CURRENCY BAR */}
        <header className="pt-safe-home px-safe-home flex items-start justify-between gap-2 shrink-0">
          <button
            type="button"
            {...fastTap(() => handleNavClick('stats'))}
            className="ng-glass rounded-2xl px-2.5 py-1.5 flex items-center gap-2.5 min-w-0 max-w-[52%] sm:max-w-[232px] text-left cursor-pointer active:scale-[0.98] transition-transform hover:border-[#F5C542]/45"
          >
            <div className="relative w-10 h-10 rounded-xl bg-gradient-to-br from-[#1B2E52] to-[#081226] border border-[#F5C542]/55 flex items-center justify-center shrink-0">
              <User className="w-5 h-5 text-[#F5C542]" />
              <span className="absolute -bottom-1 -right-1 px-1 py-[1px] rounded bg-[#F5C542] text-[#060E1F] text-[9px] font-mono-num font-black leading-none">
                {progress.level}
              </span>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[12px] font-extrabold leading-tight text-white truncate">
                  Captain
                </span>
                <span className="hidden sm:inline text-[10px] font-mono-num text-[#F5C542]">
                  LVL {progress.level}
                </span>
              </div>
              <div className="text-[10px] font-mono-num text-slate-300 leading-tight mt-0.5">
                {stats.matchesWon}W · {progress.winRate}% Win
              </div>
              <div className="mt-1 h-1.5 w-full rounded-full bg-black/55 overflow-hidden border border-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#D49B1A] to-[#FDE047] transition-[width] duration-300"
                  style={{ width: `${Math.max(8, progress.progressPct)}%` }}
                />
              </div>
            </div>
          </button>

          {/* Right cluster: Coins, Diamonds & Settings */}
          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <div className="flex items-center gap-1.5">
              <div
                title="Career Coins earned from runs, fours, sixes & wins"
                className="ng-glass rounded-full h-8 pl-1 pr-2.5 flex items-center gap-1.5 border-[#F5C542]/28"
              >
                <span className="w-6 h-6 rounded-full bg-gradient-to-b from-[#FDE047] to-[#B47D0E] flex items-center justify-center shrink-0">
                  <Coins className="w-3.5 h-3.5 text-[#060E1F]" />
                </span>
                <span className="font-mono-num text-[12px] font-bold text-white">
                  {progress.coins.toLocaleString()}
                </span>
              </div>

              <div
                title="Career Diamonds earned from wins, scenarios & cups"
                className="ng-glass rounded-full h-8 pl-1 pr-2.5 flex items-center gap-1.5 border-white/18"
              >
                <span className="w-6 h-6 rounded-full bg-gradient-to-b from-[#E2E8F0] to-[#64748B] flex items-center justify-center shrink-0">
                  <Diamond className="w-3.5 h-3.5 text-[#060E1F] fill-[#060E1F]/25" />
                </span>
                <span className="font-mono-num text-[12px] font-bold text-white">
                  {progress.diamonds}
                </span>
              </div>
            </div>

            <button
              type="button"
              {...fastTap(() => {
                soundEngine.playClick();
                onOpenSettings();
              })}
              aria-label="Open Settings"
              className="ng-glass w-11 h-11 rounded-xl flex items-center justify-center text-slate-100 hover:border-[#F5C542]/60 hover:text-[#F5C542] active:scale-95 transition-all cursor-pointer"
            >
              <Settings className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* CENTER BROADCAST WORDMARK */}
        <div className="px-4 -mt-1 sm:mt-0 flex flex-col items-center justify-center shrink-0 pointer-events-none">
          <div className="relative flex flex-col items-center ng-fade-up">
            <svg
              viewBox="0 0 320 112"
              className="w-[236px] sm:w-[298px] lg:w-[336px] h-auto drop-shadow-[0_10px_28px_rgba(0,0,0,0.75)]"
              role="img"
              aria-label="NextGen Cricket"
            >
              <defs>
                <linearGradient id="ngSilver" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="56%" stopColor="#E2E8F0" />
                  <stop offset="100%" stopColor="#94A3B8" />
                </linearGradient>
                <linearGradient id="ngGold" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FEF08A" />
                  <stop offset="48%" stopColor="#F5C542" />
                  <stop offset="100%" stopColor="#B47D0E" />
                </linearGradient>
                <linearGradient id="ngNavyPlate" x1="0" y1="0" x2="1" y2="0.4">
                  <stop offset="0%" stopColor="#0E1D3A" stopOpacity="0.92" />
                  <stop offset="60%" stopColor="#081226" stopOpacity="0.9" />
                  <stop offset="100%" stopColor="#050B18" stopOpacity="0.45" />
                </linearGradient>
                <radialGradient id="ngRedBall" cx="35%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="#F87171" />
                  <stop offset="46%" stopColor="#DC2626" />
                  <stop offset="100%" stopColor="#7F1D1D" />
                </radialGradient>
              </defs>

              {/* Obsidian-Navy broadcast crest plate with gold trim */}
              <path
                d="M26 50 L250 22 Q290 22 276 62 L52 96 Q16 94 26 50 Z"
                fill="url(#ngNavyPlate)"
                stroke="#F5C542"
                strokeOpacity="0.72"
                strokeWidth="1.7"
              />
              <path
                d="M236 16 Q296 16 286 58 Q281 74 246 82"
                fill="none"
                stroke="#F5C542"
                strokeWidth="4"
                strokeLinecap="round"
                opacity="0.92"
              />
              <path
                d="M222 12 Q278 10 278 46"
                fill="none"
                stroke="#FEF08A"
                strokeWidth="1.6"
                strokeLinecap="round"
                opacity="0.65"
              />

              {/* Red stitched cricket ball */}
              <circle cx="242" cy="30" r="15.5" fill="url(#ngRedBall)" stroke="#FECACA" strokeWidth="1" />
              <path
                d="M230 22 Q242 29 253 39"
                fill="none"
                stroke="#FFF7ED"
                strokeWidth="1.6"
                strokeDasharray="3 2"
              />
              <path
                d="M233 18 Q245 25 256 35"
                fill="none"
                stroke="#FFF7ED"
                strokeWidth="1.1"
                strokeDasharray="3 2"
              />

              {/* NextGen */}
              <text
                x="130"
                y="49"
                textAnchor="middle"
                fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                fontWeight="800"
                fontStyle="italic"
                fontSize="38"
                fill="url(#ngSilver)"
                stroke="#050B18"
                strokeWidth="5"
                paintOrder="stroke fill"
              >
                NextGen
              </text>

              {/* Cricket */}
              <text
                x="156"
                y="92"
                textAnchor="middle"
                fontFamily="'Plus Jakarta Sans', system-ui, sans-serif"
                fontWeight="800"
                fontStyle="italic"
                fontSize="49"
                fill="url(#ngGold)"
                stroke="#050B18"
                strokeWidth="6"
                paintOrder="stroke fill"
              >
                Cricket
              </text>
            </svg>

            <div className="ng-glass -mt-1.5 px-4 py-1 rounded-full border border-[#F5C542]/40">
              <span className="text-[10px] sm:text-[11px] font-bold tracking-[0.2em] uppercase text-[#F8FAFC] whitespace-nowrap">
                Broadcast Edition
              </span>
            </div>
          </div>
        </div>

        {/* LEFT-ALIGNED BROADCAST MENU STACK (keeps right side clear for live 3D striker) */}
        <main className="px-safe-home flex-1 flex flex-col justify-center min-h-0 py-1 sm:py-3">
          <div className="w-[66%] min-w-[220px] max-w-[336px] flex flex-col gap-2 sm:gap-2.5">
            {/* QUICK MATCH RESUME CARD */}
            {hasSavedQuickMatch && savedQuickMatchDisplay && (
              <div className="rounded-2xl border-2 border-[#F5C542] bg-gradient-to-r from-[#2F2107]/95 via-[#181D33]/95 to-[#0A1428]/95 p-3 shadow-[0_10px_28px_rgba(245,197,66,0.35)] relative overflow-hidden">
                <div className="flex items-center justify-between gap-1.5 mb-1.5">
                  <span className="flex items-center gap-1.5 text-[9.5px] font-mono-num font-bold uppercase tracking-wider text-[#F5C542]">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                    Match In Progress
                  </span>
                  <button
                    type="button"
                    {...fastTap(onDiscardSavedQuickMatch)}
                    className="text-[9.5px] font-mono-num text-slate-400 hover:text-red-400 cursor-pointer"
                  >
                    Discard
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[13px] font-extrabold text-white truncate">
                      {savedQuickMatchDisplay.teamAShort} vs {savedQuickMatchDisplay.teamBShort}
                    </div>
                    <div className="text-[11px] font-mono-num text-[#FDE047] font-bold">
                      {savedQuickMatchDisplay.summaryLine}
                    </div>
                  </div>
                  <button
                    type="button"
                    {...fastTap(onResumeQuickMatch)}
                    className="ng-gold-cta px-3 py-2 rounded-xl font-extrabold text-xs uppercase cursor-pointer active:scale-95 transition-transform shrink-0"
                  >
                    Resume
                  </button>
                </div>
              </div>
            )}

            {menuButtons.map((btn) => (
              <button
                key={btn.id}
                type="button"
                {...fastTap(btn.onClick)}
                className={`ng-menu-btn group w-full rounded-2xl border px-3 sm:px-3.5 py-2 sm:py-2.5 min-h-[54px] sm:min-h-[60px] flex items-center justify-between gap-2 text-left cursor-pointer ${btn.className}`}
              >
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 relative z-10">
                  <div
                    className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 ${btn.iconWrapClass}`}
                  >
                    {btn.icon}
                  </div>
                  <div className="min-w-0">
                    <div
                      className={`text-[15px] sm:text-[17px] font-extrabold leading-[1.1] tracking-tight truncate ${
                        btn.isPrimary ? 'text-[#FEF08A]' : 'text-white'
                      }`}
                    >
                      {btn.title}
                    </div>
                    <div className="text-[10px] sm:text-[11px] font-medium text-slate-300 leading-tight truncate mt-0.5">
                      {btn.subtitle}
                    </div>
                  </div>
                </div>
                <ChevronsRight
                  className={`relative z-10 w-5 h-5 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 ${btn.chevronClass}`}
                />
              </button>
            ))}
          </div>

          {/* Active Venue Strip (compact broadcast footer card on taller screens) */}
          <div className="hidden [@media(min-height:680px)]:flex items-center gap-2.5 mt-4 w-fit max-w-[66%] ng-glass rounded-xl px-3 py-1.5 border-[#F5C542]/28">
            <MapPin className="w-3.5 h-3.5 text-[#F5C542] shrink-0" />
            <div className="min-w-0">
              <div className="text-[11px] font-bold text-white leading-tight truncate">
                {activeStadium.name}
              </div>
              <div className="text-[10px] text-slate-400 leading-tight truncate">
                {activeStadium.city} · {activeStadium.pitchLabel}
              </div>
            </div>
          </div>
        </main>

        {/* BOTTOM BROADCAST NAVIGATION DOCK */}
        <nav aria-label="Home Navigation" className="pb-safe-home px-safe-home shrink-0">
          <div className="ng-glass-strong rounded-t-2xl sm:rounded-2xl max-w-2xl mx-auto px-1.5 py-1 grid grid-cols-4 items-center divide-x divide-white/10">
            {(
              [
                { id: 'home' as const, label: 'Home', icon: Home },
                { id: 'stats' as const, label: 'Stats', icon: BarChart3 },
                { id: 'achievements' as const, label: 'Rewards', icon: Trophy },
                { id: 'more' as const, label: 'Scenarios', icon: Gamepad2 },
              ]
            ).map((item) => {
              const Icon = item.icon;
              const active = navTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  {...fastTap(() => handleNavClick(item.id))}
                  className={`relative min-h-[50px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors cursor-pointer ${
                    active ? 'text-[#F5C542]' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 left-1/2 -translate-x-1/2 w-10 h-[2.5px] rounded-b-full bg-[#F5C542] shadow-[0_0_10px_rgba(245,197,66,0.75)]"
                    />
                  )}
                  <Icon className="w-5 h-5" />
                  <span className="text-[10px] sm:text-[11px] font-bold tracking-tight whitespace-nowrap">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* QUICK MATCH: INTERACTIVE TEAM SELECTION & MATCH PREVIEW */}
      {modal === 'quick_match' && (
        <QuickMatchSetup
          settings={settings}
          stadiumId={stadiumId}
          playerTeamId={playerTeamId}
          opponentTeamId={opponentTeamId}
          overs={overs}
          startRole={startRole}
          twoInnings={twoInnings}
          fieldPreset={fieldPreset}
          savedMatch={hasSavedQuickMatch ? savedActiveMatch : null}
          onResumeSavedMatch={() => {
            setModal(null);
            onResumeQuickMatch();
          }}
          onChangeStadium={onChangeStadium}
          onChangePlayerTeam={onChangePlayerTeam}
          onChangeOpponentTeam={onChangeOpponentTeam}
          onChangeOvers={onChangeOvers}
          onChangeStartRole={onChangeStartRole}
          onChangeTwoInnings={onChangeTwoInnings}
          onChangeFieldPreset={onChangeFieldPreset}
          onUpdateSettings={onUpdateSettings}
          onSwapTeams={handleSwapTeams}
          onStartMatch={() => {
            setModal(null);
            onLaunchQuickMatch();
          }}
          onClose={() => setModal(null)}
        />
      )}

      {/* PRACTICE MODE: DEDICATED ACADEMY SETUP SCREEN */}
      {modal === 'practice' && (
        <PracticeSetupView
          scenariosCompletedCount={stats.scenariosCompleted.length}
          onStartPractice={(filter, role) => {
            setModal(null);
            onLaunchNets(filter, role);
          }}
          onBrowseScenarios={() => {
            setModal(null);
            setNavTab('more');
          }}
          onClose={() => setModal(null)}
        />
      )}

      {/* EXIT CONFIRMATION SHEET */}
      {modal === 'exit' && (
        <div
          className="fixed inset-0 z-50 bg-[#040914]/86 flex items-center justify-center pt-safe pb-safe px-safe"
          onClick={() => setModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ng-glass-strong ng-sheet-in w-full max-w-xs rounded-3xl p-5 border border-white/18 text-center"
          >
            <div className="w-12 h-12 mx-auto rounded-2xl bg-red-500/15 border border-red-400/40 flex items-center justify-center mb-3">
              <LogOut className="w-6 h-6 text-red-300" />
            </div>
            <h2 className="font-display text-3xl text-white leading-none">Exit Game?</h2>
            <p className="text-xs text-slate-300 mt-2 leading-relaxed">
              {exitNotice ?? 'Your stats, tournament progress, and settings are saved automatically.'}
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                {...fastTap(() => setModal(null))}
                className="min-h-[46px] rounded-xl bg-white/10 border border-white/18 text-xs font-bold text-white cursor-pointer"
              >
                Stay
              </button>
              <button
                type="button"
                {...fastTap(handleConfirmExit)}
                className="min-h-[46px] rounded-xl bg-red-600 border border-red-400/60 text-xs font-bold text-white cursor-pointer"
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BOTTOM NAV: PLAYER PROFILE & CAREER STATS */}
      {navTab === 'stats' && (
        <div
          className="fixed inset-0 z-40 bg-[#040914]/86 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe"
          onClick={() => setNavTab('home')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ng-glass-strong ng-sheet-in w-full max-w-md max-h-[calc(var(--app-height,100dvh)-2.5rem)] overflow-y-auto rounded-3xl p-5 border border-[#F5C542]/38"
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <div className="text-[10px] font-mono-num uppercase tracking-[0.18em] text-[#F5C542]">
                  Player Profile
                </div>
                <h2 className="font-display text-3xl text-white leading-none mt-0.5">
                  Career Statistics
                </h2>
              </div>
              <button
                type="button"
                {...fastTap(() => setNavTab('home'))}
                aria-label="Close Stats"
                className="w-11 h-11 rounded-xl bg-white/8 border border-white/12 flex items-center justify-center text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Profile Hero Strip */}
            <div className="rounded-2xl border border-[#F5C542]/28 bg-gradient-to-r from-[#10203E] to-[#081226] p-4 mb-4 flex items-center gap-3.5">
              <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#FDE047] to-[#D49B1A] text-[#060E1F] flex flex-col items-center justify-center shrink-0 shadow-lg">
                <span className="text-[9px] font-mono-num font-bold uppercase leading-none">LVL</span>
                <span className="font-display text-3xl leading-none mt-0.5">{progress.level}</span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-white truncate">Team Captain</span>
                  <span className="text-[11px] font-mono-num text-[#F5C542]">
                    {progress.winRate}% WIN
                  </span>
                </div>
                <div className="mt-2 h-2 w-full rounded-full bg-black/50 overflow-hidden border border-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#D49B1A] to-[#FDE047]"
                    style={{ width: `${Math.max(8, progress.progressPct)}%` }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono-num text-slate-300">
                  <span>{progress.levelXp} / 250 XP</span>
                  <span>
                    {progress.coins.toLocaleString()} Coins · {progress.diamonds} Gems
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[
                { label: 'Matches', value: stats.matchesPlayed },
                { label: 'Wins', value: stats.matchesWon, accent: 'text-emerald-300' },
                { label: 'High Score', value: stats.highScore, accent: 'text-[#F5C542]' },
                { label: 'Total Runs', value: stats.totalRuns.toLocaleString() },
                { label: 'Sixes', value: stats.totalSixes, accent: 'text-[#F5C542]' },
                { label: 'Fours', value: stats.totalFours },
                { label: 'Wickets', value: stats.totalWickets },
                {
                  label: 'Best Six',
                  value: stats.longestSixM > 0 ? `${stats.longestSixM}m` : '—',
                },
                { label: 'Cups Won', value: stats.tournamentsWon, accent: 'text-[#F5C542]' },
              ].map((s) => (
                <div
                  key={s.label}
                  className="rounded-2xl bg-[#071226] border border-white/10 p-3 text-center"
                >
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 truncate">
                    {s.label}
                  </div>
                  <div
                    className={`font-display text-3xl tabular-nums mt-1 leading-none ${
                      s.accent ?? 'text-white'
                    }`}
                  >
                    {s.value}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* BOTTOM NAV: ACHIEVEMENTS PANEL */}
      {navTab === 'achievements' && (
        <div
          className="fixed inset-0 z-40 bg-[#040914]/86 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe"
          onClick={() => setNavTab('home')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ng-glass-strong ng-sheet-in w-full max-w-md max-h-[calc(var(--app-height,100dvh)-2.5rem)] overflow-y-auto rounded-3xl p-5 border border-[#F5C542]/38"
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <div className="text-[10px] font-mono-num uppercase tracking-[0.18em] text-[#F5C542]">
                  {unlockedCount} / {achievements.length} Unlocked
                </div>
                <h2 className="font-display text-3xl text-white leading-none mt-0.5">
                  Achievements
                </h2>
              </div>
              <button
                type="button"
                {...fastTap(() => setNavTab('home'))}
                aria-label="Close Achievements"
                className="w-11 h-11 rounded-xl bg-white/8 border border-white/12 flex items-center justify-center text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5">
              {achievements.map((a) => {
                const done = a.current >= a.target;
                const pct = Math.min(100, Math.round((a.current / a.target) * 100));
                return (
                  <div
                    key={a.id}
                    className={`rounded-2xl border p-3.5 ${
                      done
                        ? 'bg-gradient-to-r from-[#241E0D] to-[#0B1730] border-[#F5C542]/55'
                        : 'bg-[#071226] border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            done
                              ? 'bg-[#F5C542] text-[#060E1F]'
                              : 'bg-white/6 border border-white/10 text-slate-400'
                          }`}
                        >
                          <Award className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-white truncate">
                            {a.title}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate">{a.desc}</div>
                        </div>
                      </div>
                      <div className="text-[11px] font-mono-num font-bold shrink-0">
                        {done ? (
                          <span className="inline-flex items-center gap-1 text-[#F5C542]">
                            <Check className="w-3.5 h-3.5 stroke-[3]" /> Done
                          </span>
                        ) : (
                          <span className="text-slate-300">
                            {a.current}/{a.target}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-2.5 h-1.5 w-full rounded-full bg-black/45 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          done ? 'bg-[#F5C542]' : 'bg-white/45'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* BOTTOM NAV: MATCH SCENARIOS */}
      {navTab === 'more' && (
        <div
          className="fixed inset-0 z-40 bg-[#040914]/86 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe"
          onClick={() => setNavTab('home')}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="ng-glass-strong ng-sheet-in w-full max-w-lg max-h-[calc(var(--app-height,100dvh)-2.5rem)] overflow-y-auto rounded-3xl p-5 border border-[#F5C542]/38"
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <div className="text-[10px] font-mono-num uppercase tracking-[0.18em] text-[#F5C542]">
                  {stats.scenariosCompleted.length} / {SCENARIOS.length} Cleared
                </div>
                <h2 className="font-display text-3xl text-white leading-none mt-0.5">
                  Match Scenarios
                </h2>
              </div>
              <button
                type="button"
                {...fastTap(() => setNavTab('home'))}
                aria-label="Close Scenarios"
                className="w-11 h-11 rounded-xl bg-white/8 border border-white/12 flex items-center justify-center text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {SCENARIOS.map((sc) => {
                const st = getStadium(sc.stadiumId);
                const done = stats.scenariosCompleted.includes(sc.id);
                return (
                  <button
                    key={sc.id}
                    type="button"
                    {...fastTap(() => {
                      setNavTab('home');
                      onLaunchScenario(sc);
                    })}
                    className={`rounded-2xl border bg-[#071226] overflow-hidden text-left transition-colors cursor-pointer flex flex-col ${
                      done
                        ? 'border-[#F5C542]/55 hover:border-[#F5C542]'
                        : 'border-white/14 hover:border-[#F5C542]/65'
                    }`}
                  >
                    <div className="relative h-24 bg-[#081226]">
                      <img
                        src={st.image}
                        alt={st.city}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071226] via-[#071226]/35 to-transparent" />
                      <div className="absolute bottom-2 left-3 right-3 flex items-center justify-between text-[10px] text-slate-200">
                        <span className="font-semibold">
                          {st.city} · {sc.difficultyLabel}
                        </span>
                        {done && (
                          <span className="inline-flex items-center gap-0.5 text-[#F5C542] font-bold">
                            <Check className="w-3 h-3 stroke-[3]" /> Cleared
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="p-3 flex-1 flex flex-col justify-between">
                      <div className="text-xs font-extrabold text-white leading-snug">
                        {sc.title}
                      </div>
                      <div className="text-[10.5px] font-mono-num text-[#F5C542] mt-1.5">
                        {sc.role === 'batting'
                          ? `Chase ${sc.targetRuns}`
                          : `Defend ${sc.targetRuns - 1}`}{' '}
                        · {sc.ballsRemaining} balls
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* UNIFIED BROADCAST LOADING COVER */}
      <div
        aria-hidden={heroReady}
        className={`fixed inset-0 z-[60] bg-[#060E1F] px-6 flex flex-col items-center justify-center text-center transition-opacity duration-300 ease-out ${
          heroReady ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        <img
          src="/icons/nextgen-icon-192.png"
          alt="NextGen Cricket"
          className="w-24 h-24 sm:w-28 sm:h-28 rounded-[24px] shadow-[0_14px_34px_rgba(0,0,0,0.65)] border border-[#F5C542]/45 mb-5 object-cover"
        />
        <div className="w-full max-w-xs text-center font-sans font-extrabold text-2xl sm:text-3xl tracking-tight text-white leading-none whitespace-nowrap">
          NEXTGEN <span className="text-[#F5C542]">CRICKET</span>
        </div>
        <div className="mt-4 w-48 max-w-[70vw] h-1.5 rounded-full bg-white/12 overflow-hidden">
          <div className="ng-load-bar h-full w-1/2 rounded-full bg-gradient-to-r from-[#B47D0E] via-[#F5C542] to-[#FEF08A]" />
        </div>
        <div className="mt-3 w-full max-w-xs text-center font-sans text-[11px] font-semibold tracking-[0.18em] uppercase text-slate-300">
          Loading Stadium &amp; Players
        </div>
      </div>
    </div>
  );
}
