import { useState } from 'react';
import { Award, Crown, FileText, Flame, Home, Lock, RotateCcw, Sparkles } from 'lucide-react';
import { formatOvers, getStadium, getTeam } from '../../game/data';
import { formatScoreLine } from '../../game/tournamentEngine';
import { TOURNAMENT_CELEBRATION_THEMES } from '../../game/tournamentTrophies';
import type { TournamentState } from '../../game/types';
import { fastTap } from '../../utils/touchUtils';
import { ScorecardModal, TeamCrest } from './TournamentShared';
import { TournamentTrophy3D } from './TournamentTrophy3D';

interface TournamentChampionViewProps {
  tournament: TournamentState;
  onGoToOverview: () => void;
  onStartNewTournament: () => void;
  onBackToMenu: () => void;
}

export function TournamentChampionView({
  tournament,
  onGoToOverview,
  onStartNewTournament,
  onBackToMenu,
}: TournamentChampionViewProps) {
  const [showFinalScorecard, setShowFinalScorecard] = useState(false);

  const finalFixture = tournament.fixtures.find((f) => f.stage === 'FINAL');
  const isCompleted = tournament.stage === 'COMPLETED' && Boolean(tournament.championId);

  if (!isCompleted || !tournament.championId) {
    return (
      <div className="rounded-2xl border border-white/15 bg-[#0A152C] p-6 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-[#FFC20F]/10 border border-[#FFC20F]/35 flex items-center justify-center mx-auto">
          <Lock className="w-7 h-7 text-[#FFC20F]" />
        </div>
        <div>
          <h2 className="font-display text-3xl text-white uppercase">Champion Presentation Locked</h2>
          <p className="text-xs text-slate-300 mt-1.5 max-w-sm mx-auto leading-relaxed">
            The trophy ceremony unlocks after the Grand Final concludes. Progress through all
            scheduled matches starting from Match {tournament.currentMatchNumber}.
          </p>
        </div>
        <button
          type="button"
          {...fastTap(onGoToOverview)}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-lg uppercase tracking-wider cursor-pointer"
        >
          Back to Overview
        </button>
      </div>
    );
  }

  const champion = getTeam(tournament.championId);
  const runnerUp = tournament.runnerUpId ? getTeam(tournament.runnerUpId) : null;
  const finalStadium = finalFixture ? getStadium(finalFixture.stadiumId) : null;

  // Semifinalists (losers of SF1 & SF2)
  const sfLosers = tournament.fixtures
    .filter((f) => f.stage === 'SF' && f.status === 'completed' && f.winnerId)
    .map((f) => (f.teamAId === f.winnerId ? f.teamBId : f.teamAId))
    .filter((id): id is string => Boolean(id))
    .map((id) => getTeam(id).name);

  const leaders = tournament.playerLeaders;
  const pott = leaders[0] ?? null;
  const topBowl =
    [...leaders].sort(
      (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded
    )[0] ?? null;
  const longestSixPlayer =
    [...leaders].sort((a, b) => b.longestSixM - a.longestSixM)[0] ?? null;

  const pottStrikeRate =
    pott && pott.ballsFaced > 0 ? ((pott.runs / pott.ballsFaced) * 100).toFixed(1) : '0.0';
  const topBowlEcon =
    topBowl && topBowl.ballsBowled > 0
      ? ((topBowl.runsConceded / topBowl.ballsBowled) * 6).toFixed(1)
      : '0.0';

  const celebrationTheme = TOURNAMENT_CELEBRATION_THEMES[tournament.formatId];

  return (
    <div className="space-y-3.5 pb-4">
      {/* Floodlit Stadium Champion Hero with Tournament-Specific 3D Trophy & Celebration */}
      <section
        className="rounded-3xl border bg-[#081021] overflow-hidden relative shadow-2xl"
        style={{ borderColor: celebrationTheme.primaryHex }}
      >
        {finalStadium && (
          <img
            src={finalStadium.image}
            alt={finalStadium.name}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover opacity-35"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(180deg, rgba(8,16,33,0.78) 0%, ${celebrationTheme.glowRgba} 46%, #070D19 100%)`,
          }}
        />

        <div className="relative z-10 px-4 pt-4 pb-5 text-center">
          <div
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-0.5 text-[10px] font-mono-num font-bold uppercase tracking-[0.16em]"
            style={{
              borderColor: celebrationTheme.primaryHex,
              color: celebrationTheme.primaryHex,
              backgroundColor: 'rgba(6, 14, 31, 0.72)',
            }}
          >
            <Sparkles className="w-3 h-3" />
            {celebrationTheme.ceremonyBadge}
          </div>

          <div className="mt-2.5 flex items-center justify-center gap-3">
            <TournamentTrophy3D
              formatId={tournament.formatId}
              className="w-44 h-44 sm:w-52 sm:h-52 mx-auto"
            />
          </div>

          <div className="mt-1 flex items-center justify-center gap-2">
            <TeamCrest teamId={champion.id} size="xs" />
            <span className="text-[11px] font-mono-num uppercase tracking-[0.16em] text-slate-200">
              {celebrationTheme.trophyTitle} · {tournament.name}
            </span>
          </div>

          <h2 className="font-display text-4xl sm:text-[42px] tracking-wider leading-none mt-2 uppercase">
            <span className="text-white">{champion.name.toUpperCase()} — </span>
            <span style={{ color: celebrationTheme.primaryHex }}>
              {celebrationTheme.championHeadline}!
            </span>
          </h2>
        </div>
      </section>

      {/* Final Match Score Card */}
      {finalFixture && (
        <section className="rounded-2xl border border-white/15 bg-[#09142B] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-display text-base tracking-wider text-white uppercase mx-auto">
              FINAL MATCH SCORE
            </span>
          </div>

          <div className="space-y-2 border-t border-white/10 pt-2.5">
            {[
              { id: finalFixture.teamAId, score: finalFixture.scoreA },
              { id: finalFixture.teamBId, score: finalFixture.scoreB },
            ].map((side, i) => {
              if (!side.id) return null;
              const team = getTeam(side.id);
              return (
                <div key={i} className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <TeamCrest teamId={team.id} size="sm" />
                    <span className="font-display text-xl text-white tracking-wide uppercase truncate">
                      {team.name}
                    </span>
                  </div>
                  <div className="font-mono-num text-base font-bold text-[#FFE066] shrink-0">
                    {formatScoreLine(side.score)}{' '}
                    {side.score && (
                      <span className="text-xs text-slate-300 font-normal">
                        ({formatOvers(side.score.balls)} ov)
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="rounded-lg bg-gradient-to-r from-[#D99B06] via-[#FFC20F] to-[#D99B06] py-1.5 px-3 text-center font-display text-base tracking-wider text-[#081021] uppercase shadow">
            {finalFixture.summaryText ?? `${champion.name} won the final`}
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              {...fastTap(() => setShowFinalScorecard(true))}
              className="text-[11px] font-semibold text-[#FFC20F] hover:text-amber-300 inline-flex items-center gap-1 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              View Full Final Scorecard
            </button>
          </div>
        </section>
      )}

      {/* Unified Tournament Leaders & Awards */}
      <section className="rounded-2xl border border-white/15 bg-[#09142B] p-3.5 space-y-2.5">
        <div className="font-display text-base tracking-wider text-white uppercase text-center border-b border-white/10 pb-1.5">
          TOURNAMENT LEADERS & AWARDS
        </div>

        <div className="space-y-2.5 text-xs">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full border border-[#FFC20F]/70 bg-[#FFC20F]/12 flex items-center justify-center shrink-0">
              <Award className="w-4 h-4 text-[#FFC20F]" />
            </div>
            <div className="text-slate-200 leading-snug">
              <span className="font-semibold text-white">Player of the Tournament:</span>{' '}
              {pott ? `${pott.name} (${pott.runs} Runs, SR ${pottStrikeRate})` : '—'}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full border border-[#FFC20F]/70 bg-[#FFC20F]/12 flex items-center justify-center shrink-0">
              <Crown className="w-4 h-4 text-[#FFC20F]" />
            </div>
            <div className="text-slate-200 leading-snug">
              <span className="font-semibold text-white">Leading Wicket-Taker:</span>{' '}
              {topBowl && topBowl.wickets > 0
                ? `${topBowl.name} (${topBowl.wickets} Wkts, Econ ${topBowlEcon})`
                : '—'}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full border border-[#FFC20F]/70 bg-[#FFC20F]/12 flex items-center justify-center shrink-0">
              <Flame className="w-4 h-4 text-[#FFC20F]" />
            </div>
            <div className="text-slate-200 leading-snug">
              <span className="font-semibold text-white">Longest Six:</span>{' '}
              {longestSixPlayer && longestSixPlayer.longestSixM > 0
                ? `${longestSixPlayer.name} (${longestSixPlayer.longestSixM}m)`
                : '—'}
            </div>
          </div>
        </div>
      </section>

      {/* Final Standings Summary Strip */}
      <section className="rounded-xl border border-white/15 bg-[#09142B] px-3.5 py-2.5 text-center space-y-1">
        <div className="font-display text-sm tracking-wider text-white uppercase">
          FINAL STANDINGS
        </div>
        <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-200 flex-wrap">
          <TeamCrest teamId={champion.id} size="xs" />
          <span>
            <strong className="text-[#FFE066]">1st:</strong> {champion.name}
          </span>
          {runnerUp && (
            <span>
              · <strong className="text-white">2nd:</strong> {runnerUp.name}
            </span>
          )}
          {sfLosers.length > 0 && (
            <span>
              · <strong className="text-slate-300">Semifinalists:</strong> {sfLosers.join(', ')}
            </span>
          )}
        </div>
      </section>

      {/* Stacked Broadcast CTAs */}
      <div className="space-y-2.5 pt-1">
        <button
          type="button"
          {...fastTap(onStartNewTournament)}
          className="w-full min-h-[48px] rounded-xl bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-xl tracking-wider uppercase inline-flex items-center justify-center gap-2 shadow-lg cursor-pointer"
        >
          <RotateCcw className="w-4 h-4 stroke-[2.5]" />
          START NEW TOURNAMENT
        </button>
        <button
          type="button"
          {...fastTap(onBackToMenu)}
          className="w-full min-h-[46px] rounded-xl border border-[#FFC20F]/55 bg-[#081021] text-white font-display text-lg tracking-wider uppercase inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <Home className="w-4 h-4 text-[#FFC20F]" />
          MAIN MENU
        </button>
      </div>

      {showFinalScorecard && finalFixture && (
        <ScorecardModal
          fixture={finalFixture}
          onClose={() => setShowFinalScorecard(false)}
        />
      )}
    </div>
  );
}
