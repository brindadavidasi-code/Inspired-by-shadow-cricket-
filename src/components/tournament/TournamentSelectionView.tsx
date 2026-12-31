import { useState } from 'react';
import {
  ChevronLeft,
  Play,
  RotateCcw,
  Trash2,
  Trophy,
} from 'lucide-react';
import { TEAMS, getTeam } from '../../game/data';
import { DIFFICULTY_LABELS, DIFFICULTY_ORDER } from '../../game/difficulty';
import {
  computeMatchResumeDisplay,
  isSavedMatchForTournament,
} from '../../game/matchPersistence';
import {
  TOURNAMENT_FORMATS,
  TOURNAMENT_FORMAT_LIST,
  TOURNAMENT_OVER_PRESETS,
  getTournamentWicketsLimit,
} from '../../game/tournamentEngine';
import type {
  Difficulty,
  SavedInProgressMatch,
  TournamentFormatId,
  TournamentState,
} from '../../game/types';
import { fastTap } from '../../utils/touchUtils';
import { TeamCrest, TeamJersey } from './TournamentShared';

interface TournamentSelectionViewProps {
  savedTournament: TournamentState | null;
  savedActiveMatch?: SavedInProgressMatch | null;
  defaultTeamId: string;
  defaultDifficulty?: Difficulty;
  onResumeSaved: () => void;
  onContinueMatch?: () => void;
  onAbandonSaved: () => void;
  onStartNew: (
    formatId: TournamentFormatId,
    playerTeamId: string,
    options: { overs: number; difficulty: Difficulty }
  ) => void;
  onBackToMenu: () => void;
}

export function TournamentSelectionView({
  savedTournament,
  savedActiveMatch,
  defaultTeamId,
  defaultDifficulty = 'medium',
  onResumeSaved,
  onContinueMatch,
  onAbandonSaved,
  onStartNew,
  onBackToMenu,
}: TournamentSelectionViewProps) {
  const initialFormat: TournamentFormatId = savedTournament?.formatId ?? 'odi_wc';
  const [selectedFormat, setSelectedFormat] = useState<TournamentFormatId>(initialFormat);
  const [selectedOvers, setSelectedOvers] = useState<number>(
    savedTournament?.overs ?? TOURNAMENT_FORMATS[initialFormat].overs
  );
  const [selectedDifficulty, setSelectedDifficulty] = useState<Difficulty>(
    savedTournament?.difficulty ?? defaultDifficulty
  );
  const [selectedTeamId, setSelectedTeamId] = useState<string>(
    savedTournament?.playerTeamId ?? defaultTeamId
  );
  const [confirmReplace, setConfirmReplace] = useState(false);

  const activeFormat = TOURNAMENT_FORMATS[selectedFormat];
  const savedTeam = savedTournament ? getTeam(savedTournament.playerTeamId) : null;
  const activeMatchValid = isSavedMatchForTournament(savedActiveMatch, savedTournament);
  const matchDisplay = activeMatchValid ? computeMatchResumeDisplay(savedActiveMatch) : null;
  const selectedTeam = getTeam(selectedTeamId);
  const effectiveWicketsLimit =
    selectedOvers === activeFormat.overs
      ? activeFormat.wicketsLimit
      : getTournamentWicketsLimit(selectedOvers);

  const handleStartClick = () => {
    if (savedTournament && savedTournament.stage !== 'COMPLETED' && !confirmReplace) {
      setConfirmReplace(true);
      return;
    }
    setConfirmReplace(false);
    onStartNew(selectedFormat, selectedTeamId, {
      overs: selectedOvers,
      difficulty: selectedDifficulty,
    });
  };

  return (
    <div className="min-h-[var(--app-height,100dvh)] bg-gradient-to-b from-[#081533] via-[#060E21] to-[#040914] text-slate-100 pb-24">
      {/* Broadcast Top Header */}
      <header className="sticky top-0 z-30 bg-[#071128]/92 backdrop-blur-md border-b border-white/10 pt-safe px-safe">
        <div className="max-w-md mx-auto h-14 px-2 flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Back to Menu"
            {...fastTap(onBackToMenu)}
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-[#FFC20F] hover:text-amber-300 cursor-pointer"
          >
            <ChevronLeft className="w-6 h-6 stroke-[2.5]" />
          </button>
          <h1 className="font-display text-2xl sm:text-[26px] tracking-[0.06em] text-white uppercase">
            TOURNAMENTS
          </h1>
          <div className="w-[44px]" />
        </div>
      </header>

      <main className="max-w-md mx-auto px-4 pt-3.5 space-y-4">
        {/* Saved Tournament In Progress Banner */}
        {savedTournament && savedTeam && (
          <section className="relative rounded-xl border border-slate-400/35 bg-gradient-to-br from-[#142038] via-[#0C172B] to-[#070E1C] p-3.5 shadow-[0_8px_24px_rgba(0,0,0,0.45)] overflow-hidden">
            {/* Metallic gold left & right accent bars matching preview */}
            <span className="absolute left-0 top-3 bottom-3 w-1 rounded-r bg-gradient-to-b from-[#FDE68A] via-[#FFC20F] to-[#B45309]" />
            <span className="absolute right-0 top-3 bottom-3 w-1 rounded-l bg-gradient-to-b from-[#FDE68A] via-[#FFC20F] to-[#B45309]" />

            <div className="flex items-center justify-between gap-2.5 pl-1.5 pr-1">
              <div className="min-w-0">
                <h2 className="font-display text-xl sm:text-[22px] text-white tracking-wide leading-[1.02] uppercase">
                  SAVED TOURNAMENT IN PROGRESS
                </h2>
                <p className="text-[11px] text-slate-300 mt-1 truncate">
                  {savedTournament.name} · {savedTeam.name} ·{' '}
                  {savedTournament.championId
                    ? `Champion: ${getTeam(savedTournament.championId).name}`
                    : `Match ${savedTournament.currentMatchNumber} of ${savedTournament.fixtures.length}`}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  {...fastTap(onResumeSaved)}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-base tracking-wider uppercase shadow-md active:scale-[0.98] cursor-pointer"
                >
                  RESUME
                </button>
                <button
                  type="button"
                  aria-label="Discard saved tournament"
                  {...fastTap(onAbandonSaved)}
                  className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-400 hover:text-red-400 hover:border-red-400/40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {matchDisplay && onContinueMatch && (
              <div className="mt-2.5 mx-1 rounded-lg border border-[#FFC20F]/50 bg-[#FFC20F]/12 px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-mono-num uppercase tracking-wider text-[#FFC20F] font-bold">
                    Live Match Paused · {matchDisplay.teamAShort} vs {matchDisplay.teamBShort}
                  </div>
                  <div className="text-xs font-mono-num text-white font-semibold truncate">
                    {matchDisplay.battingTeamShort} {matchDisplay.summaryLine}
                  </div>
                </div>
                <button
                  type="button"
                  {...fastTap(onContinueMatch)}
                  className="min-h-[40px] px-3 py-1 rounded-md bg-[#FFC20F] text-[#081021] font-bold text-[11px] uppercase tracking-wider inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Play className="w-3 h-3 fill-current" />
                  Continue
                </button>
              </div>
            )}
          </section>
        )}

        {/* Format Selection Cards */}
        <section className="space-y-3">
          <h2 className="font-display text-lg tracking-[0.06em] text-white uppercase">
            CHOOSE TOURNAMENT FORMAT
          </h2>

          <div className="space-y-4">
            {TOURNAMENT_FORMAT_LIST.map((fmt) => {
              const isSelected = selectedFormat === fmt.id;
              return (
                <div key={fmt.id} className="relative">
                  <button
                    type="button"
                    {...fastTap(() => {
                      setSelectedFormat(fmt.id);
                      setSelectedOvers(fmt.overs);
                      setConfirmReplace(false);
                    })}
                    className={`w-full rounded-xl border px-3.5 sm:px-4 py-3.5 transition-all cursor-pointer relative overflow-hidden ${
                      isSelected
                        ? 'border-[#FFC20F] bg-gradient-to-br from-[#231D0F] via-[#121B2E] to-[#080F1D] shadow-[0_0_24px_rgba(255,194,15,0.22)] pb-5'
                        : 'border-white/15 bg-gradient-to-br from-[#0F1E3B] via-[#0B162C] to-[#081021] hover:border-white/30'
                    }`}
                  >
                    <div className="flex items-center justify-center gap-3 min-w-0">
                      {isSelected && (
                        <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#FFC20F]/12 border border-[#FFC20F]/35 flex items-center justify-center shrink-0">
                          <Trophy className="w-5 h-5 sm:w-6 sm:h-6 text-[#FFC20F]" />
                        </div>
                      )}
                      <div className={isSelected ? 'text-left min-w-0' : 'text-center min-w-0'}>
                        <h3 className="font-display text-[22px] sm:text-[26px] text-white tracking-wider leading-none uppercase truncate">
                          {fmt.name}
                        </h3>
                        <p className="text-[11px] sm:text-xs text-slate-300 mt-1">
                          {isSelected ? selectedOvers : fmt.overs} Overs · {fmt.subtitle}
                        </p>
                      </div>
                    </div>
                  </button>

                  {isSelected && (
                    <span className="pointer-events-none absolute left-1/2 -translate-x-1/2 -bottom-2.5 px-3.5 py-0.5 rounded-full bg-gradient-to-b from-[#FDE68A] via-[#D9A74A] to-[#8F651F] border border-[#FFF3C4]/60 text-[#090F1B] font-mono-num text-[10px] font-black tracking-[0.14em] uppercase shadow-md">
                      SELECTED
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Match Settings: Overs & Difficulty for ALL tournament formats */}
        <section className="rounded-xl border border-white/15 bg-[#09142A]/90 p-3.5 space-y-3.5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2">
              <h2 className="font-display text-lg tracking-[0.06em] text-white uppercase leading-none">
                OVERS PER INNINGS
              </h2>
              <span className="text-[11px] font-mono-num font-bold text-[#FFC20F] shrink-0">
                {selectedOvers} OV · {effectiveWicketsLimit} WKTS
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {TOURNAMENT_OVER_PRESETS.map((ov) => {
                const active = selectedOvers === ov;
                return (
                  <button
                    key={ov}
                    type="button"
                    {...fastTap(() => {
                      setSelectedOvers(ov);
                      setConfirmReplace(false);
                    })}
                    className={`min-h-[42px] rounded-xl font-mono-num text-xs font-bold border transition-colors cursor-pointer flex items-center justify-center ${
                      active
                        ? 'bg-[#FFC20F] border-[#FFC20F] text-[#081021] shadow-[0_0_12px_rgba(255,194,15,0.28)]'
                        : 'bg-[#071124] border-white/14 text-slate-200 hover:border-white/30'
                    }`}
                  >
                    {ov}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2.5 border-t border-white/10">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h2 className="font-display text-lg tracking-[0.06em] text-white uppercase leading-none">
                DIFFICULTY
              </h2>
              <span className="text-[11px] font-mono-num font-bold uppercase text-[#FFC20F] shrink-0">
                {DIFFICULTY_LABELS[selectedDifficulty]}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {DIFFICULTY_ORDER.map((diff) => {
                const active = selectedDifficulty === diff;
                return (
                  <button
                    key={diff}
                    type="button"
                    {...fastTap(() => {
                      setSelectedDifficulty(diff);
                      setConfirmReplace(false);
                    })}
                    className={`min-h-[42px] px-1 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer flex items-center justify-center ${
                      active
                        ? 'bg-[#FFC20F] border-[#FFC20F] text-[#081021] shadow-[0_0_12px_rgba(255,194,15,0.28)]'
                        : 'bg-[#071124] border-white/14 text-slate-200 hover:border-white/30'
                    }`}
                  >
                    {DIFFICULTY_LABELS[diff]}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Team Selection Horizontal Strip */}
        <section className="space-y-2 pt-0.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg tracking-[0.06em] text-white uppercase shrink-0">
              SELECT YOUR TEAM
            </h2>
            <span className="text-[11px] font-mono-num text-[#FFC20F] truncate">
              {selectedTeam.name} · OVR {selectedTeam.rating}
            </span>
          </div>

          <div className="rounded-xl border border-white/15 bg-[#09142A]/90 p-2 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-2 min-w-max">
              {TEAMS.map((team) => {
                const isSelected = selectedTeamId === team.id;
                return (
                  <button
                    key={team.id}
                    type="button"
                    {...fastTap(() => {
                      setSelectedTeamId(team.id);
                      setConfirmReplace(false);
                    })}
                    className={`min-h-[56px] rounded-lg transition-all flex items-center gap-2 cursor-pointer shrink-0 ${
                      isSelected
                        ? 'px-3 py-1.5 bg-gradient-to-r from-[#1A3059] to-[#122344] border border-[#FFC20F]/70 shadow-md'
                        : 'px-2 py-1.5 bg-white/[0.03] border border-white/8 hover:border-white/25'
                    }`}
                  >
                    <TeamCrest teamId={team.id} size={isSelected ? 'md' : 'sm'} />
                    {isSelected && (
                      <div className="flex items-center gap-1.5 pr-1">
                        <TeamJersey teamId={team.id} className="w-9 h-9" />
                        <span className="font-display text-lg text-white tracking-wide whitespace-nowrap">
                          {team.name.toUpperCase()} · {team.rating}
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {confirmReplace && savedTournament && (
          <div className="rounded-xl border border-amber-400/50 bg-amber-950/45 p-3 text-xs text-amber-100 flex items-center justify-between gap-2.5">
            <span>
              Starting a new tournament replaces your saved{' '}
              <strong>{savedTournament.name}</strong> progress.
            </span>
            <button
              type="button"
              {...fastTap(() => setConfirmReplace(false))}
              className="px-2.5 py-1.5 rounded-lg bg-white/10 text-white font-semibold shrink-0 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}
      </main>

      {/* Fixed Bottom Broadcast Gold CTA */}
      <div className="fixed bottom-0 inset-x-0 z-30 bg-gradient-to-t from-[#040914] via-[#040914]/95 to-transparent pt-3 pb-safe px-safe">
        <div className="max-w-md mx-auto pb-2">
          <button
            type="button"
            {...fastTap(handleStartClick)}
            className="w-full min-h-[50px] rounded-xl bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-2xl tracking-wider uppercase flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(255,194,15,0.28)] active:scale-[0.99] transition-transform cursor-pointer"
          >
            {confirmReplace ? (
              <>
                <RotateCcw className="w-4 h-4 stroke-[2.5]" />
                CONFIRM {activeFormat.name.toUpperCase()}
              </>
            ) : (
              <>START {activeFormat.name.toUpperCase()}</>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
