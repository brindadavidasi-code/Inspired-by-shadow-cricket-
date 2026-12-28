import { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { getTeam } from '../../game/data';
import {
  TOURNAMENT_FORMATS,
  formatNrr,
  getStandingsForGroup,
} from '../../game/tournamentEngine';
import type { TournamentStandingRow, TournamentState } from '../../game/types';
import { fastTap } from '../../utils/touchUtils';
import { TeamCrest } from './TournamentShared';

interface TournamentPointsViewProps {
  tournament: TournamentState;
  onGoToKnockouts: () => void;
}

export function TournamentPointsView({
  tournament,
  onGoToKnockouts,
}: TournamentPointsViewProps) {
  const fmt = TOURNAMENT_FORMATS[tournament.formatId];
  const playerGroup = tournament.groups.B?.includes(tournament.playerTeamId) ? 'B' : 'A';

  const [selectedGroupTab, setSelectedGroupTab] = useState<'A' | 'B'>(
    tournament.formatId === 't20_wc' ? playerGroup : 'A'
  );

  if (!fmt.hasGroups) {
    return (
      <div className="rounded-2xl border border-white/15 bg-[#0A162D] p-6 text-center space-y-3">
        <ShieldAlert className="w-9 h-9 text-[#FFC20F] mx-auto" />
        <h2 className="font-display text-2xl text-white uppercase">Direct Knockout Format</h2>
        <p className="text-xs text-slate-300 max-w-sm mx-auto leading-relaxed">
          {tournament.name} uses a sudden-death bracket (Quarterfinals → Semifinals → Grand Final)
          with no group points table.
        </p>
        <button
          type="button"
          {...fastTap(onGoToKnockouts)}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-gradient-to-b from-[#FFE066] via-[#FFC20F] to-[#D99B06] text-[#081021] font-display text-lg uppercase tracking-wider cursor-pointer"
        >
          Open Knockout Bracket
        </button>
      </div>
    );
  }

  const renderGroupTable = (groupId: 'ALL' | 'A' | 'B', qualifyCount: number) => {
    const rows: TournamentStandingRow[] = getStandingsForGroup(tournament, groupId);
    const groupComplete = tournament.fixtures
      .filter((f) => f.stage === 'GROUP' && f.groupId === groupId)
      .every((f) => f.status === 'completed');

    return (
      <div
        key={groupId}
        className="rounded-2xl border border-white/15 bg-[#09142B] overflow-hidden shadow-xl"
      >
        {/* Table Column Header */}
        <div className="grid grid-cols-12 items-center px-2 sm:px-3 py-2.5 bg-[#0F1E3C] border-b border-white/12 text-[10.5px] sm:text-[11px] font-display tracking-wider text-slate-200 uppercase">
          <div className="col-span-1">POS</div>
          <div className="col-span-4 pl-1 border-l border-white/15">TEAM</div>
          <div className="col-span-1 text-center">P</div>
          <div className="col-span-1 text-center">W</div>
          <div className="col-span-1 text-center">L</div>
          <div className="col-span-1 text-center">T</div>
          <div className="col-span-1 text-center border-l border-white/15">PTS</div>
          <div className="col-span-2 text-right">NRR</div>
        </div>

        <div>
          {rows.map((row, idx) => {
            const team = getTeam(row.teamId);
            const isUser = row.teamId === tournament.playerTeamId;
            const inQualZone = idx < qualifyCount;
            const isCutoffAfter = idx === qualifyCount - 1;
            const highlightLeaderNrr = idx === 0 && row.nrr > 0;

            return (
              <div key={row.teamId}>
                <div
                  className={`grid grid-cols-12 items-center px-2 sm:px-3 py-2.5 text-[11px] sm:text-xs border-b border-white/8 relative ${
                    isUser
                      ? 'bg-gradient-to-r from-[#3D3112] via-[#2B2516] to-[#121C30] shadow-[inset_0_1px_0_rgba(255,194,15,0.45),inset_0_-1px_0_rgba(255,194,15,0.45)]'
                      : 'bg-transparent'
                  }`}
                >
                  <div className="col-span-1 font-mono-num text-slate-300 font-semibold">
                    {idx + 1})
                  </div>
                  <div className="col-span-4 flex items-center gap-1.5 min-w-0 pl-1">
                    <TeamCrest teamId={row.teamId} size="xs" />
                    <span
                      className={`font-bold truncate ${
                        isUser ? 'text-[#FFE066]' : 'text-white'
                      }`}
                    >
                      {team.short}
                      {isUser ? ' (YOU)' : ''}
                    </span>
                    {groupComplete && inQualZone && (
                      <span className="text-[9px] font-bold px-1 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
                        Q
                      </span>
                    )}
                  </div>
                  <div className="col-span-1 text-center font-mono-num text-slate-200">
                    {row.played}
                  </div>
                  <div className="col-span-1 text-center font-mono-num text-slate-200">
                    {row.won}
                  </div>
                  <div className="col-span-1 text-center font-mono-num text-slate-300">
                    {row.lost}
                  </div>
                  <div className="col-span-1 text-center font-mono-num text-slate-300">
                    {row.tied}
                  </div>
                  <div className="col-span-1 text-center font-mono-num font-bold text-white">
                    {row.points}
                  </div>
                  <div className="col-span-2 flex justify-end">
                    <span
                      className={`font-mono-num text-[10px] sm:text-xs font-semibold whitespace-nowrap ${
                        highlightLeaderNrr
                          ? 'px-1 sm:px-1.5 py-0.5 rounded border border-[#FFC20F]/70 bg-[#FFC20F]/15 text-[#FFE066]'
                          : row.nrr > 0
                            ? 'text-emerald-300'
                            : row.nrr < 0
                              ? 'text-slate-300'
                              : 'text-slate-400'
                      }`}
                    >
                      {formatNrr(row.nrr)}
                    </span>
                  </div>
                </div>

                {/* Emerald Qualification Cut-off Divider */}
                {isCutoffAfter && (
                  <div className="py-1.5 bg-gradient-to-r from-[#046C43] via-[#068E57] to-[#046C43] border-y border-[#FFC20F]/70 text-center shadow-inner">
                    <span className="font-display text-xs tracking-[0.08em] uppercase text-white">
                      TOP {qualifyCount} QUALIFY FOR SEMIFINALS
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const otherGroupId = selectedGroupTab === 'A' ? 'B' : 'A';
  const otherLeaders =
    tournament.formatId === 't20_wc'
      ? getStandingsForGroup(tournament, otherGroupId).slice(0, 2)
      : [];

  return (
    <div className="space-y-4">
      {/* T20 WC Segmented Group Pill Switcher */}
      {tournament.formatId === 't20_wc' && (
        <div className="grid grid-cols-2 p-0.5 rounded-full bg-[#060E20] border border-white/15">
          {(['A', 'B'] as const).map((gid) => {
            const active = selectedGroupTab === gid;
            return (
              <button
                key={gid}
                type="button"
                {...fastTap(() => setSelectedGroupTab(gid))}
                className={`min-h-[38px] rounded-full font-display text-base tracking-wider uppercase transition-all cursor-pointer ${
                  active
                    ? 'bg-gradient-to-b from-[#FFE066] via-[#D9AA3C] to-[#9E751A] text-[#081021] shadow'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                GROUP {gid}
              </button>
            );
          })}
        </div>
      )}

      {tournament.formatId === 'odi_wc'
        ? renderGroupTable('ALL', fmt.qualifyPerGroup)
        : renderGroupTable(selectedGroupTab, fmt.qualifyPerGroup)}

      {/* Other Group Leaders Card (T20 WC) */}
      {tournament.formatId === 't20_wc' && otherLeaders.length > 0 && (
        <div className="rounded-xl border border-white/15 bg-[#09142B] px-4 py-3 text-center">
          <div className="font-display text-base tracking-wider text-white uppercase">
            GROUP {otherGroupId} LEADERS
          </div>
          <div className="text-xs font-mono-num text-slate-200 mt-1">
            {otherLeaders
              .map(
                (r, idx) =>
                  `${idx + 1}. ${getTeam(r.teamId).short} ${r.points} pts (${formatNrr(r.nrr)})`
              )
              .join('  •  ')}
          </div>
        </div>
      )}

      {/* Tie-Breaker Footer Note */}
      <div className="text-center text-xs text-slate-300 pt-1">
        <div className="font-display tracking-wider uppercase text-white text-sm">
          TIE-BREAKER RULE:
        </div>
        <div className="text-[11px] text-slate-300 mt-0.5">
          Points → Net Run Rate (NRR) → Head-to-Head
        </div>
      </div>
    </div>
  );
}
