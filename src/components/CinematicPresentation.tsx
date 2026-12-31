import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, SkipForward, Trophy } from 'lucide-react';
import {
  CINEMATIC_CUE_SPECS,
  computePlayerOfTheMatch,
  computeResultingRole,
  decideAiTossChoice,
  flipTossCoin,
  getTeamMatchRoles,
  type CinematicCueId,
  type ResolvedTossResult,
  type TossCoinSide,
  type TossPhase,
  type TossWinner,
} from '../game/cinematics/cinematicEngine';
import { getPitchReportData } from '../game/cinematics/broadcastCommentary';
import type { SquadPlayer } from '../game/squads';
import type {
  BowlerProfile,
  InningsRole,
  MatchConfig,
  MatchResultSummary,
  StadiumDef,
  TeamDef,
  TournamentFormatId,
} from '../game/types';
import { TOURNAMENT_CELEBRATION_THEMES } from '../game/tournamentTrophies';
import { TeamCrest } from './tournament/TournamentShared';
import { fastTap } from '../utils/touchUtils';

export interface CenturyBatterSummary {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  teamShort: string;
}

export interface WicketCrossingSummary {
  outName: string;
  outRuns: number;
  outBalls: number;
  dismissal: string;
  incoming: SquadPlayer;
  teamShort: string;
}

export interface CinematicPresentationProps {
  cueId: CinematicCueId;
  progress: number;
  queueIndex: number;
  queueTotal: number;
  config: MatchConfig;
  activeRole: InningsRole;
  playerTeam: TeamDef;
  opponentTeam: TeamDef;
  stadium: StadiumDef;
  openingBatter: SquadPlayer;
  openingNonStriker: SquadPlayer;
  currentBowler: BowlerProfile;
  resolvedToss: ResolvedTossResult | null;
  winSummary: MatchResultSummary | null;
  centuryBatter?: CenturyBatterSummary | null;
  wicketCrossing?: WicketCrossingSummary | null;
  onBroadcastEvent?: (
    event: 'toss_result' | 'toss_decision' | 'match_start',
    toss?: ResolvedTossResult
  ) => void;
  onTossAnimState?: (
    anim: {
      phase: 'calling' | 'flipping' | 'landed';
      flipper: 'player' | 'opponent';
      result: TossCoinSide | null;
    } | null
  ) => void;
  onTossResolved: (result: ResolvedTossResult) => void;
  onSkipCue: () => void;
  tossFlipper?: 'player' | 'opponent';
  tournamentFormatId?: TournamentFormatId;
  isTournamentFinal?: boolean;
}

function getMatchTitle(config: MatchConfig): string {
  if (config.mode === 'tournament') return 'CHAMPIONS TOURNAMENT';
  if (config.mode === 'scenario') return 'MATCH SCENARIO';
  if (config.mode === 'nets') return 'PRACTICE NETS';
  return `${config.overs}-OVER MATCH`;
}

export function CinematicPresentation({
  cueId,
  progress,
  queueIndex,
  queueTotal,
  config,
  activeRole,
  playerTeam,
  opponentTeam,
  stadium,
  openingBatter,
  openingNonStriker,
  currentBowler,
  resolvedToss,
  winSummary,
  centuryBatter = null,
  wicketCrossing = null,
  onBroadcastEvent,
  onTossAnimState,
  onTossResolved,
  onSkipCue,
  tossFlipper = 'player',
  tournamentFormatId,
  isTournamentFinal = false,
}: CinematicPresentationProps) {
  const spec = CINEMATIC_CUE_SPECS[cueId];
  const isPreMatchQueue =
    queueTotal > 1 &&
    spec.blocking &&
    cueId !== 'match_win' &&
    cueId !== 'fifty_celebration' &&
    cueId !== 'century_celebration' &&
    cueId !== 'batter_crossing';
  const championTheme =
    isTournamentFinal && tournamentFormatId && winSummary?.didWin === true
      ? TOURNAMENT_CELEBRATION_THEMES[tournamentFormatId]
      : null;

  // Interactive compact Manual Toss state
  const [tossPhase, setTossPhase] = useState<TossPhase>('calling');
  const [userCall, setUserCall] = useState<TossCoinSide | null>(null);
  const [coinResult, setCoinResult] = useState<TossCoinSide | null>(null);
  const [tossWinner, setTossWinner] = useState<TossWinner | null>(null);
  const flippingCaptainSide = tossFlipper;
  const tossTimerRef = useRef<number | null>(null);

  // Post-toss Playing XI Squad Card tab (auto-switches Home -> Away halfway through)
  const [manualSquadTab, setManualSquadTab] = useState<'home' | 'away' | null>(null);
  useEffect(() => {
    if (cueId === 'squad_intro') {
      setManualSquadTab(null);
    }
  }, [cueId]);
  const activeSquadTab: 'home' | 'away' =
    manualSquadTab ?? (progress >= 0.5 ? 'away' : 'home');

  useEffect(() => {
    if (cueId === 'toss_ceremony') {
      if (resolvedToss) {
        setUserCall(resolvedToss.userCall);
        setCoinResult(resolvedToss.coinResult);
        setTossWinner(resolvedToss.winner);
        setTossPhase('confirmed');
        onTossAnimState?.({
          phase: 'landed',
          flipper: flippingCaptainSide,
          result: resolvedToss.coinResult,
        });
      } else {
        setUserCall(null);
        setCoinResult(null);
        setTossWinner(null);
        setTossPhase('calling');
        onTossAnimState?.({
          phase: 'calling',
          flipper: flippingCaptainSide,
          result: null,
        });
      }
      return () => {
        if (tossTimerRef.current !== null) {
          window.clearTimeout(tossTimerRef.current);
          tossTimerRef.current = null;
        }
        onTossAnimState?.(null);
      };
    }
    onTossAnimState?.(null);
    return undefined;
  }, [cueId, resolvedToss, flippingCaptainSide, onTossAnimState]);

  const handleCallCoin = (call: TossCoinSide) => {
    if (tossPhase !== 'calling') return;
    const result = flipTossCoin();
    const winner: TossWinner = call === result ? 'player' : 'opponent';
    setUserCall(call);
    setCoinResult(result);
    setTossWinner(winner);
    setTossPhase('flipping');
    onTossAnimState?.({
      phase: 'flipping',
      flipper: flippingCaptainSide,
      result,
    });

    if (tossTimerRef.current !== null) {
      window.clearTimeout(tossTimerRef.current);
    }
    // Wait for full 3D coin flip, bounce & top-down ground close-up (~2.25s) before revealing Bat/Bowl choice
    tossTimerRef.current = window.setTimeout(() => {
      tossTimerRef.current = null;
      onTossAnimState?.({
        phase: 'landed',
        flipper: flippingCaptainSide,
        result,
      });
      if (winner === 'player') {
        const interim: ResolvedTossResult = {
          userCall: call,
          coinResult: result,
          winner: 'player',
          decision: 'bat',
          resultingRole: 'batting',
          reason: 'choosing first innings',
        };
        onBroadcastEvent?.('toss_result', interim);
        setTossPhase('winner_choice');
      } else {
        const aiPick = decideAiTossChoice(stadium, config.overs);
        const committed: ResolvedTossResult = {
          userCall: call,
          coinResult: result,
          winner: 'opponent',
          decision: aiPick.decision,
          resultingRole: computeResultingRole('opponent', aiPick.decision),
          reason: aiPick.reason,
        };
        onTossResolved(committed);
        onBroadcastEvent?.('toss_decision', committed);
        setTossPhase('confirmed');
      }
    }, 2250);
  };

  const handlePlayerDecision = (decision: 'bat' | 'bowl') => {
    if (tossPhase !== 'winner_choice' || !userCall || !coinResult) return;
    const committed: ResolvedTossResult = {
      userCall,
      coinResult,
      winner: 'player',
      decision,
      resultingRole: computeResultingRole('player', decision),
      reason: `elected to ${decision} first`,
    };
    onTossResolved(committed);
    onBroadcastEvent?.('toss_decision', committed);
    setTossPhase('confirmed');
  };

  const homeRoles = useMemo(() => getTeamMatchRoles(playerTeam.short), [playerTeam.short]);
  const awayRoles = useMemo(() => getTeamMatchRoles(opponentTeam.short), [opponentTeam.short]);
  const pitchReport = useMemo(
    () => getPitchReportData(stadium, config.overs),
    [stadium, config.overs]
  );
  const motm = useMemo(
    () => (winSummary ? computePlayerOfTheMatch(winSummary, playerTeam, opponentTeam) : null),
    [winSummary, playerTeam, opponentTeam]
  );

  const matchTitle = getMatchTitle(config);
  const bowlingFirstTeam = activeRole === 'batting' ? opponentTeam : playerTeam;
  const battingFirstTeam = activeRole === 'batting' ? playerTeam : opponentTeam;
  const winnerTeamObj = tossWinner === 'player' ? playerTeam : opponentTeam;
  const flipperTeam = flippingCaptainSide === 'player' ? playerTeam : opponentTeam;
  const flipperName =
    flippingCaptainSide === 'player' ? homeRoles.captain.name : awayRoles.captain.name;

  const canSkipCue = spec.skippable && cueId !== 'toss_ceremony';

  return (
    <div className="absolute inset-0 z-30 flex flex-col justify-between overflow-hidden select-none pointer-events-none">
      {/* Minimal Top Broadcast Bar */}
      <div className="pointer-events-auto relative bg-[#040914]/78 border-b border-white/10 pt-safe px-safe pb-2 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="h-2 w-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
          <span className="text-[10px] font-mono-num font-bold uppercase tracking-[0.14em] text-[#F5C542] truncate">
            {matchTitle}
          </span>
          {isPreMatchQueue && (
            <span className="hidden sm:inline text-[10px] font-mono-num text-slate-300">
              · {queueIndex + 1}/{queueTotal}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {canSkipCue && (
            <button
              type="button"
              {...fastTap(onSkipCue, { immediate: true })}
              className="inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-lg bg-[#F5C542] text-[#060E1F] text-[11px] font-extrabold uppercase tracking-wider hover:brightness-105 cursor-pointer"
            >
              Skip
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Stage — keep the center of the 3D scene completely unobstructed */}
      <div
        className={`flex-1 flex flex-col px-safe py-2.5 sm:py-4 overflow-hidden ${
          cueId === 'match_win' ||
          cueId === 'fifty_celebration' ||
          cueId === 'century_celebration'
            ? 'justify-start pt-2'
            : 'justify-end'
        }`}
      >
        {/* 1. COMPACT EMPTY STADIUM OPENING: ONLY Team A vs Team B */}
        {cueId === 'stadium_opening' && (
          <div className="ng-fade-up mx-auto w-full max-w-xs sm:max-w-sm rounded-2xl bg-[#040914]/88 border border-[#F5C542]/45 px-4 py-2.5 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <TeamCrest teamId={playerTeam.id} size="xs" />
                <span className="font-display text-2xl text-white leading-none truncate">
                  {playerTeam.short}
                </span>
              </div>
              <div className="text-center shrink-0">
                <div className="font-display text-lg text-[#F5C542] leading-none">VS</div>
                <div className="text-[9px] font-mono-num text-slate-300 truncate max-w-[110px]">
                  {stadium.city}
                </div>
              </div>
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-display text-2xl text-white leading-none truncate">
                  {opponentTeam.short}
                </span>
                <TeamCrest teamId={opponentTeam.id} size="xs" />
              </div>
            </div>
          </div>
        )}

        {/* 2. COMPACT SINGLE-LINE PITCH REPORT TAG (no huge card blocking the pitch!) */}
        {cueId === 'pitch_report' && (
          <div className="ng-fade-up mx-auto max-w-md rounded-full bg-[#040914]/88 border border-[#F5C542]/45 px-4 py-1.5 flex items-center gap-2 text-[11px] font-mono-num shadow-lg">
            <span className="text-[#F5C542] font-extrabold uppercase tracking-wider shrink-0">
              Pitch
            </span>
            <span className="text-white font-bold truncate">{pitchReport.surfaceSummary}</span>
            <span className="text-slate-400">·</span>
            <span className="text-emerald-300 font-bold shrink-0">{pitchReport.verdict}</span>
          </div>
        )}

        {/* 3. ULTRA-COMPACT TOSS SWITCHES (Captains & Umpire remain completely visible!) */}
        {cueId === 'toss_ceremony' && (
          <div className="pointer-events-auto ng-fade-up mx-auto w-full max-w-xs sm:max-w-sm rounded-2xl bg-[#040914]/90 border border-[#F5C542]/50 px-3.5 py-2.5 shadow-2xl">
            {tossPhase === 'calling' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono-num text-slate-200">
                  <span className="truncate">
                    <strong className="text-[#F5C542]">{flipperTeam.short}</strong> ({flipperName}) flips
                  </span>
                  <span className="uppercase tracking-wider text-[#F5C542] shrink-0">Call Toss</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(['HEADS', 'TAILS'] as const).map((side) => (
                    <button
                      key={side}
                      type="button"
                      {...fastTap(() => handleCallCoin(side), { immediate: true })}
                      className="ng-gold-cta min-h-[44px] rounded-xl font-extrabold text-xs tracking-wider uppercase cursor-pointer active:scale-[0.98]"
                    >
                      {side}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {tossPhase === 'flipping' && (
              <div className="flex items-center justify-center gap-2 py-0.5">
                <span className="h-2 w-2 rounded-full bg-[#F5C542] animate-pulse shrink-0" />
                <span className="text-[11px] font-mono-num uppercase tracking-wider text-[#F5C542]">
                  {userCall} called · Watching coin...
                </span>
              </div>
            )}

            {tossPhase === 'winner_choice' && (
              <div className="space-y-2">
                <div className="text-center text-[11px] font-bold text-white">
                  <span className="text-[#F5C542]">{coinResult}!</span> {playerTeam.short} won the toss
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    {...fastTap(() => handlePlayerDecision('bat'), { immediate: true })}
                    className="ng-gold-cta min-h-[44px] rounded-xl font-extrabold text-xs tracking-wider uppercase cursor-pointer active:scale-[0.98]"
                  >
                    Bat First
                  </button>
                  <button
                    type="button"
                    {...fastTap(() => handlePlayerDecision('bowl'), { immediate: true })}
                    className="min-h-[44px] rounded-xl bg-[#0B1B36] border border-sky-400/60 text-sky-200 font-extrabold text-xs tracking-wider uppercase hover:bg-sky-400/15 cursor-pointer active:scale-[0.98]"
                  >
                    Bowl First
                  </button>
                </div>
              </div>
            )}

            {tossPhase === 'confirmed' && resolvedToss && (
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold text-white truncate">
                    {coinResult ? `${coinResult}! ` : ''}
                    {winnerTeamObj.short} won ·{' '}
                    <span className="text-[#F5C542] uppercase">{resolvedToss.decision}</span>
                  </div>
                  <div className="text-[9px] font-mono-num text-slate-300 truncate">
                    Bat: {battingFirstTeam.short} · Bowl: {bowlingFirstTeam.short}
                  </div>
                </div>
                <button
                  type="button"
                  {...fastTap(onSkipCue, { immediate: true })}
                  className="ng-gold-cta px-3.5 min-h-[42px] rounded-xl font-extrabold text-[11px] uppercase tracking-wider inline-flex items-center gap-1 shrink-0 cursor-pointer active:scale-[0.98]"
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                  Next
                </button>
              </div>
            )}
          </div>
        )}

        {/* 3B. POST-TOSS PLAYING XI SQUAD CARD (Both teams, auto-switching Home -> Away + manual tabs) */}
        {cueId === 'squad_intro' && (() => {
          const shownTeam = activeSquadTab === 'home' ? playerTeam : opponentTeam;
          const shownRoles = activeSquadTab === 'home' ? homeRoles : awayRoles;
          return (
            <div className="pointer-events-auto ng-sheet-in mx-auto my-auto w-full max-w-md sm:max-w-lg rounded-2xl bg-[#040914]/92 border border-[#F5C542]/45 shadow-2xl flex flex-col max-h-[66vh] overflow-hidden">
              <div className="h-1 bg-gradient-to-r from-[#F5C542] via-[#FDE047] to-[#F5C542] shrink-0" />
              <div className="px-3.5 pt-2.5 pb-2 border-b border-white/10 shrink-0 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <TeamCrest teamId={shownTeam.id} size="xs" />
                    <div className="min-w-0">
                      <div className="text-[9px] font-mono-num uppercase tracking-[0.16em] text-[#F5C542]">
                        Playing XI · {activeSquadTab === 'home' ? 'Team 1' : 'Team 2'}
                      </div>
                      <div className="font-display text-xl text-white leading-none truncate">
                        {shownTeam.name}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      {...fastTap(() => setManualSquadTab('home'), { immediate: true })}
                      className={`px-3 min-h-[38px] rounded-lg text-[10px] font-extrabold uppercase tracking-wider border cursor-pointer ${
                        activeSquadTab === 'home'
                          ? 'bg-[#F5C542] text-[#060E1F] border-[#F5C542]'
                          : 'bg-white/5 text-slate-300 border-white/15 hover:bg-white/10'
                      }`}
                    >
                      {playerTeam.short}
                    </button>
                    <button
                      type="button"
                      {...fastTap(() => setManualSquadTab('away'), { immediate: true })}
                      className={`px-3 min-h-[38px] rounded-lg text-[10px] font-extrabold uppercase tracking-wider border cursor-pointer ${
                        activeSquadTab === 'away'
                          ? 'bg-[#F5C542] text-[#060E1F] border-[#F5C542]'
                          : 'bg-white/5 text-slate-300 border-white/15 hover:bg-white/10'
                      }`}
                    >
                      {opponentTeam.short}
                    </button>
                  </div>
                </div>
              </div>

              <div className="p-2.5 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {shownRoles.squad.slice(0, 11).map((pl, idx) => {
                  const isCap = pl.id === shownRoles.captain.id;
                  const isVc = pl.id === shownRoles.viceCaptain.id;
                  const isWk = pl.id === shownRoles.wicketkeeper.id;
                  return (
                    <div
                      key={pl.id}
                      className="flex items-center justify-between gap-2 rounded-lg bg-[#081226] border border-white/10 px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[10px] font-mono-num text-slate-400 w-4 shrink-0">
                          {idx + 1}.
                        </span>
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold text-white truncate">
                            {pl.name}
                          </div>
                          <div className="text-[9px] text-slate-400 truncate">{pl.role}</div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {isCap && (
                          <span className="px-1.5 py-0.5 rounded bg-[#F5C542] text-[#060E1F] text-[9px] font-black leading-none">
                            C
                          </span>
                        )}
                        {isVc && (
                          <span className="px-1.5 py-0.5 rounded bg-sky-400/25 border border-sky-300/50 text-sky-200 text-[9px] font-black leading-none">
                            VC
                          </span>
                        )}
                        {isWk && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-400/25 border border-emerald-300/50 text-emerald-200 text-[9px] font-black leading-none">
                            WK
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {/* 4. COMPACT 11-PLAYER FIELDING TEAM WALKOUT BADGE */}
        {cueId === 'team_walkout' && (
          <div className="ng-fade-up mx-auto max-w-sm rounded-2xl bg-[#040914]/88 border border-white/15 px-3.5 py-2 flex items-center gap-2.5 shadow-xl">
            <TeamCrest teamId={bowlingFirstTeam.id} size="xs" />
            <div className="min-w-0">
              <div className="text-[9px] font-mono-num uppercase tracking-[0.14em] text-[#F5C542]">
                Fielding XI Taking the Ground
              </div>
              <div className="font-display text-xl text-white leading-none truncate">
                {bowlingFirstTeam.name}
              </div>
            </div>
          </div>
        )}

        {/* 5. COMPACT OPENING BATTERS + BOWLER STRIP */}
        {cueId === 'batsman_walkout' && (
          <div className="ng-fade-up mx-auto w-full max-w-md rounded-2xl bg-[#040914]/88 border border-[#F5C542]/40 px-3.5 py-2 shadow-xl">
            <div className="flex items-center justify-between gap-2 text-[9px] font-mono-num uppercase tracking-[0.14em] text-[#F5C542] mb-1">
              <span>{battingFirstTeam.short} Openers</span>
              <span className="text-sky-300 truncate">Bowler: {currentBowler.name}</span>
            </div>
            <div className="flex items-center justify-between gap-3 text-xs font-bold text-white">
              <span className="truncate">1. {openingBatter.name}</span>
              <span className="text-slate-500">·</span>
              <span className="truncate">2. {openingNonStriker.name}</span>
            </div>
          </div>
        )}

        {/* WICKET CROSSING: Dismissed batter walks off past incoming new batter */}
        {cueId === 'batter_crossing' && wicketCrossing && (
          <div className="ng-fade-up mx-auto w-full max-w-md rounded-2xl bg-[#040914]/90 border border-[#F5C542]/45 px-3 py-2.5 shadow-xl mb-1">
            <div className="grid grid-cols-2 gap-2.5 items-center">
              <div className="min-w-0 pr-2 border-r border-white/12">
                <div className="flex items-center gap-1.5 text-[9px] font-mono-num font-bold uppercase tracking-[0.12em] text-red-400">
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                  <span className="truncate">Out · {wicketCrossing.dismissal}</span>
                </div>
                <div className="font-display text-lg sm:text-xl text-slate-200 leading-tight truncate mt-0.5">
                  {wicketCrossing.outName}
                </div>
                <div className="text-[10px] font-mono-num text-slate-400 tabular-nums">
                  {wicketCrossing.outRuns} ({wicketCrossing.outBalls}b)
                </div>
              </div>
              <div className="min-w-0 text-right">
                <div className="flex items-center justify-end gap-1.5 text-[9px] font-mono-num font-bold uppercase tracking-[0.12em] text-[#78FF06]">
                  <span className="truncate">No. {wicketCrossing.incoming.battingOrder} Incoming</span>
                  <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#78FF06] shrink-0" />
                </div>
                <div className="font-display text-lg sm:text-xl text-white leading-tight truncate mt-0.5">
                  {wicketCrossing.incoming.name}
                </div>
                <div className="text-[10px] font-mono-num text-[#F5C542] tabular-nums truncate">
                  {wicketCrossing.incoming.handedness} · AVG {wicketCrossing.incoming.career.average.toFixed(1)} · SR {wicketCrossing.incoming.career.strikeRate.toFixed(0)}
                </div>
              </div>
            </div>
          </div>
        )}

        {cueId === 'practice_intro' && (
          <div className="ng-fade-up mx-auto w-full max-w-xs rounded-2xl bg-[#040914]/88 border border-[#F5C542]/45 px-4 py-2.5 text-center shadow-xl">
            <div className="text-[9px] font-mono-num uppercase tracking-[0.18em] text-[#F5C542]">
              Practice Nets
            </div>
            <div className="font-display text-2xl text-white leading-none mt-0.5">
              {stadium.name}
            </div>
          </div>
        )}

        {(cueId === 'fifty_celebration' || cueId === 'century_celebration') && centuryBatter && (
          <div
            className={`pointer-events-auto ng-fade-up mx-auto w-fit max-w-[94vw] rounded-2xl bg-[#040914]/90 border px-4 py-2 shadow-xl ${
              cueId === 'century_celebration' ? 'border-[#F5C542]' : 'border-sky-400/80'
            }`}
          >
            <div className="flex items-center justify-center gap-2.5">
              <span
                className={`inline-flex items-center justify-center px-2 py-0.5 rounded-md text-[#060E1F] font-mono-num text-[11px] font-black tracking-wider shrink-0 ${
                  cueId === 'century_celebration' ? 'bg-[#F5C542]' : 'bg-sky-400'
                }`}
              >
                {cueId === 'century_celebration' ? '100' : '50'}
              </span>
              <div className="min-w-0 text-center">
                <div className="font-display text-xl sm:text-2xl text-white leading-none tracking-wide truncate">
                  {cueId === 'century_celebration' ? 'CENTURY!' : 'HALF-CENTURY!'} ·{' '}
                  {centuryBatter.name.toUpperCase()} — {centuryBatter.runs}* ({centuryBatter.balls}b)
                </div>
                <div className="text-[10px] font-mono-num text-amber-200/90 mt-0.5 truncate">
                  {centuryBatter.teamShort} · {centuryBatter.fours}×4 · {centuryBatter.sixes}×6
                </div>
              </div>
            </div>
          </div>
        )}

        {cueId === 'match_win' && winSummary && (() => {
          const winningTeam =
            winSummary.didWin === true
              ? playerTeam
              : winSummary.didWin === false
                ? opponentTeam
                : null;
          const trophyCupLabel =
            tournamentFormatId === 'odi_wc'
              ? 'THE ODI WORLD CUP'
              : tournamentFormatId === 't20_wc'
                ? 'THE T20 WORLD CUP'
                : 'THE KNOCKOUT CUP';
          const compactHeadline = !winningTeam
            ? 'MATCH TIED!'
            : championTheme
              ? `${winningTeam.name.toUpperCase()} WIN ${trophyCupLabel}!`
              : `${winningTeam.name.toUpperCase()} WIN!`;
          const accentHex = championTheme ? championTheme.primaryHex : '#F5C542';
          return (
            <div
              className="pointer-events-auto ng-fade-up mx-auto w-fit max-w-[94vw] rounded-2xl bg-[#040914]/88 border px-3.5 py-2 shadow-xl"
              style={{ borderColor: accentHex }}
            >
              <div className="flex items-center justify-center gap-2.5">
                {winningTeam ? (
                  <TeamCrest teamId={winningTeam.id} size="xs" />
                ) : (
                  <Trophy className="w-4 h-4 shrink-0" style={{ color: accentHex }} />
                )}
                <div className="min-w-0 text-center">
                  <div className="font-display text-xl sm:text-2xl text-white leading-none tracking-wide truncate">
                    {compactHeadline}
                  </div>
                  <div className="text-[10px] font-mono-num text-slate-300 mt-0.5 truncate">
                    {playerTeam.short} {winSummary.playerRuns}/{winSummary.playerWickets} vs{' '}
                    {opponentTeam.short} {winSummary.opponentRuns}/{winSummary.opponentWickets}
                    {motm ? ` · MOTM: ${motm.name}` : ''}
                  </div>
                </div>
                <Trophy className="w-4 h-4 shrink-0" style={{ color: accentHex }} />
              </div>
            </div>
          );
        })()}
      </div>

      {/* Slim Bottom Progress Bar ONLY (no ON AIR voice ticker) */}
      <div className="bg-[#040914]/70 px-safe pt-1.5 pb-safe shrink-0">
        <div className="h-1 w-full rounded-full bg-white/15 overflow-hidden">
          <div
            className="h-full bg-[#F5C542] transition-[width] duration-75 ease-linear"
            style={{
              width: `${
                cueId === 'toss_ceremony'
                  ? tossPhase === 'calling'
                    ? 35
                    : tossPhase === 'flipping'
                      ? 65
                      : tossPhase === 'winner_choice'
                        ? 85
                        : 100
                  : Math.round(Math.max(0, Math.min(1, progress)) * 100)
              }%`,
            }}
          />
        </div>
      </div>
    </div>
  );
}
