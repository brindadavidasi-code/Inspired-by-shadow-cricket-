import { useMemo, useState } from 'react';
import { Calendar, FastForward, Lock, Play, Sparkles } from 'lucide-react';
import { getStadium, getTeam } from '../../game/data';
import {
  computeMatchResumeDisplay,
  isSavedMatchForFixture,
} from '../../game/matchPersistence';
import {
  formatScoreLine,
  getNextScheduledFixture,
  isUserMatch,
} from '../../game/tournamentEngine';
import type {
  SavedInProgressMatch,
  TournamentFixture,
  TournamentState,
} from '../../game/types';
import { fastTap } from '../../utils/touchUtils';
import { ScorecardModal, TeamCrest } from './TournamentShared';

interface TournamentFixturesViewProps {
  tournament: TournamentState;
  savedActiveMatch?: SavedInProgressMatch | null;
  onPlayMatch: (fixture: TournamentFixture) => void;
  onContinueMatch?: (fixture: TournamentFixture) => void;
  onSimulateMatch: (fixtureId: string) => void;
  onSimulateToNextUserMatch: () => void;
}

type FixtureFilter = 'ALL' | 'MINE' | 'GROUP_A' | 'GROUP_B' | 'KO';

export function TournamentFixturesView({
  tournament,
  savedActiveMatch,
  onPlayMatch,
  onContinueMatch,
  onSimulateMatch,
  onSimulateToNextUserMatch,
}: TournamentFixturesViewProps) {
  const [filter, setFilter] = useState<FixtureFilter>('ALL');
  const [scorecardFixture, setScorecardFixture] = useState<TournamentFixture | null>(null);

  const nextScheduled = getNextScheduledFixture(tournament);
  const hasUpcomingAIBeforeUser = Boolean(
    nextScheduled && !isUserMatch(nextScheduled, tournament.playerTeamId)
  );

  const filterOptions: Array<{ id: FixtureFilter; label: string }> =
    tournament.formatId === 't20_wc'
      ? [
          { id: 'ALL', label: 'All Matches' },
          { id: 'MINE', label: 'My Matches' },
          { id: 'GROUP_A', label: 'Group A' },
          { id: 'GROUP_B', label: 'Group B' },
          { id: 'KO', label: 'Knockouts' },
        ]
      : tournament.formatId === 'odi_wc'
        ? [
            { id: 'ALL', label: 'All Matches' },
            { id: 'MINE', label: 'My Matches' },
            { id: 'KO', label: 'Knockouts' },
          ]
        : [
            { id: 'ALL', label: 'All Matches' },
            { id: 'MINE', label: 'My Matches' },
          ];

  const filteredFixtures = useMemo(() => {
    return tournament.fixtures.filter((f) => {
      if (filter === 'MINE') {
        return isUserMatch(f, tournament.playerTeamId);
      }
      if (filter === 'GROUP_A') return f.groupId === 'A';
      if (filter === 'GROUP_B') return f.groupId === 'B';
      if (filter === 'KO') return f.stage === 'QF' || f.stage === 'SF' || f.stage === 'FINAL';
      return true;
    });
  }, [filter, tournament.fixtures, tournament.playerTeamId]);

  return (
    <div className="space-y-3.5">
      {/* Gold-bordered Broadcast Filter Pills */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
        {filterOptions.map((opt) => (
          <button
            key={opt.id}
            type="button"
            {...fastTap(() => setFilter(opt.id))}
            className={`min-h-[40px] px-3.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap border transition-colors cursor-pointer ${
              filter === opt.id
                ? 'bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] border-[#FFE066] text-[#081021]'
                : 'bg-[#09142B] border-[#FFC20F]/55 text-slate-200 hover:border-[#FFC20F]'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* AI Catch-Up Helper */}
      {hasUpcomingAIBeforeUser && (
        <div className="rounded-xl border border-[#FFC20F]/40 bg-[#101C36] px-3.5 py-2.5 flex items-center justify-between gap-2.5">
          <div className="text-xs text-slate-200">
            <span className="text-[#FFC20F] font-semibold">Match {nextScheduled?.matchNumber}</span>{' '}
            is an AI fixture ahead of your next game.
          </div>
          <button
            type="button"
            {...fastTap(onSimulateToNextUserMatch)}
            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#FFC20F] text-[#081021] font-bold text-[11px] uppercase tracking-wide inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <FastForward className="w-3.5 h-3.5" />
            Sim to My Match
          </button>
        </div>
      )}

      {/* Fixture Cards */}
      <div className="space-y-3">
        {filteredFixtures.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#09142B] p-8 text-center text-xs text-slate-400">
            <Calendar className="w-7 h-7 text-slate-500 mx-auto mb-2" />
            No fixtures match this filter yet.
          </div>
        ) : (
          filteredFixtures.map((f) => {
            const teamA = f.teamAId ? getTeam(f.teamAId) : null;
            const teamB = f.teamBId ? getTeam(f.teamBId) : null;
            const stadium = getStadium(f.stadiumId);
            const userInvolved = isUserMatch(f, tournament.playerTeamId);
            const isNextMatch = nextScheduled?.id === f.id;
            const hasSavedMatch = isSavedMatchForFixture(savedActiveMatch, tournament, f);
            const matchResume = hasSavedMatch ? computeMatchResumeDisplay(savedActiveMatch) : null;
            const canPlayUserMatch = f.status === 'upcoming' && userInvolved;
            const canSimAI = f.status === 'upcoming' && !userInvolved;
            const teamAIsUser = teamA?.id === tournament.playerTeamId;
            const teamBIsUser = teamB?.id === tournament.playerTeamId;

            if (f.status === 'completed') {
              return (
                <div
                  key={f.id}
                  onClick={() => setScorecardFixture(f)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setScorecardFixture(f);
                  }}
                  className="rounded-2xl border border-white/15 bg-gradient-to-b from-[#0E1B33] via-[#0B172B] to-[#12331D] overflow-hidden shadow-lg cursor-pointer hover:border-white/30 transition-colors"
                >
                  <div className="px-3.5 pt-3 pb-2.5 flex items-center justify-between gap-2">
                    <span className="font-display text-base tracking-wide text-white uppercase truncate">
                      MATCH {f.matchNumber} · {f.groupId === 'ALL' ? 'LEAGUE' : f.groupId === 'KO' ? f.stage : `GROUP ${f.groupId}`} · {stadium.city}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-600 border border-emerald-400/60 font-display text-xs tracking-wider text-white uppercase shrink-0">
                      COMPLETED
                    </span>
                  </div>

                  <div className="px-3.5 pb-2.5 flex items-center justify-center flex-wrap gap-x-2 gap-y-1">
                    {teamA && <TeamCrest teamId={teamA.id} size="sm" />}
                    <div className="font-display text-lg sm:text-2xl text-white tracking-wide text-center leading-tight">
                      <span className="whitespace-nowrap">
                        {teamA?.short ?? 'TBD'} {formatScoreLine(f.scoreA)}
                      </span>{' '}
                      <span className="text-[#FFC20F] text-sm sm:text-base mx-0.5">vs</span>{' '}
                      <span className="whitespace-nowrap">
                        {teamB?.short ?? 'TBD'} {formatScoreLine(f.scoreB)}
                      </span>
                    </div>
                    {teamB && <TeamCrest teamId={teamB.id} size="sm" />}
                  </div>

                  <div className="px-3.5 py-2 bg-gradient-to-r from-[#0E2F1B]/85 via-[#194A29]/85 to-[#0E2F1B]/85 border-t border-white/10 text-center text-xs font-semibold text-white">
                    {f.summaryText}
                    {f.simulatedByAI ? ' (AI Sim)' : ''}
                  </div>
                </div>
              );
            }

            return (
              <div
                key={f.id}
                className={`rounded-2xl border p-3.5 transition-colors ${
                  canPlayUserMatch || hasSavedMatch
                    ? 'border-[#FFC20F] bg-gradient-to-br from-[#2C2512] via-[#121D34] to-[#081021] shadow-[0_0_22px_rgba(255,194,15,0.22)]'
                    : isNextMatch
                      ? 'border-white/25 bg-[#0C1832]'
                      : 'border-white/12 bg-[#09142B]'
                }`}
              >
                {/* Header */}
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="font-display text-base tracking-wide text-white uppercase truncate">
                    MATCH {f.matchNumber} · {f.groupId === 'ALL' ? 'LEAGUE' : f.groupId === 'KO' ? f.stage : `GROUP ${f.groupId}`} · {stadium.city}
                  </span>
                  {f.status === 'locked' && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono-num uppercase px-2 py-0.5 rounded bg-white/5 text-slate-400 shrink-0">
                      <Lock className="w-2.5 h-2.5" />
                      Locked
                    </span>
                  )}
                </div>

                {/* Teams Row */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {teamA && <TeamCrest teamId={teamA.id} size="sm" />}
                    <div className="font-display text-xl sm:text-2xl tracking-wide truncate leading-none">
                      <span className={teamAIsUser ? 'text-[#FFE066]' : 'text-white'}>
                        {teamA ? `${teamA.name.toUpperCase()}${teamAIsUser ? ' (YOU)' : ''}` : 'TBD'}
                      </span>{' '}
                      <span className="text-[#FFC20F] text-base">vs</span>{' '}
                      <span className={teamBIsUser ? 'text-[#FFE066]' : 'text-white'}>
                        {teamB ? `${teamB.name.toUpperCase()}${teamBIsUser ? ' (YOU)' : ''}` : 'TBD'}
                      </span>
                    </div>
                  </div>
                  {teamB && <TeamCrest teamId={teamB.id} size="sm" />}
                </div>

                {matchResume && (
                  <div className="mt-2 rounded-lg border border-[#FFC20F]/45 bg-[#FFC20F]/12 px-2.5 py-1.5 text-xs font-mono-num text-white flex items-center justify-between">
                    <span className="text-[#FFC20F] font-bold">IN PROGRESS</span>
                    <span>
                      {matchResume.battingTeamShort} {matchResume.summaryLine}
                    </span>
                  </div>
                )}

                {/* Bottom Action Strip */}
                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-300">
                    {matchResume
                      ? `Resume at ${matchResume.oversText} ov`
                      : canPlayUserMatch
                        ? 'Ready to Play'
                        : f.status === 'locked'
                          ? 'Awaiting Qualifiers'
                          : 'Scheduled'}
                  </span>

                  {matchResume && onContinueMatch ? (
                    <button
                      type="button"
                      {...fastTap(() => onContinueMatch(f))}
                      className="min-h-[38px] px-4 py-1.5 rounded-lg bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-base tracking-wider uppercase inline-flex items-center gap-1.5 shadow cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      CONTINUE MATCH
                    </button>
                  ) : canPlayUserMatch ? (
                    <button
                      type="button"
                      {...fastTap(() => onPlayMatch(f))}
                      className="min-h-[38px] px-4 py-1.5 rounded-lg bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-base tracking-wider uppercase inline-flex items-center gap-1.5 shadow cursor-pointer"
                    >
                      PLAY MATCH
                    </button>
                  ) : canSimAI ? (
                    <button
                      type="button"
                      {...fastTap(() => onSimulateMatch(f.id))}
                      className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-white/25 bg-[#12213F] text-slate-200 hover:border-[#FFC20F]/60 font-display text-sm tracking-wider uppercase inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#FFC20F]" />
                      SIMULATE AI MATCH
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>

      {scorecardFixture && (
        <ScorecardModal
          fixture={scorecardFixture}
          onClose={() => setScorecardFixture(null)}
        />
      )}
    </div>
  );
}
