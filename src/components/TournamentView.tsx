import { useEffect, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  FastForward,
  Lock,
  Play,
  Sparkles,
  Trophy,
} from 'lucide-react';
import { getStadium, getTeam } from '../game/data';
import { DIFFICULTY_LABELS } from '../game/difficulty';
import {
  computeMatchResumeDisplay,
  isSavedMatchForFixture,
  isSavedMatchForTournament,
} from '../game/matchPersistence';
import {
  TOURNAMENT_FORMATS,
  formatScoreLine,
  getNextScheduledFixture,
  getStandingsForGroup,
  getUserNextFixture,
  isUserMatch,
} from '../game/tournamentEngine';
import type {
  Difficulty,
  SavedInProgressMatch,
  TournamentFixture,
  TournamentFormatId,
  TournamentState,
} from '../game/types';
import { fastTap } from '../utils/touchUtils';
import { TournamentChampionView } from './tournament/TournamentChampionView';
import { TournamentFixturesView } from './tournament/TournamentFixturesView';
import { TournamentKnockoutsView } from './tournament/TournamentKnockoutsView';
import { TournamentPointsView } from './tournament/TournamentPointsView';
import { TournamentSelectionView } from './tournament/TournamentSelectionView';
import { ScorecardModal, TeamCrest } from './tournament/TournamentShared';

type DashboardTab = 'overview' | 'fixtures' | 'points' | 'knockouts' | 'champion';

interface TournamentViewProps {
  tournament: TournamentState | null;
  savedActiveMatch?: SavedInProgressMatch | null;
  screenMode: 'select' | 'dashboard';
  defaultTeamId: string;
  defaultDifficulty?: Difficulty;
  onChangeScreenMode: (mode: 'select' | 'dashboard') => void;
  onStartTournament: (
    formatId: TournamentFormatId,
    playerTeamId: string,
    options: { overs: number; difficulty: Difficulty }
  ) => void;
  onPlayMatch: (fixture: TournamentFixture) => void;
  onContinueMatch?: (fixture: TournamentFixture) => void;
  onSimulateMatch: (fixtureId: string) => void;
  onSimulateToNextUserMatch: () => void;
  onAbandonSaved: () => void;
  onBackToMenu: () => void;
}

export function TournamentView({
  tournament,
  savedActiveMatch,
  screenMode,
  defaultTeamId,
  defaultDifficulty = 'medium',
  onChangeScreenMode,
  onStartTournament,
  onPlayMatch,
  onContinueMatch,
  onSimulateMatch,
  onSimulateToNextUserMatch,
  onAbandonSaved,
  onBackToMenu,
}: TournamentViewProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>(() =>
    tournament?.stage === 'COMPLETED' ? 'champion' : 'overview'
  );
  const [scorecardFixture, setScorecardFixture] = useState<TournamentFixture | null>(null);

  useEffect(() => {
    if (tournament?.stage === 'COMPLETED' && tournament.championId) {
      setActiveTab('champion');
    } else if (tournament && activeTab === 'champion' && tournament.stage !== 'COMPLETED') {
      setActiveTab('overview');
    }
  }, [tournament?.id, tournament?.stage, tournament?.championId]);

  const savedFixtureFromActive =
    tournament && isSavedMatchForTournament(savedActiveMatch, tournament)
      ? tournament.fixtures.find((f) => f.id === savedActiveMatch.fixtureId) ?? null
      : null;

  if (!tournament || screenMode === 'select') {
    return (
      <TournamentSelectionView
        savedTournament={tournament}
        savedActiveMatch={savedActiveMatch}
        defaultTeamId={defaultTeamId}
        defaultDifficulty={defaultDifficulty}
        onResumeSaved={() => {
          onChangeScreenMode('dashboard');
          if (tournament?.stage === 'COMPLETED') {
            setActiveTab('champion');
          } else {
            setActiveTab('overview');
          }
        }}
        onContinueMatch={
          savedFixtureFromActive && onContinueMatch
            ? () => onContinueMatch(savedFixtureFromActive)
            : undefined
        }
        onAbandonSaved={onAbandonSaved}
        onStartNew={(fmt, teamId, options) => {
          setActiveTab('overview');
          onStartTournament(fmt, teamId, options);
        }}
        onBackToMenu={onBackToMenu}
      />
    );
  }

  const fmt = TOURNAMENT_FORMATS[tournament.formatId];
  const nextScheduled = getNextScheduledFixture(tournament);
  const userNext = getUserNextFixture(tournament);
  const totalCount = tournament.fixtures.length;

  const groupFixtures = tournament.fixtures.filter((f) => f.stage === 'GROUP');
  const groupDone = groupFixtures.filter((f) => f.status === 'completed').length;
  const groupTotal = groupFixtures.length;

  const qfFixtures = tournament.fixtures.filter((f) => f.stage === 'QF');
  const qfDone = qfFixtures.filter((f) => f.status === 'completed').length;

  const sfFixtures = tournament.fixtures.filter((f) => f.stage === 'SF');
  const sfDone = sfFixtures.filter((f) => f.status === 'completed').length;

  const playerGroupId: 'ALL' | 'A' | 'B' =
    tournament.formatId === 'odi_wc'
      ? 'ALL'
      : tournament.groups.B?.includes(tournament.playerTeamId)
        ? 'B'
        : 'A';

  const groupStandings = fmt.hasGroups
    ? getStandingsForGroup(tournament, playerGroupId)
    : [];

  const recentCompleted = [...tournament.fixtures]
    .filter((f) => f.status === 'completed')
    .reverse()
    .slice(0, 2);

  const stageNodes = fmt.hasGroups
    ? [
        {
          id: 'GROUP',
          label: tournament.formatId === 'odi_wc' ? 'League Stage' : 'Group Stage',
          sub: `(${groupDone}/${groupTotal})`,
          active: tournament.stage === 'GROUP',
          done: tournament.stage !== 'GROUP',
          isFinal: false,
        },
        {
          id: 'SF',
          label: 'Semifinals',
          sub: sfDone > 0 ? `(${sfDone}/2)` : '',
          active: tournament.stage === 'SF',
          done: tournament.stage === 'FINAL' || tournament.stage === 'COMPLETED',
          isFinal: false,
        },
        {
          id: 'FINAL',
          label: 'Grand Final',
          sub: '',
          active: tournament.stage === 'FINAL',
          done: tournament.stage === 'COMPLETED',
          isFinal: true,
        },
      ]
    : [
        {
          id: 'QF',
          label: 'Quarterfinals',
          sub: `(${qfDone}/${qfFixtures.length})`,
          active: tournament.stage === 'QF',
          done: tournament.stage !== 'QF',
          isFinal: false,
        },
        {
          id: 'SF',
          label: 'Semifinals',
          sub: sfDone > 0 ? `(${sfDone}/2)` : '',
          active: tournament.stage === 'SF',
          done: tournament.stage === 'FINAL' || tournament.stage === 'COMPLETED',
          isFinal: false,
        },
        {
          id: 'FINAL',
          label: 'Grand Final',
          sub: '',
          active: tournament.stage === 'FINAL',
          done: tournament.stage === 'COMPLETED',
          isFinal: true,
        },
      ];

  const tabs: Array<{
    id: DashboardTab;
    label: string;
    locked?: boolean;
  }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'fixtures', label: 'Fixtures' },
    { id: 'points', label: 'Points' },
    { id: 'knockouts', label: 'Knockouts' },
    {
      id: 'champion',
      label: 'Champion',
      locked: tournament.stage !== 'COMPLETED',
    },
  ];

  const renderOverview = () => {
    const heroFixture = savedFixtureFromActive ?? nextScheduled;
    const heroStadium = heroFixture ? getStadium(heroFixture.stadiumId) : null;
    const heroA = heroFixture?.teamAId ? getTeam(heroFixture.teamAId) : null;
    const heroB = heroFixture?.teamBId ? getTeam(heroFixture.teamBId) : null;
    const heroIsUser = heroFixture ? isUserMatch(heroFixture, tournament.playerTeamId) : false;
    const heroHasSavedMatch = heroFixture
      ? isSavedMatchForFixture(savedActiveMatch, tournament, heroFixture)
      : false;
    const heroResume =
      heroHasSavedMatch && savedActiveMatch ? computeMatchResumeDisplay(savedActiveMatch) : null;

    return (
      <div className="space-y-3.5">
        {/* Hero Card: Next Scheduled Match / Paused Live Match / Champion Banner */}
        {tournament.stage === 'COMPLETED' && tournament.championId ? (
          <section className="rounded-2xl border border-[#FFC20F]/55 bg-gradient-to-br from-[#28200D] via-[#0F1B33] to-[#081021] p-4 flex items-center justify-between gap-3 shadow-xl">
            <div className="flex items-center gap-3 min-w-0">
              <TeamCrest teamId={tournament.championId} size="md" />
              <div className="min-w-0">
                <div className="text-[10px] font-mono-num uppercase tracking-wider text-[#FFC20F] font-bold">
                  Tournament Completed
                </div>
                <div className="font-display text-2xl text-white uppercase truncate">
                  {getTeam(tournament.championId).name} Champions
                </div>
              </div>
            </div>
            <button
              type="button"
              {...fastTap(() => setActiveTab('champion'))}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-base uppercase tracking-wider shrink-0 cursor-pointer"
            >
              Final Results
            </button>
          </section>
        ) : heroFixture && heroStadium ? (
          <section className="rounded-2xl border border-white/18 bg-gradient-to-b from-[#0E1E3C] via-[#0A162D] to-[#081021] p-4 shadow-xl space-y-3">
            <div className="text-center">
              <h2 className="font-display text-xl tracking-wide text-white uppercase">
                {heroResume
                  ? `MATCH IN PROGRESS · MATCH ${heroFixture.matchNumber}`
                  : `NEXT SCHEDULED MATCH · MATCH ${heroFixture.matchNumber}`}
              </h2>
              <p className="text-[11px] text-slate-300 mt-0.5">
                {heroFixture.groupId === 'ALL'
                  ? 'LEAGUE STAGE'
                  : heroFixture.groupId === 'KO'
                    ? heroFixture.stage
                    : `GROUP ${heroFixture.groupId}`}{' '}
                · {heroStadium.name}, {heroStadium.city}
              </p>
            </div>

            {/* Dual Team Matchup Box */}
            <div className="rounded-xl border border-white/12 bg-[#071124]/90 px-3 py-3 flex items-center justify-between gap-2">
              <div className="flex flex-col items-center gap-1.5 flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  {heroA && <TeamCrest teamId={heroA.id} size="sm" />}
                  {heroA && <TeamCrest teamId={heroA.id} size="xs" variant="badge" />}
                </div>
                <span
                  className={`font-display text-base tracking-wide uppercase truncate max-w-full ${
                    heroA?.id === tournament.playerTeamId ? 'text-[#FFE066]' : 'text-white'
                  }`}
                >
                  {heroA?.name ?? 'TBD'}
                  {heroA?.id === tournament.playerTeamId ? ' (YOU)' : ''}
                </span>
              </div>

              <div className="font-display text-3xl text-[#FFC20F] drop-shadow-[0_2px_8px_rgba(255,194,15,0.35)] px-1 shrink-0">
                VS
              </div>

              <div className="flex flex-col items-center gap-1.5 flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  {heroB && <TeamCrest teamId={heroB.id} size="xs" variant="badge" />}
                  {heroB && <TeamCrest teamId={heroB.id} size="sm" />}
                </div>
                <span
                  className={`font-display text-base tracking-wide uppercase truncate max-w-full ${
                    heroB?.id === tournament.playerTeamId ? 'text-[#FFE066]' : 'text-white'
                  }`}
                >
                  {heroB?.name ?? 'TBD'}
                  {heroB?.id === tournament.playerTeamId ? ' (YOU)' : ''}
                </span>
              </div>
            </div>

            {/* Live Mid-Match Saved Score Strip */}
            {heroResume && (
              <div className="rounded-xl border border-[#FFC20F]/50 bg-[#FFC20F]/12 px-3 py-2 text-xs font-mono-num space-y-0.5">
                <div className="flex items-center justify-between text-white font-bold">
                  <span className="text-[#FFC20F]">
                    {heroResume.inningsNum === 2 ? '2ND INNINGS' : '1ST INNINGS'} · SAVED
                  </span>
                  <span>
                    {heroResume.battingTeamShort} {heroResume.summaryLine}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-300">
                  <span className="truncate">
                    {heroResume.strikerName}* {heroResume.strikerScore}
                  </span>
                  {heroResume.targetRuns !== null ? (
                    <span className="text-[#FFE066] shrink-0">
                      Target {heroResume.targetRuns} · Need {heroResume.runsNeeded}
                      {heroResume.requiredRunRate !== null
                        ? ` (RRR ${heroResume.requiredRunRate.toFixed(1)})`
                        : ''}
                    </span>
                  ) : (
                    <span className="shrink-0">Bowl: {heroResume.bowlerFigures}</span>
                  )}
                </div>
              </div>
            )}

            {/* Primary CTA */}
            {heroResume && onContinueMatch ? (
              <div className="flex justify-center">
                <button
                  type="button"
                  {...fastTap(() => onContinueMatch(heroFixture))}
                  className="w-full max-w-[290px] min-h-[44px] px-5 rounded-xl bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-xl tracking-wider uppercase inline-flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(255,194,15,0.3)] active:scale-[0.98] cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  CONTINUE MATCH ({heroResume.scoreLine})
                </button>
              </div>
            ) : heroIsUser ? (
              <div className="flex justify-center">
                <button
                  type="button"
                  {...fastTap(() => onPlayMatch(heroFixture))}
                  className="min-w-[210px] min-h-[42px] px-6 rounded-xl bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-xl tracking-wider uppercase inline-flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(255,194,15,0.3)] active:scale-[0.98] cursor-pointer"
                >
                  PLAY MATCH {heroFixture.matchNumber}
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    {...fastTap(() => onSimulateMatch(heroFixture.id))}
                    className="min-h-[42px] rounded-xl border border-[#FFC20F]/50 bg-[#FFC20F]/12 text-[#FFE066] font-display text-sm tracking-wider uppercase inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Sim Match {heroFixture.matchNumber}
                  </button>
                  <button
                    type="button"
                    {...fastTap(onSimulateToNextUserMatch)}
                    className="min-h-[42px] rounded-xl bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-sm tracking-wider uppercase inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <FastForward className="w-3.5 h-3.5" />
                    {userNext ? 'Sim to My Match' : 'Finish Knockouts'}
                  </button>
                </div>
                {userNext && (
                  <div className="text-[11px] text-center text-slate-400">
                    Your next scheduled fixture:{' '}
                    <span className="text-white font-semibold">{userNext.label}</span>
                  </div>
                )}
              </div>
            )}
          </section>
        ) : null}

        {/* Tournament Progress Stepper */}
        <section className="rounded-2xl border border-white/15 bg-gradient-to-b from-[#0D1A34] to-[#081021] p-4 space-y-3 shadow-lg">
          <h3 className="font-display text-lg tracking-wide text-white uppercase">
            TOURNAMENT PROGRESS
          </h3>

          <div className="px-1 pt-1">
            {/* Label Row */}
            <div className="grid grid-cols-3 gap-2 mb-2">
              {stageNodes.map((node) => (
                <div
                  key={`label-${node.id}`}
                  className={`text-[11px] font-bold leading-tight min-h-[30px] flex flex-col items-center justify-end text-center ${
                    node.active
                      ? 'text-[#FFC20F]'
                      : node.done
                        ? 'text-emerald-300'
                        : 'text-slate-200'
                  }`}
                >
                  <span>{node.label}</span>
                  {node.sub && <span className="font-mono-num text-[10px]">{node.sub}</span>}
                </div>
              ))}
            </div>

            {/* Circle Row with centered connecting line (never drifts when labels wrap) */}
            <div className="relative h-11">
              <div className="absolute left-[16.67%] right-[16.67%] top-1/2 -translate-y-1/2 h-px bg-slate-500/45" />
              <div className="grid grid-cols-3 gap-2 h-full relative z-10">
                {stageNodes.map((node) => (
                  <div key={`node-${node.id}`} className="flex items-center justify-center">
                    {node.isFinal ? (
                      <div
                        className={`w-11 h-11 rounded-full flex items-center justify-center border ${
                          node.active || node.done
                            ? 'border-[#FFC20F] bg-[#FFC20F]/20 shadow-[0_0_16px_rgba(255,194,15,0.45)]'
                            : 'border-white/30 bg-[#0A152A]'
                        }`}
                      >
                        <Trophy className="w-6 h-6 text-[#FFE066]" />
                      </div>
                    ) : node.active ? (
                      <div className="w-7 h-7 rounded-full border-2 border-[#FFC20F] bg-[#FFC20F]/25 flex items-center justify-center shadow-[0_0_18px_rgba(255,194,15,0.75)]">
                        <span className="w-3.5 h-3.5 rounded-full bg-gradient-to-b from-[#FFF3C4] to-[#FFC20F]" />
                      </div>
                    ) : node.done ? (
                      <div className="w-6 h-6 rounded-full border-2 border-emerald-400 bg-emerald-400/25 flex items-center justify-center">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                      </div>
                    ) : (
                      <div className="w-6 h-6 rounded-full border border-slate-400/60 bg-[#09142B]" />
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="text-center text-xs text-slate-200 pt-1">
            Match {tournament.currentMatchNumber} of {totalCount} —{' '}
            {tournament.currentMatchNumber === 1
              ? 'Start from Opening Fixture'
              : tournament.stage === 'COMPLETED'
                ? 'Championship Concluded'
                : 'Auto-Saved Progression'}
          </div>
        </section>

        {/* Standings Preview Table */}
        {fmt.hasGroups && groupStandings.length > 0 && (
          <section className="rounded-2xl border border-white/15 bg-[#09142B] overflow-hidden shadow-lg">
            <div className="px-4 py-2.5 bg-[#0E1C38] border-b border-white/10 flex items-center justify-between">
              <h3 className="font-display text-lg tracking-wide text-white uppercase">
                {tournament.formatId === 't20_wc'
                  ? `GROUP ${playerGroupId} STANDINGS PREVIEW`
                  : 'LEAGUE STANDINGS PREVIEW'}
              </h3>
              <button
                type="button"
                {...fastTap(() => setActiveTab('points'))}
                className="text-[11px] font-bold text-[#FFC20F] inline-flex items-center gap-1 cursor-pointer"
              >
                Full Table
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            <div className="px-4 py-1.5 grid grid-cols-12 text-[11px] text-slate-300 border-b border-white/8">
              <div className="col-span-8">Team</div>
              <div className="col-span-2 text-center">Pld</div>
              <div className="col-span-2 text-right">Pts</div>
            </div>

            <div className="divide-y divide-white/8">
              {groupStandings.slice(0, 5).map((row) => {
                const t = getTeam(row.teamId);
                const isUser = row.teamId === tournament.playerTeamId;
                return (
                  <div
                    key={row.teamId}
                    className={`px-4 py-2 grid grid-cols-12 items-center text-xs ${
                      isUser ? 'bg-[#FFC20F]/12' : ''
                    }`}
                  >
                    <div className="col-span-8 flex items-center gap-2.5 min-w-0">
                      <TeamCrest teamId={t.id} size="xs" />
                      <span
                        className={`font-display text-base tracking-wide truncate ${
                          isUser ? 'text-[#FFE066]' : 'text-white'
                        }`}
                      >
                        {t.short}
                        {isUser ? ' (YOU)' : ''}
                      </span>
                    </div>
                    <div className="col-span-2 text-center font-mono-num text-white font-semibold">
                      {row.played}
                    </div>
                    <div className="col-span-2 text-right font-mono-num text-white font-bold">
                      {row.points}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Recent Results (if any played) */}
        {recentCompleted.length > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="font-display text-sm tracking-wider text-slate-300 uppercase">
                Recent Results
              </span>
              <button
                type="button"
                {...fastTap(() => setActiveTab('fixtures'))}
                className="text-[11px] font-bold text-[#FFC20F] inline-flex items-center gap-1 cursor-pointer"
              >
                All Fixtures
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            {recentCompleted.map((f) => (
              <button
                key={f.id}
                type="button"
                {...fastTap(() => setScorecardFixture(f))}
                className="w-full text-left rounded-xl border border-white/12 bg-[#09142B] px-3.5 py-2 flex items-center justify-between gap-2 hover:border-white/25 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    {f.teamAId ? getTeam(f.teamAId).short : 'TBD'}{' '}
                    <span className="font-mono-num text-slate-300">{formatScoreLine(f.scoreA)}</span>{' '}
                    vs {f.teamBId ? getTeam(f.teamBId).short : 'TBD'}{' '}
                    <span className="font-mono-num text-slate-300">{formatScoreLine(f.scoreB)}</span>
                  </div>
                  <div className="text-[11px] text-[#FFC20F] truncate mt-0.5">
                    {f.summaryText}
                  </div>
                </div>
                <span className="text-[10px] font-mono-num text-slate-400 shrink-0">
                  #{f.matchNumber}
                </span>
              </button>
            ))}
          </section>
        )}

        {/* Bottom Outline New Tournament CTA matching preview */}
        <div className="pt-1 flex justify-center">
          <button
            type="button"
            {...fastTap(() => onChangeScreenMode('select'))}
            className="min-w-[200px] min-h-[42px] px-6 rounded-xl border border-white/55 bg-[#081226] text-white font-display text-lg tracking-wider uppercase hover:border-[#FFC20F] transition-colors cursor-pointer"
          >
            NEW TOURNAMENT
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-[var(--app-height,100dvh)] bg-gradient-to-b from-[#081533] via-[#060E21] to-[#040914] text-slate-100 pb-safe">
      {/* Broadcast Top Header + 5-Tab Bar */}
      <header className="sticky top-0 z-30 bg-[#071128]/95 backdrop-blur-md border-b border-white/10 pt-safe px-safe">
        <div className="max-w-md mx-auto min-h-[54px] py-1.5 flex items-center gap-2">
          <button
            type="button"
            aria-label="Back to Menu"
            {...fastTap(onBackToMenu)}
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center text-white hover:text-[#FFC20F] cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-6 h-6 stroke-[2.5]" />
          </button>

          <div className="flex-1 min-w-0">
            <h1 className="font-display text-[22px] sm:text-2xl text-white tracking-wider leading-none uppercase truncate">
              {tournament.name}
            </h1>
            <div className="mt-0.5 font-mono-num text-[10px] font-semibold text-[#FFE066] uppercase tracking-wider truncate">
              {tournament.overs} OV · {DIFFICULTY_LABELS[tournament.difficulty ?? defaultDifficulty]} · Auto Saved
            </div>
          </div>
        </div>

        {/* 5-Tab Navigation Bar */}
        <nav className="max-w-md mx-auto grid grid-cols-5 border-t border-white/10">
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                {...fastTap(() => setActiveTab(tab.id))}
                className={`min-h-[44px] py-2 px-0.5 flex items-center justify-center gap-0.5 text-[11px] sm:text-xs font-semibold tracking-tight transition-colors relative cursor-pointer ${
                  isActive
                    ? 'text-[#FFC20F]'
                    : tab.locked
                      ? 'text-slate-500'
                      : 'text-slate-300 hover:text-white'
                }`}
              >
                <span className="truncate">{tab.label}</span>
                {tab.locked && <Lock className="w-2.5 h-2.5 text-slate-500 shrink-0" />}
                {isActive && (
                  <span className="absolute bottom-0 inset-x-1 h-[2.5px] rounded-full bg-[#FFC20F]" />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="max-w-md mx-auto px-safe py-4">
        {activeTab === 'overview' && renderOverview()}
        {activeTab === 'fixtures' && (
          <TournamentFixturesView
            tournament={tournament}
            savedActiveMatch={savedActiveMatch}
            onPlayMatch={onPlayMatch}
            onContinueMatch={onContinueMatch}
            onSimulateMatch={onSimulateMatch}
            onSimulateToNextUserMatch={onSimulateToNextUserMatch}
          />
        )}
        {activeTab === 'points' && (
          <TournamentPointsView
            tournament={tournament}
            onGoToKnockouts={() => setActiveTab('knockouts')}
          />
        )}
        {activeTab === 'knockouts' && (
          <TournamentKnockoutsView
            tournament={tournament}
            savedActiveMatch={savedActiveMatch}
            onPlayMatch={onPlayMatch}
            onContinueMatch={onContinueMatch}
            onSimulateMatch={onSimulateMatch}
          />
        )}
        {activeTab === 'champion' && (
          <TournamentChampionView
            tournament={tournament}
            onGoToOverview={() => setActiveTab('overview')}
            onStartNewTournament={() => onChangeScreenMode('select')}
            onBackToMenu={onBackToMenu}
          />
        )}
      </main>

      {scorecardFixture && (
        <ScorecardModal
          fixture={scorecardFixture}
          onClose={() => setScorecardFixture(null)}
        />
      )}
    </div>
  );
}
