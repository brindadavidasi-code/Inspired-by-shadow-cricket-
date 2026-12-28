import { useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  MapPin,
  Play,
  Shield,
  X,
} from 'lucide-react';
import { TeamCrest, TeamJersey } from './tournament/TournamentShared';
import { FIELD_PRESETS, STADIUMS, TEAMS, getStadium, getTeam } from '../game/data';
import { DIFFICULTY_LABELS, DIFFICULTY_ORDER } from '../game/difficulty';
import {
  COMMENTARY_LANGUAGE_OPTIONS,
  buildCommentarySettingsPatch,
  resolveCommentaryConfig,
} from '../game/commentary/commentarySettings';
import { soundEngine } from '../game/audio';
import { fastTap } from '../utils/touchUtils';
import type {
  ControlMode,
  FieldPresetId,
  InningsRole,
  SavedInProgressMatch,
  SettingsState,
  StadiumId,
} from '../game/types';
import { computeMatchResumeDisplay } from '../game/matchPersistence';

type Slot = 'home' | 'away';
type Step = 'teams' | 'preview';

interface QuickMatchSetupProps {
  settings: SettingsState;
  stadiumId: StadiumId;
  playerTeamId: string;
  opponentTeamId: string;
  overs: number;
  startRole?: InningsRole;
  autoToss?: boolean;
  twoInnings: boolean;
  fieldPreset: FieldPresetId;
  onChangeStadium: (id: StadiumId) => void;
  onChangePlayerTeam: (id: string) => void;
  onChangeOpponentTeam: (id: string) => void;
  onChangeOvers: (ov: number) => void;
  onChangeStartRole?: (role: InningsRole) => void;
  onChangeAutoToss?: (v: boolean) => void;
  onChangeTwoInnings: (v: boolean) => void;
  onChangeFieldPreset: (fp: FieldPresetId) => void;
  savedMatch?: SavedInProgressMatch | null;
  onResumeSavedMatch?: () => void;
  onDiscardSavedMatch?: () => void;
  onUpdateSettings: (patch: Partial<SettingsState>) => void;
  onSwapTeams: () => void;
  onStartMatch: () => void;
  onClose: () => void;
}

export function QuickMatchSetup({
  settings,
  stadiumId,
  playerTeamId,
  opponentTeamId,
  overs,
  autoToss = false,
  twoInnings,
  fieldPreset,
  onChangeStadium,
  onChangePlayerTeam,
  onChangeOpponentTeam,
  onChangeOvers,
  onChangeAutoToss,
  onChangeTwoInnings,
  onChangeFieldPreset,
  savedMatch,
  onResumeSavedMatch,
  onDiscardSavedMatch,
  onUpdateSettings,
  onSwapTeams,
  onStartMatch,
  onClose,
}: QuickMatchSetupProps) {
  const [step, setStep] = useState<Step>('teams');
  const [activeSlot, setActiveSlot] = useState<Slot>('home');

  const savedDisplay = savedMatch ? computeMatchResumeDisplay(savedMatch) : null;

  const resolvedOpponentId =
    opponentTeamId === playerTeamId
      ? TEAMS.find((t) => t.id !== playerTeamId)!.id
      : opponentTeamId;

  const homeTeam = getTeam(playerTeamId);
  const awayTeam = getTeam(resolvedOpponentId);
  const activeStadium = getStadium(stadiumId);

  const handleSelectTeam = (teamId: string) => {
    if (activeSlot === 'home') {
      if (teamId === resolvedOpponentId) {
        return; // Prevent duplicate teams
      }
      soundEngine.playClick();
      onChangePlayerTeam(teamId);
    } else {
      if (teamId === playerTeamId) {
        return; // Prevent duplicate teams
      }
      soundEngine.playClick();
      onChangeOpponentTeam(teamId);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#040914]/88 flex items-end sm:items-center justify-center pt-safe pb-safe px-safe"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="ng-glass-strong ng-sheet-in w-full max-w-lg max-h-[calc(var(--app-height,100dvh)-1rem)] flex flex-col rounded-3xl overflow-hidden border border-[#F5C542]/40"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-[#0F203E] to-[#081226] border-b border-white/10 flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {step === 'preview' && (
              <button
                type="button"
                {...fastTap(() => {
                  soundEngine.playClick();
                  setStep('teams');
                })}
                aria-label="Back to Team Selection"
                className="w-10 h-10 rounded-xl bg-white/8 border border-white/12 flex items-center justify-center text-slate-200 hover:bg-white/16 cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <div className="text-[10px] font-mono-num uppercase tracking-[0.18em] text-[#F5C542]">
                Quick Match · {step === 'teams' ? 'Step 1 of 2' : 'Step 2 of 2'}
              </div>
              <h2 className="font-display text-2xl sm:text-3xl text-white leading-none mt-0.5 truncate">
                {step === 'teams' ? 'Select Teams' : 'Match Preview'}
              </h2>
            </div>
          </div>

          <button
            type="button"
            {...fastTap(onClose)}
            aria-label="Close Quick Match Setup"
            className="w-10 h-10 rounded-xl bg-white/8 border border-white/12 flex items-center justify-center text-slate-200 hover:bg-white/16 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Step Indicator */}
        <div className="grid grid-cols-2 border-b border-white/8 bg-[#071124] shrink-0">
          {([
            { id: 'teams' as Step, label: '1 · Teams' },
            { id: 'preview' as Step, label: '2 · Preview & Rules' },
          ]).map((tab) => {
            const active = step === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                {...fastTap(() => {
                  soundEngine.playClick();
                  setStep(tab.id);
                })}
                className={`py-2.5 text-[11px] font-bold uppercase tracking-[0.12em] border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-[#F5C542] text-[#F5C542] bg-[#F5C542]/[0.06]'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        {step === 'teams' ? (
          <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
            {/* IN-PROGRESS MATCH RESUME BANNER */}
            {savedDisplay && onResumeSavedMatch && (
              <div className="rounded-2xl border border-[#F5C542]/70 bg-gradient-to-r from-[#241B08]/95 via-[#121D35]/95 to-[#091428]/95 p-3 shadow-[0_8px_22px_rgba(0,0,0,0.45)] flex items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <div className="text-[9.5px] font-mono-num font-bold uppercase tracking-[0.14em] text-[#F5C542]">
                    Saved Quick Match · Inn {savedDisplay.inningsNum}
                  </div>
                  <div className="text-xs font-extrabold text-white truncate mt-0.5 tabular-nums">
                    {savedDisplay.teamAShort} vs {savedDisplay.teamBShort} · {savedDisplay.summaryLine}
                  </div>
                  <div className="text-[10px] text-slate-300 font-mono-num truncate mt-0.5">
                    {savedDisplay.targetRuns !== null && savedDisplay.runsNeeded !== null
                      ? `Need ${savedDisplay.runsNeeded} off ${savedDisplay.ballsRemaining}b`
                      : `${savedDisplay.strikerName} ${savedDisplay.strikerScore}`}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {onDiscardSavedMatch && (
                    <button
                      type="button"
                      {...fastTap(onDiscardSavedMatch, { stopPropagation: true })}
                      aria-label="Discard saved Quick Match"
                      className="px-2.5 py-2 min-h-[38px] rounded-xl bg-white/6 border border-white/14 text-[10.5px] font-semibold text-slate-300 hover:text-red-300 hover:border-red-400/40 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    {...fastTap(onResumeSavedMatch, { stopPropagation: true })}
                    className="ng-gold-cta px-3.5 py-2 min-h-[38px] rounded-xl font-extrabold text-xs uppercase cursor-pointer"
                  >
                    Resume
                  </button>
                </div>
              </div>
            )}

            {/* Home & Away Interactive Slots + Swap */}
            <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
              {/* HOME SLOT */}
              <button
                type="button"
                {...fastTap(() => {
                  soundEngine.playClick();
                  setActiveSlot('home');
                })}
                className={`rounded-2xl p-3 border text-center transition-all cursor-pointer flex flex-col items-center justify-between ${
                  activeSlot === 'home'
                    ? 'border-[#F5C542] bg-gradient-to-b from-[#172C52] to-[#0B172E] shadow-[0_0_24px_rgba(245,197,66,0.20)] ring-1 ring-[#F5C542]/50'
                    : 'border-white/14 bg-[#081327] opacity-85 hover:opacity-100'
                }`}
              >
                <span
                  className={`text-[9.5px] font-mono-num font-bold uppercase tracking-[0.16em] ${
                    activeSlot === 'home' ? 'text-[#F5C542]' : 'text-slate-400'
                  }`}
                >
                  Home · You
                </span>
                <TeamJersey teamId={homeTeam.id} className="w-12 h-12 my-1.5" />
                <div className="flex items-center justify-center gap-1.5">
                  <TeamCrest teamId={homeTeam.id} size="xs" />
                  <span className="font-display text-xl text-white leading-none">
                    {homeTeam.short}
                  </span>
                </div>
                <div className="text-[10px] text-slate-300 truncate max-w-full mt-0.5">
                  {homeTeam.name}
                </div>
                <div className="mt-1.5 text-[10px] font-mono-num font-bold text-[#F5C542]">
                  OVR {homeTeam.rating}
                </div>
              </button>

              {/* SWAP BUTTON */}
              <div className="flex flex-col items-center justify-center gap-1">
                <button
                  type="button"
                  {...fastTap(() => {
                    soundEngine.playClick();
                    onSwapTeams();
                  })}
                  aria-label="Swap Home and Away Teams"
                  title="Swap Teams"
                  className="w-10 h-10 rounded-full bg-[#10203E] border border-[#F5C542]/45 text-[#F5C542] flex items-center justify-center hover:bg-[#F5C542] hover:text-[#060E1F] active:scale-95 transition-all cursor-pointer shadow-lg"
                >
                  <ArrowLeftRight className="w-4 h-4" />
                </button>
                <span className="text-[9px] font-mono-num uppercase tracking-wider text-slate-400">
                  Swap
                </span>
              </div>

              {/* AWAY SLOT */}
              <button
                type="button"
                {...fastTap(() => {
                  soundEngine.playClick();
                  setActiveSlot('away');
                })}
                className={`rounded-2xl p-3 border text-center transition-all cursor-pointer flex flex-col items-center justify-between ${
                  activeSlot === 'away'
                    ? 'border-sky-300 bg-gradient-to-b from-[#13294A] to-[#0B172E] shadow-[0_0_24px_rgba(56,189,248,0.18)] ring-1 ring-sky-300/45'
                    : 'border-white/14 bg-[#081327] opacity-85 hover:opacity-100'
                }`}
              >
                <span
                  className={`text-[9.5px] font-mono-num font-bold uppercase tracking-[0.16em] ${
                    activeSlot === 'away' ? 'text-sky-300' : 'text-slate-400'
                  }`}
                >
                  Away · Opp
                </span>
                <TeamJersey teamId={awayTeam.id} className="w-12 h-12 my-1.5" />
                <div className="flex items-center justify-center gap-1.5">
                  <TeamCrest teamId={awayTeam.id} size="xs" />
                  <span className="font-display text-xl text-white leading-none">
                    {awayTeam.short}
                  </span>
                </div>
                <div className="text-[10px] text-slate-300 truncate max-w-full mt-0.5">
                  {awayTeam.name}
                </div>
                <div className="mt-1.5 text-[10px] font-mono-num font-bold text-sky-300">
                  OVR {awayTeam.rating}
                </div>
              </button>
            </div>

            {/* Active Slot Helper + Team Browser */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#F5C542]">
                  Pick {activeSlot === 'home' ? 'Home' : 'Away'} Team
                </span>
                <span className="text-[10px] font-mono-num text-slate-400">
                  {TEAMS.length} Teams
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {TEAMS.map((team) => {
                  const isHome = team.id === homeTeam.id;
                  const isAway = team.id === awayTeam.id;
                  const isSelectedForActive =
                    (activeSlot === 'home' && isHome) || (activeSlot === 'away' && isAway);
                  const isBlockedByOther =
                    (activeSlot === 'home' && isAway) || (activeSlot === 'away' && isHome);

                  return (
                    <button
                      key={team.id}
                      type="button"
                      disabled={isBlockedByOther}
                      {...fastTap(() => handleSelectTeam(team.id))}
                      className={`relative rounded-xl p-2.5 border text-left transition-all flex items-center gap-2 min-h-[58px] ${
                        isSelectedForActive
                          ? activeSlot === 'home'
                            ? 'bg-[#F5C542]/16 border-[#F5C542] ring-1 ring-[#F5C542]/50 cursor-pointer'
                            : 'bg-sky-400/16 border-sky-300 ring-1 ring-sky-300/45 cursor-pointer'
                          : isBlockedByOther
                            ? 'bg-[#071122] border-white/8 opacity-40 cursor-not-allowed'
                            : 'bg-[#09162B] border-white/12 hover:border-white/30 cursor-pointer active:scale-[0.98]'
                      }`}
                    >
                      <TeamCrest teamId={team.id} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-extrabold text-white truncate">
                            {team.short}
                          </span>
                          <span className="text-[9.5px] font-mono-num font-bold text-[#F5C542]">
                            {team.rating}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 truncate leading-tight">
                          {team.name}
                        </div>
                        <div className="mt-1 h-1 rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, Math.max(30, team.rating))}%`,
                              backgroundColor: team.primary,
                            }}
                          />
                        </div>
                      </div>
                      {(isHome || isAway) && (
                        <span
                          className={`absolute top-1 right-1 text-[8px] font-mono-num font-bold uppercase px-1 py-0.5 rounded ${
                            isHome
                              ? 'bg-[#F5C542] text-[#060E1F]'
                              : 'bg-sky-300 text-[#060E1F]'
                          }`}
                        >
                          {isHome ? 'H' : 'A'}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs flex-1">
            {/* Match Preview Hero Banner */}
            <div className="relative h-36 rounded-2xl overflow-hidden border border-[#F5C542]/38">
              <img
                src={activeStadium.image}
                alt={activeStadium.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#050C1A] via-[#050C1A]/68 to-[#050C1A]/25" />

              <div className="absolute inset-0 px-4 py-3 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono-num uppercase tracking-[0.14em] text-slate-200">
                  <span className="inline-flex items-center gap-1 bg-[#050C1A]/75 px-2 py-1 rounded-md border border-white/15">
                    <MapPin className="w-3 h-3 text-[#F5C542]" />
                    {activeStadium.city}
                  </span>
                  <span className="bg-[#F5C542] text-[#060E1F] font-bold px-2 py-1 rounded-md">
                    {overs} Over{overs > 1 ? 's' : ''} · {twoInnings ? '2 Inn' : '1 Inn'}
                  </span>
                </div>

                <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <TeamJersey teamId={homeTeam.id} className="w-11 h-11 shrink-0" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <TeamCrest teamId={homeTeam.id} size="xs" />
                        <span className="font-display text-2xl text-white leading-none">
                          {homeTeam.short}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#F5C542] font-mono-num truncate">
                        {homeTeam.name}
                      </div>
                    </div>
                  </div>

                  <span className="font-display text-2xl text-[#F5C542] leading-none pb-1.5">
                    VS
                  </span>

                  <div className="flex items-center justify-end gap-2 min-w-0 text-right">
                    <div className="min-w-0">
                      <div className="flex items-center justify-end gap-1">
                        <span className="font-display text-2xl text-white leading-none">
                          {awayTeam.short}
                        </span>
                        <TeamCrest teamId={awayTeam.id} size="xs" />
                      </div>
                      <div className="text-[10px] text-sky-300 font-mono-num truncate">
                        {awayTeam.name}
                      </div>
                    </div>
                    <TeamJersey teamId={awayTeam.id} className="w-11 h-11 shrink-0" />
                  </div>
                </div>
              </div>
            </div>

            {/* Stadium Picker */}
            <section>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-[#F5C542]">
                  Venue
                </span>
                <span className="text-[10px] text-slate-400 truncate max-w-[60%]">
                  {activeStadium.name} · {activeStadium.pitchLabel}
                </span>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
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
                      className={`shrink-0 w-[132px] rounded-xl overflow-hidden border text-left transition-all cursor-pointer ${
                        selected
                          ? 'border-[#F5C542] ring-1 ring-[#F5C542]/55'
                          : 'border-white/14 opacity-80 hover:opacity-100'
                      }`}
                    >
                      <div className="relative h-16 bg-[#081226]">
                        <img
                          src={st.image}
                          alt={st.name}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-[#060E1F] via-[#060E1F]/25 to-transparent" />
                        {selected && (
                          <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#F5C542] text-[#060E1F] flex items-center justify-center">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </span>
                        )}
                        <span className="absolute bottom-1 left-2 right-1 text-[10px] font-extrabold text-white truncate">
                          {st.city}
                        </span>
                      </div>
                      <div className="px-2 py-1.5 bg-[#071226] text-[9.5px] text-slate-300 truncate">
                        {st.pitchLabel}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Format & Rules */}
            <section className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Swipeable Overs Selection (1 to 50 overs) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10.5px] text-slate-300 font-semibold">
                      Overs per Innings
                    </span>
                    <span className="text-[10px] font-mono-num font-bold text-[#F5C542]">
                      {overs} Over{overs > 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 overflow-x-auto pb-1.5 -mx-1 px-1">
                    {[2, 5, 10, 20, 50].map((ov) => (
                      <button
                        key={ov}
                        type="button"
                        {...fastTap(() => {
                          soundEngine.playClick();
                          onChangeOvers(ov);
                        })}
                        className={`flex-1 min-w-[56px] min-h-[40px] px-3 rounded-xl font-mono-num text-xs font-bold border cursor-pointer transition-colors flex items-center justify-center ${
                          overs === ov
                            ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                            : 'bg-[#071226] border-white/14 text-slate-200 hover:border-white/30'
                        }`}
                      >
                        {ov}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Toss Mode (replaces manual Batting / Bowling selection) */}
                <div>
                  <span className="text-[10.5px] text-slate-300 font-semibold block mb-1.5">
                    Toss Mode
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([
                      { id: false, label: 'Live Toss' },
                      { id: true, label: 'Auto Toss' },
                    ]).map((opt) => (
                      <button
                        key={String(opt.id)}
                        type="button"
                        {...fastTap(() => {
                          soundEngine.playClick();
                          onChangeAutoToss?.(opt.id);
                        })}
                        className={`min-h-[40px] rounded-xl font-bold border cursor-pointer transition-colors ${
                          autoToss === opt.id
                            ? 'bg-white border-white text-[#060E1F]'
                            : 'bg-[#071226] border-white/14 text-slate-200 hover:border-white/30'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1">
                    {autoToss
                      ? 'Fair coin toss & winner decision run at match start.'
                      : 'Call Heads or Tails on pitch — winner picks Bat or Bowl.'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Difficulty Selection (Easy, Medium, Hard, Expert) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10.5px] text-slate-300 font-semibold">
                      Difficulty Level
                    </span>
                    <span className="text-[10px] font-mono-num font-bold uppercase text-[#F5C542]">
                      {DIFFICULTY_LABELS[settings.difficulty]}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {DIFFICULTY_ORDER.map((d) => (
                      <button
                        key={d}
                        type="button"
                        {...fastTap(() => {
                          soundEngine.playClick();
                          onUpdateSettings({ difficulty: d });
                        })}
                        className={`min-h-[40px] px-1 rounded-xl text-[11px] font-bold border cursor-pointer transition-colors flex items-center justify-center ${
                          settings.difficulty === d
                            ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                            : 'bg-[#071226] border-white/14 text-slate-200 hover:border-white/30'
                        }`}
                      >
                        {DIFFICULTY_LABELS[d]}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="text-[10.5px] text-slate-300 font-semibold block mb-1.5">
                    Controls
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {([
                      { id: 'camera' as ControlMode, label: 'Camera' },
                      { id: 'swipe' as ControlMode, label: 'Swipe' },
                    ]).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        {...fastTap(() => {
                          soundEngine.playClick();
                          onUpdateSettings({ controlMode: m.id });
                        })}
                        className={`min-h-[40px] rounded-xl font-bold border cursor-pointer transition-colors ${
                          settings.controlMode === m.id
                            ? 'bg-white border-white text-[#060E1F]'
                            : 'bg-[#071226] border-white/14 text-slate-200 hover:border-white/30'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  {...fastTap(() => {
                    soundEngine.playClick();
                    onChangeTwoInnings(!twoInnings);
                  })}
                  className={`min-h-[42px] px-3 rounded-xl border inline-flex items-center gap-1.5 font-semibold cursor-pointer transition-colors ${
                    twoInnings
                      ? 'bg-[#F5C542]/16 border-[#F5C542]/55 text-[#FDE047]'
                      : 'bg-[#071226] border-white/14 text-slate-300'
                  }`}
                >
                  <Shield className="w-3.5 h-3.5" />
                  2-Innings: {twoInnings ? 'ON' : 'OFF'}
                </button>

                <select
                  value={fieldPreset}
                  onChange={(e) => onChangeFieldPreset(e.target.value as FieldPresetId)}
                  className="flex-1 min-h-[42px] rounded-xl bg-[#071226] border border-white/18 px-3 py-2 text-xs font-semibold text-white focus:outline-none focus:border-[#F5C542]"
                >
                  {(Object.keys(FIELD_PRESETS) as FieldPresetId[]).map((fp) => (
                    <option key={fp} value={fp}>
                      {FIELD_PRESETS[fp].label} Field
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10.5px] text-slate-300 font-semibold">
                    Commentary Language
                  </span>
                  <span className="text-[10px] font-mono-num font-bold uppercase text-[#F5C542]">
                    {resolveCommentaryConfig(settings).language === 'hi'
                      ? 'हिन्दी'
                      : resolveCommentaryConfig(settings).language === 'en'
                        ? 'English'
                        : 'Off'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {COMMENTARY_LANGUAGE_OPTIONS.map((opt) => {
                    const active = resolveCommentaryConfig(settings).language === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        {...fastTap(() => {
                          soundEngine.playClick();
                          onUpdateSettings(buildCommentarySettingsPatch(opt.id));
                        })}
                        className={`min-h-[38px] rounded-xl text-[11px] font-bold border cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#F5C542] border-[#F5C542] text-[#060E1F]'
                            : 'bg-[#071226] border-white/14 text-slate-200 hover:border-white/30'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          </div>
        )}

        {/* Sticky Footer */}
        <div className="p-4 border-t border-white/10 bg-[#050B18]/96 shrink-0">
          {step === 'teams' ? (
            <button
              type="button"
              {...fastTap(() => {
                soundEngine.playClick();
                setStep('preview');
              })}
              className="ng-gold-cta w-full min-h-[48px] rounded-2xl font-extrabold text-sm tracking-wide uppercase flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
            >
              Continue · {homeTeam.short} vs {awayTeam.short}
              <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              {...fastTap(onStartMatch)}
              className="ng-gold-cta w-full min-h-[50px] rounded-2xl font-extrabold text-sm tracking-wide uppercase flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              Start Match · {homeTeam.short} vs {awayTeam.short}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
