import { useState } from 'react';
import { Award, FileText, Lock, Play, Sparkles, Trophy } from 'lucide-react';
import { getStadium, getTeam } from '../../game/data';
import {
  computeMatchResumeDisplay,
  isSavedMatchForFixture,
} from '../../game/matchPersistence';
import { formatScoreLine, isUserMatch } from '../../game/tournamentEngine';
import type {
  SavedInProgressMatch,
  TournamentFixture,
  TournamentState,
} from '../../game/types';
import { fastTap } from '../../utils/touchUtils';
import { ScorecardModal, TeamCrest } from './TournamentShared';

interface TournamentKnockoutsViewProps {
  tournament: TournamentState;
  savedActiveMatch?: SavedInProgressMatch | null;
  onPlayMatch: (fixture: TournamentFixture) => void;
  onContinueMatch?: (fixture: TournamentFixture) => void;
  onSimulateMatch: (fixtureId: string) => void;
}

export function TournamentKnockoutsView({
  tournament,
  savedActiveMatch,
  onPlayMatch,
  onContinueMatch,
  onSimulateMatch,
}: TournamentKnockoutsViewProps) {
  const [scorecardFixture, setScorecardFixture] = useState<TournamentFixture | null>(null);

  const qfs = tournament.fixtures.filter((f) => f.stage === 'QF');
  const sfs = tournament.fixtures.filter((f) => f.stage === 'SF');
  const finalMatch = tournament.fixtures.find((f) => f.stage === 'FINAL');

  const sf1Placeholders =
    tournament.formatId === 'odi_wc'
      ? ['1st Place (League)', '4th Place (League)']
      : tournament.formatId === 't20_wc'
        ? ['Group A Winner (A1)', 'Group B Runner-Up (B2)']
        : ['QF 1 Winner', 'QF 2 Winner'];

  const sf2Placeholders =
    tournament.formatId === 'odi_wc'
      ? ['2nd Place (League)', '3rd Place (League)']
      : tournament.formatId === 't20_wc'
        ? ['Group B Winner (B1)', 'Group A Runner-Up (A2)']
        : ['QF 3 Winner', 'QF 4 Winner'];

  const renderSemifinalOrQfCard = (
    fixture: TournamentFixture,
    slotAPlaceholder: string,
    slotBPlaceholder: string,
    seedPrefixA = '',
    seedPrefixB = ''
  ) => {
    const teamA = fixture.teamAId ? getTeam(fixture.teamAId) : null;
    const teamB = fixture.teamBId ? getTeam(fixture.teamBId) : null;
    const stadium = getStadium(fixture.stadiumId);
    const userInvolved = isUserMatch(fixture, tournament.playerTeamId);
    const hasSavedMatch = isSavedMatchForFixture(savedActiveMatch, tournament, fixture);
    const matchResume = hasSavedMatch ? computeMatchResumeDisplay(savedActiveMatch) : null;
    const canPlay = fixture.status === 'upcoming' && userInvolved;
    const canSim = fixture.status === 'upcoming' && !userInvolved;
    const stageShort =
      fixture.stage === 'QF' ? 'QUARTERFINAL' : `SEMIFINAL ${fixture.id === 'sf2' ? '2' : '1'}`;

    return (
      <div
        key={fixture.id}
        className={`rounded-2xl border p-3.5 shadow-xl relative ${
          canPlay || hasSavedMatch
            ? 'border-[#FFC20F] bg-gradient-to-br from-[#1C2338] via-[#0F1B33] to-[#081021] shadow-[0_0_20px_rgba(255,194,15,0.2)]'
            : 'border-white/20 bg-gradient-to-br from-[#0F1C36] to-[#081021]'
        }`}
      >
        <div className="flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-white/10">
          <span className="font-display text-base tracking-wide text-white uppercase min-w-0 truncate">
            {fixture.stage === 'QF' ? fixture.label.toUpperCase() : `${stageShort} · ${stadium.city}`}
          </span>
          {fixture.status === 'locked' && (
            <span className="inline-flex items-center gap-1 text-[10px] font-mono-num uppercase text-slate-400">
              <Lock className="w-3 h-3" />
              Locked
            </span>
          )}
        </div>

        <div className="space-y-2">
          {[
            { team: teamA, score: fixture.scoreA, fallback: slotAPlaceholder, seed: seedPrefixA },
            { team: teamB, score: fixture.scoreB, fallback: slotBPlaceholder, seed: seedPrefixB },
          ].map(({ team, score, fallback, seed }, idx) => {
            const isPlayer = team && team.id === tournament.playerTeamId;
            return (
              <div key={idx} className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {team ? (
                    <TeamCrest teamId={team.id} size="sm" />
                  ) : (
                    <div className="w-9 h-6 rounded-[5px] bg-white/5 border border-white/12 flex items-center justify-center text-[10px] text-slate-500">
                      ?
                    </div>
                  )}
                  <span
                    className={`font-display text-lg tracking-wide truncate ${
                      isPlayer ? 'text-[#FFE066]' : team ? 'text-white' : 'text-slate-400'
                    }`}
                  >
                    {seed && team ? `${seed}: ` : ''}
                    {team ? team.name.toUpperCase() : fallback.toUpperCase()}
                    {isPlayer ? ' (YOU)' : ''}
                  </span>
                </div>
                <span className="font-mono-num text-sm font-bold text-white shrink-0">
                  {score ? formatScoreLine(score) : ''}
                </span>
              </div>
            );
          })}
        </div>

        {matchResume && (
          <div className="mt-2.5 rounded-lg border border-[#FFC20F]/45 bg-[#FFC20F]/12 px-2.5 py-1.5 text-xs font-mono-num text-white flex items-center justify-between">
            <span className="text-[#FFC20F] font-bold">IN PROGRESS</span>
            <span>
              {matchResume.battingTeamShort} {matchResume.summaryLine}
            </span>
          </div>
        )}

        <div className="mt-3 flex items-center justify-between gap-2">
          {fixture.status === 'completed' ? (
            <>
              <div className="px-3 py-1 rounded-full bg-emerald-600/90 border border-emerald-300/40 font-display text-xs tracking-wider text-white uppercase truncate">
                {fixture.summaryText}
                {fixture.simulatedByAI ? ' (AI SIM)' : ''}
              </div>
              <button
                type="button"
                {...fastTap(() => setScorecardFixture(fixture))}
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-white/15 bg-white/5 text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <FileText className="w-3 h-3 text-[#FFC20F]" />
                Card
              </button>
            </>
          ) : matchResume && onContinueMatch ? (
            <>
              <span className="font-display text-sm tracking-wider text-emerald-300 uppercase">
                PAUSED · {matchResume.oversText} OV
              </span>
              <button
                type="button"
                {...fastTap(() => onContinueMatch(fixture))}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-base tracking-wider uppercase inline-flex items-center gap-1.5 shadow cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                CONTINUE
              </button>
            </>
          ) : canPlay ? (
            <>
              <span className="font-display text-sm tracking-wider text-emerald-300 uppercase">
                QUALIFIED · READY
              </span>
              <button
                type="button"
                {...fastTap(() => onPlayMatch(fixture))}
                className="min-h-[38px] px-3.5 sm:px-4 py-1.5 rounded-lg bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-base tracking-wider uppercase shadow cursor-pointer whitespace-nowrap shrink-0"
              >
                PLAY {fixture.stage === 'QF' ? 'QUARTERFINAL' : stageShort}
              </button>
            </>
          ) : canSim ? (
            <>
              <span className="text-xs text-slate-400">Ready</span>
              <button
                type="button"
                {...fastTap(() => onSimulateMatch(fixture.id))}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-[#FFC20F]/45 bg-[#FFC20F]/12 text-[#FFC20F] font-display text-sm tracking-wider uppercase inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                SIMULATE {fixture.stage}
              </button>
            </>
          ) : (
            <span className="text-xs text-slate-400">Awaiting Group Stage completion</span>
          )}
        </div>
      </div>
    );
  };

  const finalTeamA = finalMatch?.teamAId ? getTeam(finalMatch.teamAId) : null;
  const finalTeamB = finalMatch?.teamBId ? getTeam(finalMatch.teamBId) : null;
  const finalStadium = finalMatch ? getStadium(finalMatch.stadiumId) : null;
  const finalHasSaved = finalMatch
    ? isSavedMatchForFixture(savedActiveMatch, tournament, finalMatch)
    : false;
  const finalResume = finalHasSaved && savedActiveMatch ? computeMatchResumeDisplay(savedActiveMatch) : null;
  const finalCanPlay =
    finalMatch?.status === 'upcoming' && isUserMatch(finalMatch, tournament.playerTeamId);
  const finalCanSim =
    finalMatch?.status === 'upcoming' && !isUserMatch(finalMatch, tournament.playerTeamId);

  return (
    <div className="space-y-4">
      {qfs.length > 0 && (
        <section className="space-y-2.5">
          <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-300">
            Quarterfinals
          </div>
          <div className="space-y-2.5">
            {qfs.map((qf) => renderSemifinalOrQfCard(qf, 'Team A', 'Team B'))}
          </div>
        </section>
      )}

      {/* Bracket Connected Semifinals -> Grand Final */}
      <div className="relative">
        {/* SF 1 */}
        {sfs[0] && (
          <div className="relative z-10">
            {renderSemifinalOrQfCard(
              sfs[0],
              sf1Placeholders[0],
              sf1Placeholders[1],
              tournament.formatId === 't20_wc' ? 'A1' : '',
              tournament.formatId === 't20_wc' ? 'B2' : ''
            )}
          </div>
        )}

        {/* Bracket Spine + SF 2 Stepped Right */}
        {sfs[1] && (
          <div className="relative pl-7 sm:pl-9 pt-4 pb-6">
            {/* Vertical bracket line from SF1 bottom down toward Final */}
            <div className="absolute left-3.5 top-0 bottom-0 w-0.5 bg-white/80" />
            {/* Horizontal branch connecting spine into SF2 */}
            <div className="absolute left-3.5 top-[50%] w-4 sm:w-6 h-0.5 bg-white/80" />
            {renderSemifinalOrQfCard(
              sfs[1],
              sf2Placeholders[0],
              sf2Placeholders[1],
              tournament.formatId === 't20_wc' ? 'B1' : '',
              tournament.formatId === 't20_wc' ? 'A2' : ''
            )}
            {/* Bottom elbow steering bracket center into Grand Final */}
            <div className="absolute left-3.5 bottom-0 w-[calc(50%-0.875rem)] h-0.5 bg-white/80" />
            <div className="absolute left-1/2 -translate-x-1/2 bottom-0 w-0.5 h-3 bg-white/80 translate-y-full" />
          </div>
        )}

        {/* Championship Grand Final Hero Card */}
        {finalMatch && (
          <div className="mt-2 rounded-2xl border border-[#FFC20F] bg-gradient-to-br from-[#614D1B] via-[#3A2E14] to-[#0B1426] p-4 shadow-[0_0_28px_rgba(255,194,15,0.25)] relative overflow-hidden">
            <div className="flex items-center gap-2 pb-2.5 border-b border-white/15">
              <div className="w-7 h-7 rounded-full bg-[#FFC20F]/20 border border-[#FFC20F] flex items-center justify-center shrink-0">
                <Trophy className="w-3.5 h-3.5 text-[#FFC20F]" />
              </div>
              <span className="font-display text-base tracking-wide text-white uppercase min-w-0 truncate">
                GRAND FINAL · {finalStadium?.name}, {finalStadium?.city}
              </span>
            </div>

            <div className="mt-3 rounded-xl border border-[#FFC20F]/55 bg-[#080F1E]/85 px-4 py-3 text-center relative">
              <div className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-[#FFC20F]/15 border border-[#FFC20F]/60 -mt-8 mb-1.5 shadow-lg">
                <Trophy className="w-6 h-6 text-[#FFC20F]" />
              </div>

              <div className="flex items-center justify-center gap-2 flex-wrap">
                {finalTeamA && <TeamCrest teamId={finalTeamA.id} size="xs" />}
                <span className="font-display text-xl sm:text-2xl text-white tracking-wider">
                  {finalTeamA ? finalTeamA.name.toUpperCase() : 'WINNER SF1'}{' '}
                  <span className="text-[#FFC20F] text-base mx-1">vs</span>{' '}
                  {finalTeamB ? finalTeamB.name.toUpperCase() : 'WINNER SF2'}
                </span>
                {finalTeamB && <TeamCrest teamId={finalTeamB.id} size="xs" />}
              </div>

              <div className="mt-2 inline-flex items-center gap-1.5 px-3 py-1 rounded-full border border-[#FFC20F]/50 bg-[#1B170A] text-[11px] font-semibold text-[#FFE066]">
                <Award className="w-3.5 h-3.5 text-[#FFC20F]" />
                {tournament.overs} Overs · Championship Decider
              </div>

              {finalResume && (
                <div className="mt-2.5 rounded-lg border border-[#FFC20F]/45 bg-[#FFC20F]/12 px-3 py-1.5 text-xs font-mono-num text-white flex items-center justify-between">
                  <span className="text-[#FFC20F] font-bold">FINAL IN PROGRESS</span>
                  <span>
                    {finalResume.battingTeamShort} {finalResume.summaryLine}
                  </span>
                </div>
              )}

              {finalMatch.status === 'completed' && (
                <div className="mt-3 space-y-2">
                  <div className="text-xs font-bold text-emerald-300">
                    {finalMatch.summaryText} ({formatScoreLine(finalMatch.scoreA)} vs{' '}
                    {formatScoreLine(finalMatch.scoreB)})
                  </div>
                  <button
                    type="button"
                    {...fastTap(() => setScorecardFixture(finalMatch))}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-[#FFC20F]/50 bg-[#FFC20F]/12 text-[#FFC20F] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    View Final Scorecard
                  </button>
                </div>
              )}

              {finalResume && onContinueMatch ? (
                <button
                  type="button"
                  {...fastTap(() => onContinueMatch(finalMatch))}
                  className="mt-3 w-full min-h-[44px] rounded-lg bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-lg tracking-wider uppercase inline-flex items-center justify-center gap-2 shadow cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  CONTINUE GRAND FINAL
                </button>
              ) : finalCanPlay ? (
                <button
                  type="button"
                  {...fastTap(() => onPlayMatch(finalMatch))}
                  className="mt-3 w-full min-h-[44px] rounded-lg bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-lg tracking-wider uppercase inline-flex items-center justify-center gap-2 shadow cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  PLAY GRAND FINAL
                </button>
              ) : finalCanSim ? (
                <button
                  type="button"
                  {...fastTap(() => onSimulateMatch(finalMatch.id))}
                  className="mt-3 w-full min-h-[42px] rounded-lg border border-[#FFC20F]/55 bg-[#FFC20F]/15 text-[#FFE066] font-display text-base tracking-wider uppercase inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  SIMULATE GRAND FINAL
                </button>
              ) : null}
            </div>
          </div>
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
