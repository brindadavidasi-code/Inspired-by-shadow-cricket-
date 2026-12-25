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
  Play,
  Settings,
  Target,
  Trophy,
  User,
  X,
} from 'lucide-react';
import { HomeHero3D } from './HomeHero3D';
import { FIELD_PRESETS, SCENARIOS, STADIUMS, TEAMS, getStadium } from '../game/data';
import { soundEngine } from '../game/audio';
import { fastTap } from '../utils/touchUtils';
import type {
  ControlMode,
  Difficulty,
  FieldPresetId,
  InningsRole,
  SavedStats,
  ScenarioDef,
  SettingsState,
  StadiumId,
} from '../game/types';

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
  onUpdateSettings: (patch: Partial<SettingsState>) => void;
  onLaunchQuickMatch: () => void;
  onLaunchNets: (filter: 'mixed' | 'fast' | 'spin') => void;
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

  // Derived purely from real career stats (no separate currency backend)
  const coins =
    stats.totalRuns * 5 +
    stats.matchesWon * 100 +
    stats.totalFours * 10 +
    stats.totalSixes * 25;
  const diamonds =
    stats.tournamentsWon * 50 +
    stats.scenariosCompleted.length * 15 +
    stats.matchesWon * 5;

  return { level, progressPct, coins, diamonds };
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
  onUpdateSettings,
  onLaunchQuickMatch,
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
  const progress = useMemo(() => getPlayerProgress(stats), [stats]);
  const achievements = useMemo(() => buildAchievements(stats), [stats]);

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

  const menuButtons: Array<{
    id: string;
    title: string;
    subtitle: string;
    className: string;
    iconBg: string;
    chevronClass: string;
    icon: React.ReactNode;
    onClick: () => void;
  }> = [
    {
      id: 'quick_match',
      title: 'Quick Match',
      subtitle: 'Jump into the action!',
      className:
        'border-[#FACC15]/85 bg-gradient-to-r from-[#854D0E]/58 via-[#4B3610]/50 to-[#14233F]/52 shadow-[0_6px_22px_rgba(250,204,21,0.28),inset_0_1px_0_rgba(255,244,179,0.5)] hover:brightness-110',
      iconBg: 'text-[#FEF08A] drop-shadow-[0_0_8px_rgba(250,204,21,0.55)]',
      chevronClass: 'text-[#FDE047]',
      icon: (
        <svg viewBox="0 0 40 40" className="w-8 h-8 sm:w-9 sm:h-9" fill="currentColor" aria-hidden="true">
          <path d="M27.5 6.5a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 0 1 6.4 0ZM12.8 10.6l9.6 3.3 5.2-3.7 2.2 2.4-5.7 5.2-2.6 8.3 5.3 7.8-3.4 2.1-5.9-7.9-5.8 7.9-3.1-2 5.4-8.4 2.2-7.1-4.8-2.4-7.8 4.4-1.5-2.6 10.7-7.3Z" />
          <path d="M8.5 29.8l12.2-8.8 1.5 2L10 31.8z" opacity="0.9" />
        </svg>
      ),
      onClick: () => openModal('quick_match'),
    },
    {
      id: 'tournament',
      title: 'Tournament',
      subtitle: 'Win the Championship!',
      className:
        'border-[#38BDF8]/85 bg-gradient-to-r from-[#0369A1]/62 via-[#0C4A6E]/52 to-[#0F2A56]/55 shadow-[0_6px_22px_rgba(56,189,248,0.28),inset_0_1px_0_rgba(186,230,253,0.48)] hover:brightness-110',
      iconBg: 'text-[#FACC15] drop-shadow-[0_0_8px_rgba(250,204,21,0.5)]',
      chevronClass: 'text-[#7DD3FC]',
      icon: <Trophy className="w-7 h-7 sm:w-8 sm:h-8 stroke-[2.2]" />,
      onClick: () => {
        soundEngine.playClick();
        onOpenTournament();
      },
    },
    {
      id: 'practice',
      title: 'Practice Mode',
      subtitle: 'Improve Your Skills!',
      className:
        'border-[#C084FC]/85 bg-gradient-to-r from-[#6B21A8]/62 via-[#4C1D95]/54 to-[#1E1B4B]/56 shadow-[0_6px_22px_rgba(168,85,247,0.28),inset_0_1px_0_rgba(233,213,255,0.46)] hover:brightness-110',
      iconBg: 'text-[#F3E8FF] drop-shadow-[0_0_8px_rgba(192,132,252,0.55)]',
      chevronClass: 'text-[#D8B4FE]',
      icon: <Target className="w-7 h-7 sm:w-8 sm:h-8 stroke-[2.1]" />,
      onClick: () => openModal('practice'),
    },
    {
      id: 'settings',
      title: 'Settings',
      subtitle: 'Customize Your Game',
      className:
        'border-[#34D399]/80 bg-gradient-to-r from-[#047857]/60 via-[#065F46]/52 to-[#0A2E36]/55 shadow-[0_6px_22px_rgba(16,185,129,0.26),inset_0_1px_0_rgba(167,243,208,0.45)] hover:brightness-110',
      iconBg: 'text-[#ECFDF5] drop-shadow-[0_0_8px_rgba(52,211,153,0.45)]',
      chevronClass: 'text-[#6EE7B7]',
      icon: <Settings className="w-7 h-7 sm:w-8 sm:h-8 stroke-[2.1]" />,
      onClick: () => {
        soundEngine.playClick();
        onOpenSettings();
      },
    },
    {
      id: 'exit',
      title: 'Exit',
      subtitle: 'Good Bye!',
      className:
        'border-[#F87171]/80 bg-gradient-to-r from-[#991B1B]/60 via-[#7F1D1D]/52 to-[#2B1220]/56 shadow-[0_6px_22px_rgba(239,68,68,0.26),inset_0_1px_0_rgba(254,202,202,0.44)] hover:brightness-110',
      iconBg: 'text-[#FEE2E2] drop-shadow-[0_0_8px_rgba(248,113,113,0.45)]',
      chevronClass: 'text-[#FCA5A5]',
      icon: <LogOut className="w-7 h-7 sm:w-8 sm:h-8 stroke-[2.1]" />,
      onClick: () => openModal('exit'),
    },
  ];

  return (
    <div className="relative w-full h-[var(--app-height,100dvh)] overflow-hidden select-none bg-[#061B49] text-white">
      {/* LIVE 3D STADIUM & EXISTING REAL CRICKET PLAYER MODEL */}
      <HomeHero3D
        stadiumId={stadiumId}
        fallbackImage={activeStadium.image}
        onReady={handleHeroReady}
      />

      {/* Subtle readability gradient scrim (keeps right-side 3D player crisp) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_74%_68%,rgba(16,80,45,0.06)_0%,rgba(6,22,58,0.22)_58%,rgba(3,10,28,0.58)_100%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-[#041236]/75 via-[#072159]/35 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[#030D24]/82 via-[#041638]/32 to-transparent"
      />

      {/* FOREGROUND UI LAYER (Android notch/cutout & gesture bar safe) */}
      <div className="relative z-10 h-full w-full max-w-5xl mx-auto flex flex-col justify-between">
        {/* TOP UI BAR */}
        <header className="pt-safe-home px-safe-home flex items-start justify-between gap-2 shrink-0">
          {/* Player Profile + Level */}
          <button
            type="button"
            {...fastTap(() => handleNavClick('stats'))}
            className="ng-glass rounded-2xl px-2.5 py-1.5 flex items-center gap-2.5 min-w-0 max-w-[46%] sm:max-w-[210px] text-left cursor-pointer active:scale-[0.98] transition-transform"
          >
            <div className="w-9 h-9 rounded-full bg-gradient-to-b from-[#E2E8F0] to-[#94A3B8] border border-white/60 flex items-center justify-center shrink-0 shadow-inner">
              <User className="w-5 h-5 text-[#1E3A8A]" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-bold leading-tight text-white truncate">Player</div>
              <div className="text-[10px] font-semibold text-[#FACC15] leading-tight tabular-nums">
                Level {progress.level}
              </div>
              <div className="mt-1 h-1.5 w-full rounded-full bg-[#06132E]/85 overflow-hidden border border-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#F59E0B] to-[#FDE047] transition-[width] duration-300"
                  style={{ width: `${Math.max(8, progress.progressPct)}%` }}
                />
              </div>
            </div>
          </button>

          {/* Right cluster: Coins, Diamonds & Settings icon */}
          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <div className="flex items-center gap-1.5">
              <div
                title="Career Coins earned from runs, fours, sixes & wins"
                className="ng-glass rounded-full h-8 pl-1 pr-1.5 flex items-center gap-1.5"
              >
                <span className="w-6 h-6 rounded-full bg-gradient-to-b from-[#FDE047] to-[#D97706] flex items-center justify-center shadow-[0_0_8px_rgba(250,204,21,0.45)]">
                  <Coins className="w-3.5 h-3.5 text-[#451A03]" />
                </span>
                <span className="font-mono-num text-[12px] font-bold text-white min-w-[1.25rem] text-center">
                  {progress.coins}
                </span>
              </div>

              <div
                title="Career Diamonds earned from wins, scenarios & cups"
                className="ng-glass rounded-full h-8 pl-1 pr-1.5 flex items-center gap-1.5"
              >
                <span className="w-6 h-6 rounded-full bg-gradient-to-b from-[#67E8F9] to-[#0284C7] flex items-center justify-center shadow-[0_0_8px_rgba(56,189,248,0.45)]">
                  <Diamond className="w-3.5 h-3.5 text-white fill-white/80" />
                </span>
                <span className="font-mono-num text-[12px] font-bold text-white min-w-[1.25rem] text-center">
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
              className="ng-glass w-10 h-10 rounded-xl flex items-center justify-center text-white hover:border-[#38BDF8]/70 active:scale-95 transition-all cursor-pointer"
            >
              <Settings className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* CENTER LOGO & TAGLINE */}
        <div className="px-4 -mt-1 sm:mt-0 flex flex-col items-center justify-center shrink-0 pointer-events-none">
          <div className="relative flex flex-col items-center">
            {/* Golden ball swoosh graphic mirroring NextGen Cricket brand reference */}
            <svg
              viewBox="0 0 320 112"
              className="w-[238px] sm:w-[300px] lg:w-[340px] h-auto drop-shadow-[0_8px_22px_rgba(0,0,0,0.65)]"
              role="img"
              aria-label="NextGen Cricket"
            >
              <defs>
                <linearGradient id="ngSilver" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FFFFFF" />
                  <stop offset="52%" stopColor="#E2E8F0" />
                  <stop offset="100%" stopColor="#94A3B8" />
                </linearGradient>
                <linearGradient id="ngGold" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#FEF08A" />
                  <stop offset="48%" stopColor="#FACC15" />
                  <stop offset="100%" stopColor="#EA580C" />
                </linearGradient>
                <linearGradient id="ngBluePlate" x1="0" y1="0" x2="1" y2="0.4">
                  <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.65" />
                  <stop offset="55%" stopColor="#1D4ED8" stopOpacity="0.72" />
                  <stop offset="100%" stopColor="#0284C7" stopOpacity="0.18" />
                </linearGradient>
                <radialGradient id="ngRedBall" cx="35%" cy="30%" r="70%">
                  <stop offset="0%" stopColor="#FF6B6B" />
                  <stop offset="45%" stopColor="#DC2626" />
                  <stop offset="100%" stopColor="#7F1D1D" />
                </radialGradient>
              </defs>

              {/* Translucent blue emblem backing & golden speed arcs */}
              <path
                d="M28 50 L248 22 Q290 22 276 62 L52 96 Q16 94 28 50 Z"
                fill="url(#ngBluePlate)"
                stroke="#38BDF8"
                strokeOpacity="0.75"
                strokeWidth="1.5"
              />
              <path
                d="M236 16 Q296 16 286 58 Q281 74 246 82"
                fill="none"
                stroke="#FACC15"
                strokeWidth="4.5"
                strokeLinecap="round"
                opacity="0.92"
              />
              <path
                d="M222 12 Q278 10 278 46"
                fill="none"
                stroke="#FEF08A"
                strokeWidth="2"
                strokeLinecap="round"
                opacity="0.75"
              />

              {/* Red stitched cricket ball */}
              <circle cx="242" cy="30" r="16" fill="url(#ngRedBall)" stroke="#FECACA" strokeWidth="1" />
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
                strokeWidth="1.2"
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
                stroke="#0B1F4F"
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
                stroke="#431407"
                strokeWidth="6"
                paintOrder="stroke fill"
              >
                Cricket
              </text>
            </svg>

            {/* Tagline directly below logo */}
            <div className="ng-glass -mt-1.5 px-4 py-1 rounded-full border border-[#7DD3FC]/45 shadow-[0_4px_14px_rgba(2,132,199,0.3)]">
              <span className="text-[11px] sm:text-xs font-bold tracking-[0.06em] text-[#F0F9FF] whitespace-nowrap">
                Play &bull; Compete &bull; Enjoy
              </span>
            </div>
          </div>
        </div>

        {/* MAIN LEFT-ALIGNED GLASS MENU STACK (leaves right side clear for real 3D player) */}
        <main className="px-safe-home flex-1 flex flex-col justify-center min-h-0 py-1 sm:py-3">
          <div className="w-[64%] min-w-[214px] max-w-[330px] flex flex-col gap-2 sm:gap-2.5">
            {menuButtons.map((btn) => (
              <button
                key={btn.id}
                type="button"
                {...fastTap(btn.onClick)}
                className={`ng-menu-btn group w-full rounded-[18px] sm:rounded-[20px] border px-3 sm:px-4 py-2 sm:py-2.5 min-h-[52px] sm:min-h-[60px] flex items-center justify-between gap-2 text-left cursor-pointer ${btn.className}`}
              >
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 relative z-10">
                  <div className={`w-8 sm:w-9 flex items-center justify-center shrink-0 ${btn.iconBg}`}>
                    {btn.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[15px] sm:text-[18px] font-extrabold leading-[1.1] tracking-tight text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] truncate">
                      {btn.title}
                    </div>
                    <div className="text-[10px] sm:text-[11.5px] font-semibold italic text-white/88 leading-tight truncate mt-0.5">
                      {btn.subtitle}
                    </div>
                  </div>
                </div>
                <ChevronsRight
                  className={`relative z-10 w-5 h-5 sm:w-6 sm:h-6 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5 ${btn.chevronClass}`}
                />
              </button>
            ))}
          </div>

          {/* Bottom-left angled tagline accent (hidden on very short heights so nothing crowds) */}
          <div className="hidden [@media(min-height:660px)]:block mt-3.5 sm:mt-5 w-fit max-w-[66%] -rotate-2">
            <div className="ng-glass rounded-xl px-3.5 py-1.5 border-[#38BDF8]/40 bg-gradient-to-r from-[#0C4A6E]/75 to-[#0A2552]/40">
              <div className="text-[12px] sm:text-[15px] font-extrabold italic leading-tight text-white drop-shadow">
                The Ultimate
              </div>
              <div className="text-[13px] sm:text-[16px] font-extrabold italic leading-tight text-[#FACC15] drop-shadow">
                Cricket Experience!
              </div>
              <div className="mt-1 h-[2px] w-full rounded-full bg-gradient-to-r from-[#FACC15] to-transparent" />
            </div>
          </div>
        </main>

        {/* BOTTOM GLASSMORPHISM NAVIGATION BAR (Android gesture bar safe) */}
        <nav
          aria-label="Home Navigation"
          className="pb-safe-home px-safe-home shrink-0"
        >
          <div className="ng-glass-strong rounded-t-2xl sm:rounded-2xl max-w-2xl mx-auto px-1.5 py-1 grid grid-cols-4 items-center divide-x divide-white/15">
            {(
              [
                { id: 'home' as const, label: 'Home', icon: Home },
                { id: 'stats' as const, label: 'Stats', icon: BarChart3 },
                { id: 'achievements' as const, label: 'Achievements', icon: Trophy },
                { id: 'more' as const, label: 'More Games', icon: Gamepad2 },
              ]
            ).map((item) => {
              const Icon = item.icon;
              const active = navTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  {...fastTap(() => handleNavClick(item.id))}
                  className={`relative min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors cursor-pointer ${
                    active ? 'text-[#FACC15]' : 'text-slate-200/85 hover:text-white'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 left-1/2 -translate-x-1/2 w-10 h-[3px] rounded-t-full bg-[#FACC15] shadow-[0_0_10px_#FACC15]"
                    />
                  )}
                  <Icon className={`w-5 h-5 ${active ? 'drop-shadow-[0_0_8px_rgba(250,204,21,0.65)]' : ''}`} />
                  <span className="text-[10px] sm:text-[11px] font-bold tracking-tight whitespace-nowrap">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* QUICK MATCH SETUP SHEET */}
      {modal === 'quick_match' && (
        <div className="fixed inset-0 z-50 bg-[#030A1C]/82 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe">
          <div className="ng-glass-strong w-full max-w-md max-h-[calc(var(--app-height,100dvh)-2rem)] overflow-y-auto rounded-3xl p-5 border border-[#FACC15]/45">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-display text-3xl text-white leading-none">Quick Match</h2>
                <p className="text-xs text-[#FDE047] mt-1">{activeStadium.city} · {activeStadium.name}</p>
              </div>
              <button
                type="button"
                {...fastTap(() => setModal(null))}
                aria-label="Close"
                className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-slate-200 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              {/* Stadium selector */}
              <div>
                <div className="text-slate-300 font-semibold mb-1.5">Stadium</div>
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {STADIUMS.map((st) => {
                    const selected = st.id === stadiumId;
                    return (
                      <button
                        key={st.id}
                        type="button"
                        {...fastTap(() => {
                          soundEngine.playClick();
                          onChangeStadium(st.id);
                        })}
                        className={`shrink-0 px-3.5 py-2.5 min-h-[40px] rounded-xl border font-semibold transition-all cursor-pointer ${
                          selected
                            ? 'bg-[#FACC15] border-[#FACC15] text-[#090F1B]'
                            : 'bg-[#091834]/85 border-white/15 text-slate-200'
                        }`}
                      >
                        {st.city}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Teams */}
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-slate-300 font-semibold block mb-1">Your Team</span>
                  <select
                    value={playerTeamId}
                    onChange={(e) => onChangePlayerTeam(e.target.value)}
                    className="w-full rounded-xl bg-[#071530] border border-white/20 px-2.5 py-2 text-xs text-white"
                  >
                    {TEAMS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.rating})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block">
                  <span className="text-slate-300 font-semibold block mb-1">Opponent</span>
                  <select
                    value={opponentTeamId}
                    onChange={(e) => onChangeOpponentTeam(e.target.value)}
                    className="w-full rounded-xl bg-[#071530] border border-white/20 px-2.5 py-2 text-xs text-white"
                  >
                    {TEAMS.filter((t) => t.id !== playerTeamId).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.rating})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Overs & Role */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <span className="text-slate-300 font-semibold block mb-1">Overs</span>
                  <div className="grid grid-cols-4 gap-1">
                    {[1, 2, 3, 5].map((ov) => (
                      <button
                        key={ov}
                        type="button"
                        {...fastTap(() => onChangeOvers(ov))}
                        className={`py-2.5 min-h-[38px] rounded-lg font-mono-num font-bold border cursor-pointer ${
                          overs === ov
                            ? 'bg-[#78FF06] border-[#78FF06] text-[#090F1B]'
                            : 'bg-[#071530] border-white/15 text-slate-200'
                        }`}
                      >
                        {ov}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="text-slate-300 font-semibold block mb-1">Start Role</span>
                  <div className="grid grid-cols-2 gap-1">
                    {(['batting', 'bowling'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        {...fastTap(() => onChangeStartRole(r))}
                        className={`py-2.5 min-h-[38px] rounded-lg font-semibold capitalize border cursor-pointer ${
                          startRole === r
                            ? 'bg-white border-white text-[#090F1B]'
                            : 'bg-[#071530] border-white/15 text-slate-200'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Difficulty & Controls */}
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <span className="text-slate-300 font-semibold block mb-1">Difficulty</span>
                  <div className="grid grid-cols-3 gap-1">
                    {(['club', 'pro', 'legend'] as Difficulty[]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        {...fastTap(() => onUpdateSettings({ difficulty: d }))}
                        className={`py-2.5 min-h-[38px] rounded-lg font-semibold capitalize border cursor-pointer ${
                          settings.difficulty === d
                            ? 'bg-[#FACC15] border-[#FACC15] text-[#090F1B]'
                            : 'bg-[#071530] border-white/15 text-slate-200'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="text-slate-300 font-semibold block mb-1">Controls</span>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'camera' as ControlMode, label: 'Cam' },
                        { id: 'swipe' as ControlMode, label: 'Swipe' },
                        { id: 'buttons' as ControlMode, label: 'Btns' },
                      ]
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        {...fastTap(() => onUpdateSettings({ controlMode: m.id }))}
                        className={`py-2.5 min-h-[38px] rounded-lg font-semibold border cursor-pointer ${
                          settings.controlMode === m.id
                            ? 'bg-[#38BDF8] border-[#38BDF8] text-[#090F1B]'
                            : 'bg-[#071530] border-white/15 text-slate-200'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Field preset + 2 innings */}
              <div className="flex items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2.5 py-1.5 cursor-pointer text-slate-200">
                  <input
                    type="checkbox"
                    checked={twoInnings}
                    onChange={(e) => onChangeTwoInnings(e.target.checked)}
                    className="accent-[#78FF06] w-5 h-5"
                  />
                  Full 2-Innings
                </label>

                <select
                  value={fieldPreset}
                  onChange={(e) => onChangeFieldPreset(e.target.value as FieldPresetId)}
                  className="rounded-xl bg-[#071530] border border-white/20 px-2.5 py-2 min-h-[40px] text-xs text-white"
                >
                  {(Object.keys(FIELD_PRESETS) as FieldPresetId[]).map((fp) => (
                    <option key={fp} value={fp}>
                      {FIELD_PRESETS[fp].label} Field
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="button"
              {...fastTap(() => {
                setModal(null);
                onLaunchQuickMatch();
              })}
              className="mt-5 w-full min-h-[48px] rounded-2xl bg-gradient-to-r from-[#FDE047] via-[#FACC15] to-[#F59E0B] text-[#090F1B] font-extrabold text-sm flex items-center justify-center gap-2 shadow-[0_6px_22px_rgba(250,204,21,0.38)] active:scale-[0.98] transition-transform cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              Start Match
            </button>
          </div>
        </div>
      )}

      {/* PRACTICE MODE (NETS) SHEET */}
      {modal === 'practice' && (
        <div className="fixed inset-0 z-50 bg-[#030A1C]/82 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe">
          <div className="ng-glass-strong w-full max-w-md rounded-3xl p-5 border border-[#C084FC]/50">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="font-display text-3xl text-white leading-none">Practice Mode</h2>
                <p className="text-xs text-[#D8B4FE] mt-1">Unlimited nets deliveries & timing rings</p>
              </div>
              <button
                type="button"
                {...fastTap(() => setModal(null))}
                aria-label="Close"
                className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-slate-200 hover:bg-white/20 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 mt-4">
              {([
                { id: 'mixed' as const, label: 'Mixed', sub: 'Pace + Spin' },
                { id: 'fast' as const, label: 'Fast', sub: 'Swing & Seam' },
                { id: 'spin' as const, label: 'Spin', sub: 'Turn & Googly' },
              ]).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  {...fastTap(() => {
                    setModal(null);
                    onLaunchNets(f.id);
                  })}
                  className="rounded-2xl border border-[#C084FC]/50 bg-[#4C1D95]/45 hover:bg-[#6B21A8]/65 px-2.5 py-3.5 text-center transition-colors cursor-pointer"
                >
                  <div className="text-sm font-extrabold text-white">{f.label}</div>
                  <div className="text-[10px] text-[#E9D5FF] mt-0.5">{f.sub}</div>
                </button>
              ))}
            </div>

            <button
              type="button"
              {...fastTap(() => {
                setModal(null);
                setNavTab('more');
              })}
              className="mt-4 w-full py-3 min-h-[42px] rounded-xl bg-white/10 border border-white/15 text-xs font-bold text-slate-100 hover:bg-white/15 cursor-pointer"
            >
              Browse Match Scenarios ({stats.scenariosCompleted.length}/{SCENARIOS.length})
            </button>
          </div>
        </div>
      )}

      {/* EXIT CONFIRMATION SHEET */}
      {modal === 'exit' && (
        <div className="fixed inset-0 z-50 bg-[#030A1C]/82 flex items-center justify-center pt-safe pb-safe px-safe">
          <div className="ng-glass-strong w-full max-w-xs rounded-3xl p-5 border border-[#F87171]/55 text-center">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-[#991B1B]/60 border border-[#F87171]/55 flex items-center justify-center mb-3">
              <LogOut className="w-6 h-6 text-[#FEE2E2]" />
            </div>
            <h2 className="font-display text-3xl text-white leading-none">Exit Game?</h2>
            <p className="text-xs text-slate-300 mt-2">
              {exitNotice ?? 'Your stats and settings are saved automatically.'}
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                {...fastTap(() => setModal(null))}
                className="min-h-[44px] rounded-xl bg-white/10 border border-white/20 text-xs font-bold text-white cursor-pointer"
              >
                Stay
              </button>
              <button
                type="button"
                {...fastTap(handleConfirmExit)}
                className="min-h-[44px] rounded-xl bg-[#DC2626] border border-[#F87171]/70 text-xs font-bold text-white cursor-pointer"
              >
                Exit
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BOTTOM NAV: STATS PANEL */}
      {navTab === 'stats' && (
        <div className="fixed inset-0 z-40 bg-[#030A1C]/82 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe">
          <div className="ng-glass-strong w-full max-w-md max-h-[calc(var(--app-height,100dvh)-3rem)] overflow-y-auto rounded-3xl p-5 border border-[#38BDF8]/40">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-display text-3xl text-white leading-none">Career Stats</h2>
                <p className="text-xs text-[#7DD3FC] mt-1">
                  Level {progress.level} · {progress.coins} coins · {progress.diamonds} diamonds
                </p>
              </div>
              <button
                type="button"
                {...fastTap(() => setNavTab('home'))}
                aria-label="Close Stats"
                className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {[
                { label: 'Matches', value: stats.matchesPlayed },
                { label: 'Wins', value: stats.matchesWon },
                { label: 'High Score', value: stats.highScore },
                { label: 'Total Runs', value: stats.totalRuns },
                { label: 'Sixes', value: stats.totalSixes },
                { label: 'Fours', value: stats.totalFours },
                { label: 'Wickets', value: stats.totalWickets },
                { label: 'Longest Six', value: stats.longestSixM > 0 ? `${stats.longestSixM}m` : '—' },
                { label: 'Cups Won', value: stats.tournamentsWon },
              ].map((s) => (
                <div key={s.label} className="rounded-2xl bg-[#071530]/80 border border-white/10 p-3">
                  <div className="text-[11px] text-slate-400">{s.label}</div>
                  <div className="font-display text-3xl text-white tabular-nums mt-0.5 leading-none">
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
        <div className="fixed inset-0 z-40 bg-[#030A1C]/82 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe">
          <div className="ng-glass-strong w-full max-w-md max-h-[calc(var(--app-height,100dvh)-3rem)] overflow-y-auto rounded-3xl p-5 border border-[#FACC15]/40">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-display text-3xl text-white leading-none">Achievements</h2>
                <p className="text-xs text-[#FDE047] mt-1">
                  {achievements.filter((a) => a.current >= a.target).length}/{achievements.length} Unlocked
                </p>
              </div>
              <button
                type="button"
                {...fastTap(() => setNavTab('home'))}
                aria-label="Close Achievements"
                className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-slate-200 cursor-pointer"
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
                    className={`rounded-2xl border p-3 ${
                      done
                        ? 'bg-[#1D351E]/55 border-[#78FF06]/50'
                        : 'bg-[#071530]/80 border-white/10'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Award className={`w-5 h-5 shrink-0 ${done ? 'text-[#FACC15]' : 'text-slate-500'}`} />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-white truncate">{a.title}</div>
                          <div className="text-[11px] text-slate-400 truncate">{a.desc}</div>
                        </div>
                      </div>
                      <div className="text-[11px] font-mono-num font-bold shrink-0">
                        {done ? (
                          <span className="inline-flex items-center gap-1 text-[#78FF06]">
                            <Check className="w-3.5 h-3.5" /> Done
                          </span>
                        ) : (
                          <span className="text-slate-300">
                            {a.current}/{a.target}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="mt-2 h-1.5 w-full rounded-full bg-black/40 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${done ? 'bg-[#78FF06]' : 'bg-[#38BDF8]'}`}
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

      {/* BOTTOM NAV: MORE GAMES (SCENARIOS & MODES) */}
      {navTab === 'more' && (
        <div className="fixed inset-0 z-40 bg-[#030A1C]/82 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe">
          <div className="ng-glass-strong w-full max-w-lg max-h-[calc(var(--app-height,100dvh)-3rem)] overflow-y-auto rounded-3xl p-5 border border-[#C084FC]/45">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="font-display text-3xl text-white leading-none">Match Scenarios</h2>
                <p className="text-xs text-[#D8B4FE] mt-1">
                  {stats.scenariosCompleted.length}/{SCENARIOS.length} Cleared
                </p>
              </div>
              <button
                type="button"
                {...fastTap(() => setNavTab('home'))}
                aria-label="Close Scenarios"
                className="w-10 h-10 rounded-xl bg-white/10 flex items-center justify-center text-slate-200 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                    className="rounded-2xl border border-white/15 bg-[#071530]/85 overflow-hidden text-left hover:border-[#78FF06]/60 transition-colors cursor-pointer flex flex-col"
                  >
                    <div className="relative h-20">
                      <img
                        src={st.image}
                        alt={st.city}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#071530] via-[#071530]/35 to-transparent" />
                      <div className="absolute bottom-1.5 left-2.5 right-2.5 flex items-center justify-between text-[10px] text-slate-200">
                        <span>{st.city} · {sc.difficultyLabel}</span>
                        {done && <span className="text-[#78FF06] font-bold">Cleared</span>}
                      </div>
                    </div>
                    <div className="p-2.5 flex-1 flex flex-col">
                      <div className="text-xs font-bold text-white leading-snug">{sc.title}</div>
                      <div className="text-[10px] font-mono-num text-[#FDE047] mt-1">
                        {sc.role === 'batting' ? `Chase ${sc.targetRuns}` : `Defend ${sc.targetRuns - 1}`} · {sc.ballsRemaining}b
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* UNIFIED SMOOTH LOADING COVER (fades out once stadium & hero striker are ready together) */}
      <div
        aria-hidden={heroReady}
        className={`fixed inset-0 z-[60] bg-[#061B49] px-6 flex flex-col items-center justify-center text-center transition-opacity duration-300 ease-out ${
          heroReady ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
      >
        <img
          src="/icons/nextgen-icon-192.png"
          alt="NextGen Cricket"
          className="w-24 h-24 sm:w-28 sm:h-28 rounded-[24px] shadow-[0_12px_32px_rgba(0,0,0,0.55)] border border-[#38BDF8]/40 mb-5 object-cover"
        />
        <div className="w-full max-w-xs text-center font-sans font-extrabold text-2xl sm:text-3xl tracking-tight text-white leading-none whitespace-nowrap">
          NEXTGEN <span className="text-[#FACC15]">CRICKET</span>
        </div>
        <div className="mt-4 w-48 max-w-[70vw] h-1.5 rounded-full bg-white/15 overflow-hidden">
          <div className="ng-load-bar h-full w-1/2 rounded-full bg-gradient-to-r from-[#38BDF8] via-[#FACC15] to-[#78FF06]" />
        </div>
        <div className="mt-3 w-full max-w-xs text-center font-sans text-[11px] font-semibold tracking-[0.14em] uppercase text-sky-200/85">
          Loading Stadium &amp; Players
        </div>
      </div>
    </div>
  );
}
