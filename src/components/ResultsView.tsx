import { useMemo, useState } from 'react';
import { ArrowRight, Award, ClipboardList, Home, MapPin, RotateCcw, Target, Trophy } from 'lucide-react';
import { computePlayerOfTheMatch, getTeamMatchRoles } from '../game/cinematics/cinematicEngine';
import { formatOvers, getStadium, getTeam } from '../game/data';
import type { BallRecord, Handedness, MatchResultSummary } from '../game/types';
import { WagonWheel } from './WagonWheel';
import { TeamCrest } from './tournament/TournamentShared';
import { fastTap } from '../utils/touchUtils';

interface ResultsViewProps {
  result: MatchResultSummary;
  handedness: Handedness;
  onPlayAgain: () => void;
  onMenu: () => void;
  onReturnToTournament?: () => void;
}

interface OverSummaryRow {
  overNum: number;
  bowler: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  balls: BallRecord[];
}

interface BowlerSummaryRow {
  name: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
}

function buildOverRows(balls: BallRecord[]): OverSummaryRow[] {
  const map = new Map<number, OverSummaryRow>();
  for (const b of balls) {
    let row = map.get(b.over);
    if (!row) {
      row = {
        overNum: b.over,
        bowler: b.bowlerName || 'Bowler',
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        balls: [],
      };
      map.set(b.over, row);
    }
    row.runs += b.runs;
    if (b.dismissal) row.wickets += 1;
    if (!b.isWide && !b.isNoBall) row.legalBalls += 1;
    if (b.bowlerName) row.bowler = b.bowlerName;
    row.balls.push(b);
  }
  return Array.from(map.values()).sort((a, b) => a.overNum - b.overNum);
}

function buildBowlerRows(balls: BallRecord[]): BowlerSummaryRow[] {
  const map = new Map<string, BowlerSummaryRow>();
  for (const b of balls) {
    const key = b.bowlerName || 'Attack';
    let row = map.get(key);
    if (!row) {
      row = { name: key, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 };
      map.set(key, row);
    }
    row.runs += b.runs;
    if (b.dismissal) row.wickets += 1;
    if (b.isWide) row.wides += 1;
    else if (b.isNoBall) row.noBalls += 1;
    else row.legalBalls += 1;
  }
  return Array.from(map.values());
}

function renderBallPill(b: BallRecord, key: number) {
  return (
    <span
      key={key}
      title={
        b.isWide
          ? 'Wide'
          : b.isNoBall
            ? 'No Ball'
            : b.dismissal
              ? `OUT (${b.dismissal})`
              : `${b.runs} run${b.runs === 1 ? '' : 's'}`
      }
      className={`h-6 rounded-full text-[10px] font-bold font-mono-num flex items-center justify-center shrink-0 ${
        b.isWide || b.isNoBall ? 'min-w-[26px] px-1' : 'w-6'
      } ${
        b.isWide
          ? 'bg-sky-400 text-[#060E1F]'
          : b.isNoBall
            ? 'bg-amber-300 text-[#060E1F]'
            : b.dismissal
              ? 'bg-red-600 text-white'
              : b.isSix
                ? 'bg-[#F5C542] text-[#060E1F]'
                : b.isFour
                  ? 'bg-emerald-400 text-[#060E1F]'
                  : 'bg-white/12 text-slate-200'
      }`}
    >
      {b.isWide ? 'WD' : b.isNoBall ? 'NB' : b.dismissal ? 'W' : b.runs}
    </span>
  );
}

export function ResultsView({
  result,
  handedness,
  onPlayAgain,
  onMenu,
  onReturnToTournament,
}: ResultsViewProps) {
  const [activeTab, setActiveTab] = useState<'overview' | 'scorecard'>('overview');

  const playerTeam = getTeam(result.config.playerTeamId);
  const opponentTeam = getTeam(result.config.opponentTeamId);
  const stadium = getStadium(result.config.stadiumId);
  const playerOfMatch = useMemo(
    () =>
      result.config.mode !== 'nets'
        ? computePlayerOfTheMatch(result, playerTeam, opponentTeam)
        : null,
    [result, playerTeam, opponentTeam]
  );
  const winningCaptain = useMemo(() => {
    if (result.config.mode === 'nets' || result.didWin === null) return null;
    const winner = result.didWin ? playerTeam : opponentTeam;
    return { team: winner, name: getTeamMatchRoles(winner.short).captain.name };
  }, [result.config.mode, result.didWin, playerTeam, opponentTeam]);

  const strikeRate =
    result.playerBalls > 0 ? ((result.playerRuns / result.playerBalls) * 100).toFixed(1) : '0.0';
  const battingBalls = useMemo(
    () => result.ballLog.filter((b) => b.role === 'batting'),
    [result.ballLog]
  );
  const bowlingBalls = useMemo(
    () => result.ballLog.filter((b) => b.role === 'bowling'),
    [result.ballLog]
  );

  const battingOvers = useMemo(() => buildOverRows(battingBalls), [battingBalls]);
  const bowlingOvers = useMemo(() => buildOverRows(bowlingBalls), [bowlingBalls]);
  const oppBowlers = useMemo(() => buildBowlerRows(battingBalls), [battingBalls]);
  const myBowlers = useMemo(() => buildBowlerRows(bowlingBalls), [bowlingBalls]);

  const extrasBat = useMemo(
    () => battingBalls.filter((b) => b.isWide || b.isNoBall).length,
    [battingBalls]
  );
  const extrasBowl = useMemo(
    () => bowlingBalls.filter((b) => b.isWide || b.isNoBall).length,
    [bowlingBalls]
  );
  const dotCount = useMemo(
    () => battingBalls.filter((b) => !b.isWide && !b.isNoBall && b.runs === 0 && !b.dismissal).length,
    [battingBalls]
  );

  const headlineColor =
    result.didWin === true
      ? 'text-[#F5C542]'
      : result.didWin === false
        ? 'text-red-400'
        : 'text-white';

  const renderInningsScorecard = (
    teamId: string,
    teamName: string,
    runs: number,
    wickets: number,
    legalBalls: number,
    extras: number,
    overs: OverSummaryRow[],
    bowlers: BowlerSummaryRow[]
  ) => (
    <div className="rounded-2xl border border-white/12 bg-[#071226] overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3 bg-[#0E1D3A] border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <TeamCrest teamId={teamId} size="xs" />
          <span className="text-xs font-extrabold uppercase tracking-wider text-white truncate">
            {teamName} Innings
          </span>
        </div>
        <div className="font-mono-num text-sm font-bold text-[#F5C542] shrink-0">
          {runs}/{wickets}{' '}
          <span className="text-xs font-normal text-slate-400">({formatOvers(legalBalls)} ov)</span>
        </div>
      </div>

      {/* Over-by-over breakdown */}
      {overs.length > 0 ? (
        <div className="divide-y divide-white/8">
          {overs.map((ov) => (
            <div key={ov.overNum} className="px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-mono-num font-bold text-slate-200">
                  Over {ov.overNum + 1}{' '}
                  <span className="text-slate-400 font-normal">· {ov.bowler}</span>
                </div>
                <div className="flex items-center gap-1 flex-wrap mt-1.5">
                  {ov.balls.map((b, idx) => renderBallPill(b, idx))}
                </div>
              </div>
              <div className="text-right shrink-0 font-mono-num">
                <div className="text-sm font-bold text-white">
                  {ov.runs}/{ov.wickets}
                </div>
                <div className="text-[10px] text-slate-400">runs</div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="px-4 py-5 text-center text-xs text-slate-400">
          No ball-by-ball records for this innings.
        </div>
      )}

      {/* Bowling Figures Table */}
      {bowlers.length > 0 && (
        <div className="px-4 py-3 border-t border-white/10 bg-[#050C1B]">
          <div className="grid grid-cols-12 text-[10px] uppercase tracking-wider text-slate-400 pb-1.5 border-b border-white/8">
            <div className="col-span-5">Bowler</div>
            <div className="col-span-2 text-right">O</div>
            <div className="col-span-2 text-right">R</div>
            <div className="col-span-1 text-right">W</div>
            <div className="col-span-2 text-right">ECON</div>
          </div>
          <div className="divide-y divide-white/6">
            {bowlers.map((bw) => {
              const econ =
                bw.legalBalls > 0 ? ((bw.runs / bw.legalBalls) * 6).toFixed(1) : '0.0';
              return (
                <div key={bw.name} className="grid grid-cols-12 py-1.5 text-xs items-center">
                  <div className="col-span-5 text-slate-200 font-medium truncate pr-2">
                    {bw.name}
                  </div>
                  <div className="col-span-2 text-right font-mono-num text-slate-400">
                    {formatOvers(bw.legalBalls)}
                  </div>
                  <div className="col-span-2 text-right font-mono-num text-slate-200">
                    {bw.runs}
                  </div>
                  <div className="col-span-1 text-right font-mono-num font-bold text-[#F5C542]">
                    {bw.wickets}
                  </div>
                  <div className="col-span-2 text-right font-mono-num text-slate-400">{econ}</div>
                </div>
              );
            })}
          </div>
          {extras > 0 && (
            <div className="mt-2 pt-2 border-t border-white/8 text-[11px] font-mono-num text-slate-400 flex justify-between">
              <span>Extras (WD/NB)</span>
              <span className="text-slate-200 font-semibold">{extras}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-[var(--app-height,100dvh)] bg-[#060E1F] text-white px-safe sm:px-8 pt-safe pb-safe max-w-5xl mx-auto">
      {/* BROADCAST RESULT HERO CARD */}
      <div className="rounded-3xl border border-[#F5C542]/35 bg-[#081226] overflow-hidden shadow-[0_20px_50px_rgba(0,0,0,0.65)] ng-fade-up">
        <div className="relative h-44 sm:h-52">
          <img
            src={stadium.image}
            alt={stadium.name}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#081226] via-[#081226]/72 to-[#060E1F]/35" />

          <div className="absolute top-3 left-4 right-4 flex items-center justify-between gap-2 text-[10px] sm:text-xs font-mono-num">
            <span className="inline-flex items-center gap-1.5 text-slate-200 min-w-0 truncate">
              <MapPin className="w-3.5 h-3.5 text-[#F5C542] shrink-0" />
              <span className="truncate">
                {stadium.name} · {stadium.city}
              </span>
            </span>
            {result.earnedNewRecord && (
              <span className="px-2 py-0.5 rounded bg-[#F5C542] text-[#060E1F] font-extrabold uppercase tracking-wider shrink-0">
                New High Score
              </span>
            )}
          </div>

          <div className="absolute inset-x-0 bottom-0 p-4 sm:p-6 flex items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[10px] font-mono-num uppercase tracking-[0.2em] text-[#F5C542]">
                {result.config.mode === 'nets'
                  ? 'Practice Session Complete'
                  : result.config.mode === 'tournament'
                    ? 'Tournament Match Result'
                    : result.config.mode === 'scenario'
                      ? 'Scenario Result'
                      : 'Match Result'}
              </div>
              <h1 className={`font-display text-4xl sm:text-6xl leading-none mt-1 ${headlineColor}`}>
                {result.title}
              </h1>
              <p className="text-xs sm:text-sm text-slate-200 mt-1">{result.subtitle}</p>
            </div>
            {result.didWin === true && (
              <div className="w-14 h-14 rounded-2xl bg-[#F5C542]/18 border border-[#F5C542]/50 flex items-center justify-center shrink-0">
                <Trophy className="w-8 h-8 text-[#F5C542]" />
              </div>
            )}
          </div>
        </div>

        {/* Side-by-Side VS Scoreboard */}
        <div className="grid grid-cols-2 divide-x divide-white/10 border-t border-white/10 bg-[#071226]">
          <div className="p-4 flex items-center gap-3">
            <TeamCrest teamId={playerTeam.id} size="md" />
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-300 truncate">
                {playerTeam.name}
              </div>
              <div className="font-display text-3xl sm:text-4xl text-white leading-none tabular-nums mt-0.5">
                {result.playerRuns}/{result.playerWickets}
              </div>
              <div className="text-[11px] font-mono-num text-slate-400">
                {formatOvers(result.playerBalls)} ov
              </div>
            </div>
          </div>

          {result.config.mode !== 'nets' ? (
            <div className="p-4 flex items-center justify-end gap-3 text-right">
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-slate-300 truncate">
                  {opponentTeam.name}
                </div>
                <div className="font-display text-3xl sm:text-4xl text-white leading-none tabular-nums mt-0.5">
                  {result.opponentRuns}/{result.opponentWickets}
                </div>
                <div className="text-[11px] font-mono-num text-slate-400">
                  {formatOvers(result.opponentBalls)} ov
                </div>
              </div>
              <TeamCrest teamId={opponentTeam.id} size="md" />
            </div>
          ) : (
            <div className="p-4 flex flex-col justify-center items-end text-right">
              <div className="text-[11px] font-semibold text-slate-300">Perfect Timing</div>
              <div className="font-display text-3xl sm:text-4xl text-[#F5C542] leading-none tabular-nums mt-0.5">
                {result.bestTimingCount}
              </div>
              <div className="text-[11px] text-slate-400">sweet-spot hits</div>
            </div>
          )}
        </div>

        {/* Key Match Stats Strip */}
        <div className="grid grid-cols-4 divide-x divide-white/10 border-t border-white/10 bg-[#050C1B] text-center">
          <div className="py-3 px-1">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">SR</div>
            <div className="font-mono-num text-sm sm:text-base font-bold text-white mt-0.5">
              {strikeRate}
            </div>
          </div>
          <div className="py-3 px-1">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">4s / 6s</div>
            <div className="font-mono-num text-sm sm:text-base font-bold text-[#F5C542] mt-0.5">
              {result.fours}/{result.sixes}
            </div>
          </div>
          <div className="py-3 px-1">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">Max Six</div>
            <div className="font-mono-num text-sm sm:text-base font-bold text-white mt-0.5">
              {result.longestSixM > 0 ? `${result.longestSixM}m` : '—'}
            </div>
          </div>
          <div className="py-3 px-1">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              {result.wicketsTaken > 0 ? 'Wkts' : 'Dots'}
            </div>
            <div className="font-mono-num text-sm sm:text-base font-bold text-emerald-300 mt-0.5">
              {result.wicketsTaken > 0 ? result.wicketsTaken : dotCount}
            </div>
          </div>
        </div>

        {/* Dynamic Player of the Match & Winning Captain Strip */}
        {playerOfMatch && (
          <div className="border-t border-[#F5C542]/28 bg-[#0B1730] px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#F5C542]/18 border border-[#F5C542]/50 flex items-center justify-center shrink-0">
                <Award className="w-5 h-5 text-[#F5C542]" />
              </div>
              <div className="min-w-0">
                <div className="text-[9px] font-mono-num uppercase tracking-[0.18em] text-[#F5C542]">
                  Player of the Match
                </div>
                <div className="text-sm sm:text-base font-extrabold text-white truncate">
                  {playerOfMatch.name}
                </div>
                <div className="text-[11px] text-slate-300 truncate">
                  {playerOfMatch.teamName} · {playerOfMatch.role}
                  {winningCaptain ? ` · Winning Capt: ${winningCaptain.name}` : ''}
                </div>
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="font-display text-2xl sm:text-3xl text-[#F5C542] leading-none tabular-nums">
                {playerOfMatch.headlineStat}
              </div>
              <div className="text-[10px] font-mono-num text-slate-300 mt-0.5">
                {playerOfMatch.secondaryStat}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* OVERVIEW / FULL SCORECARD TAB SWITCHER */}
      <div className="mt-5 grid grid-cols-2 gap-1.5 rounded-2xl bg-[#071226] border border-white/12 p-1">
        <button
          type="button"
          {...fastTap(() => setActiveTab('overview'))}
          className={`min-h-[44px] rounded-xl text-xs font-bold uppercase tracking-wider inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            activeTab === 'overview'
              ? 'bg-[#F5C542] text-[#060E1F]'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          <Target className="w-4 h-4" />
          Overview
        </button>
        <button
          type="button"
          {...fastTap(() => setActiveTab('scorecard'))}
          className={`min-h-[44px] rounded-xl text-xs font-bold uppercase tracking-wider inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
            activeTab === 'scorecard'
              ? 'bg-[#F5C542] text-[#060E1F]'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          <ClipboardList className="w-4 h-4" />
          Full Scorecard
        </button>
      </div>

      {activeTab === 'overview' ? (
        <div className="mt-4 grid grid-cols-1 md:grid-cols-5 gap-4">
          <div className="md:col-span-2 rounded-2xl border border-white/12 bg-[#081226] p-5 flex flex-col items-center">
            <div className="w-full flex items-center justify-between mb-3">
              <h2 className="font-display text-2xl text-white">Shot Wagon Wheel</h2>
              <span className="text-[11px] font-mono-num text-[#F5C542]">{handedness}</span>
            </div>
            <WagonWheel
              balls={battingBalls}
              fieldPreset={result.config.fieldPreset}
              handedness={handedness}
              size={216}
              highlightLast={false}
            />
            <div className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-[#F5C542] inline-block" /> Six
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-emerald-400 inline-block" /> Four
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-sky-400 inline-block" /> 2–3
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-red-500 inline-block" /> Wicket
              </span>
            </div>
          </div>

          <div className="md:col-span-3 rounded-2xl border border-white/12 bg-[#081226] p-5 flex flex-col">
            <h2 className="font-display text-2xl text-white mb-3">Ball-by-Ball Recap</h2>
            <div className="overflow-y-auto max-h-72 divide-y divide-white/8 pr-1">
              {result.ballLog.length === 0 ? (
                <p className="text-sm text-slate-400 py-8 text-center">No deliveries recorded.</p>
              ) : (
                [...result.ballLog].reverse().map((b, i) => (
                  <div key={i} className="py-2.5 flex items-center justify-between gap-3 text-sm">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono-num text-xs text-slate-400 w-9 shrink-0">
                        {b.over}.{b.ballInOver}
                      </span>
                      {renderBallPill(b, i)}
                      <div className="min-w-0">
                        <div className="text-slate-100 text-xs font-semibold truncate">
                          {b.shotLabel} · {b.deliveryLabel}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {b.timing}
                          {b.distanceM > 0 ? ` · ${b.distanceM}m` : ''} · {b.speedKph} kph
                        </div>
                      </div>
                    </div>
                    <span className="text-[10px] font-mono-num text-slate-400 uppercase shrink-0">
                      {b.role === 'batting' ? 'BAT' : 'BWL'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {renderInningsScorecard(
            playerTeam.id,
            playerTeam.name,
            result.playerRuns,
            result.playerWickets,
            result.playerBalls,
            extrasBat,
            battingOvers,
            oppBowlers
          )}
          {result.config.mode !== 'nets' &&
            renderInningsScorecard(
              opponentTeam.id,
              opponentTeam.name,
              result.opponentRuns,
              result.opponentWickets,
              result.opponentBalls,
              extrasBowl,
              bowlingOvers,
              myBowlers
            )}
        </div>
      )}

      {/* ACTION BUTTONS */}
      <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3 pb-4">
        {onReturnToTournament ? (
          <button
            type="button"
            {...fastTap(onReturnToTournament)}
            className="ng-gold-cta inline-flex items-center justify-center gap-2 min-h-[50px] px-6 rounded-2xl font-extrabold text-sm tracking-wide uppercase cursor-pointer"
          >
            Continue Tournament
            <ArrowRight className="w-4 h-4" />
          </button>
        ) : (
          <button
            type="button"
            {...fastTap(onPlayAgain)}
            className="ng-gold-cta inline-flex items-center justify-center gap-2 min-h-[50px] px-6 rounded-2xl font-extrabold text-sm tracking-wide uppercase cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Play Again
          </button>
        )}
        <button
          type="button"
          {...fastTap(onMenu)}
          className="inline-flex items-center justify-center gap-2 min-h-[50px] px-6 rounded-2xl border border-white/15 bg-[#081226] text-white font-bold text-sm hover:border-[#F5C542]/50 transition-colors cursor-pointer"
        >
          <Home className="w-4 h-4" />
          Main Menu
        </button>
      </div>
    </div>
  );
}
