import { Award, MapPin, Shield, X } from 'lucide-react';
import { formatOvers, getStadium, getTeam } from '../../game/data';
import type { TournamentFixture } from '../../game/types';
import { fastTap } from '../../utils/touchUtils';

function FlagSvg({ teamId }: { teamId: string }) {
  switch (teamId) {
    case 'ind':
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="36" height="8" y="0" fill="#FF9933" />
          <rect width="36" height="8" y="8" fill="#FFFFFF" />
          <rect width="36" height="8" y="16" fill="#138808" />
          <circle cx="18" cy="12" r="3" fill="none" stroke="#000080" strokeWidth="1" />
          <circle cx="18" cy="12" r="0.8" fill="#000080" />
        </svg>
      );
    case 'aus':
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="36" height="24" fill="#012169" />
          <rect width="16" height="11" fill="#012169" />
          <path d="M0,0 L16,11 M16,0 L0,11" stroke="#FFFFFF" strokeWidth="2.2" />
          <path d="M0,0 L16,11 M16,0 L0,11" stroke="#C8102E" strokeWidth="1" />
          <path d="M8,0 V11 M0,5.5 H16" stroke="#FFFFFF" strokeWidth="3.2" />
          <path d="M8,0 V11 M0,5.5 H16" stroke="#C8102E" strokeWidth="1.8" />
          <circle cx="8" cy="17.5" r="1.8" fill="#FFFFFF" />
          <circle cx="26" cy="6" r="1.2" fill="#FFFFFF" />
          <circle cx="30" cy="11" r="1.1" fill="#FFFFFF" />
          <circle cx="24" cy="13" r="1.1" fill="#FFFFFF" />
          <circle cx="27" cy="18" r="1.3" fill="#FFFFFF" />
        </svg>
      );
    case 'eng':
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="36" height="24" fill="#FFFFFF" />
          <rect x="15" y="0" width="6" height="24" fill="#CE1124" />
          <rect x="0" y="9" width="36" height="6" fill="#CE1124" />
        </svg>
      );
    case 'pak':
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="36" height="24" fill="#01411C" />
          <rect width="9" height="24" fill="#FFFFFF" />
          <circle cx="23" cy="12" r="5.2" fill="#FFFFFF" />
          <circle cx="24.6" cy="10.8" r="4.3" fill="#01411C" />
          <polygon points="26,8 26.8,10 29,10 27.2,11.2 27.8,13.2 26,12 24.2,13.2 24.8,11.2 23,10 25.2,10" fill="#FFFFFF" />
        </svg>
      );
    case 'sa':
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="36" height="12" y="0" fill="#E03C31" />
          <rect width="36" height="12" y="12" fill="#001489" />
          <polygon points="0,0 16,12 0,24" fill="#000000" />
          <path d="M0,2 L14,12 L0,22 M14,12 H36" fill="none" stroke="#FFFFFF" strokeWidth="6.5" />
          <path d="M0,2 L14,12 L0,22 M14,12 H36" fill="none" stroke="#007749" strokeWidth="4.2" />
          <polygon points="0,5 9.5,12 0,19" fill="#000000" stroke="#FFB81C" strokeWidth="1.4" />
        </svg>
      );
    case 'nz':
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="36" height="24" fill="#00247D" />
          <path d="M0,0 L16,11 M16,0 L0,11" stroke="#FFFFFF" strokeWidth="2.2" />
          <path d="M0,0 L16,11 M16,0 L0,11" stroke="#CC142B" strokeWidth="1" />
          <path d="M8,0 V11 M0,5.5 H16" stroke="#FFFFFF" strokeWidth="3.2" />
          <path d="M8,0 V11 M0,5.5 H16" stroke="#CC142B" strokeWidth="1.8" />
          <circle cx="26" cy="6" r="1.4" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
          <circle cx="30" cy="11" r="1.3" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
          <circle cx="23" cy="12" r="1.3" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
          <circle cx="26" cy="18.5" r="1.5" fill="#CC142B" stroke="#FFFFFF" strokeWidth="0.6" />
        </svg>
      );
    case 'wi':
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="36" height="24" fill="#7B0041" />
          <circle cx="18" cy="12" r="6.5" fill="#FACC15" opacity="0.24" />
          <path d="M12,18 L18,6 L24,18" fill="none" stroke="#FACC15" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="18" cy="8.5" r="2.2" fill="#FACC15" />
          <rect x="9" y="17.5" width="18" height="2" rx="1" fill="#38BDF8" />
        </svg>
      );
    case 'sl':
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="36" height="24" fill="#FFBE29" />
          <rect x="2.5" y="2.5" width="5" height="19" fill="#00534E" />
          <rect x="7.5" y="2.5" width="5" height="19" fill="#EB7400" />
          <rect x="14.5" y="2.5" width="19" height="19" fill="#8D153A" />
          <circle cx="24" cy="12" r="4.5" fill="#FFBE29" opacity="0.9" />
        </svg>
      );
    case 'ban':
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="36" height="24" fill="#006A4E" />
          <circle cx="16" cy="12" r="6.2" fill="#F42A41" />
        </svg>
      );
    case 'afg':
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="12" height="24" x="0" fill="#000000" />
          <rect width="12" height="24" x="12" fill="#D32011" />
          <rect width="12" height="24" x="24" fill="#007A36" />
          <circle cx="18" cy="12" r="3.4" fill="none" stroke="#FFFFFF" strokeWidth="1.1" />
        </svg>
      );
    default: {
      const team = getTeam(teamId);
      return (
        <svg viewBox="0 0 36 24" className="w-full h-full">
          <rect width="36" height="24" fill={team.primary} />
          <rect width="36" height="8" y="16" fill={team.secondary} />
        </svg>
      );
    }
  }
}

export function TeamCrest({
  teamId,
  size = 'md',
  variant = 'flag',
}: {
  teamId: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'flag' | 'circle' | 'badge';
}) {
  const team = getTeam(teamId);

  if (variant === 'badge') {
    const dims =
      size === 'xs'
        ? 'w-6 h-6 text-[9px]'
        : size === 'sm'
          ? 'w-8 h-8 text-[10px]'
          : size === 'lg'
            ? 'w-14 h-14 text-base'
            : size === 'xl'
              ? 'w-20 h-20 text-lg'
              : 'w-10 h-10 text-xs';
    return (
      <div
        className={`${dims} rounded-xl flex items-center justify-center font-display font-bold tracking-wider shrink-0 shadow-md border border-white/25 relative overflow-hidden`}
        style={{
          background: `linear-gradient(135deg, ${team.primary} 0%, ${team.primary}DD 62%, ${team.secondary} 100%)`,
        }}
      >
        <span className="relative z-10 text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
          {team.short}
        </span>
      </div>
    );
  }

  if (variant === 'circle') {
    const dims =
      size === 'xs'
        ? 'w-6 h-6'
        : size === 'sm'
          ? 'w-8 h-8'
          : size === 'lg'
            ? 'w-16 h-16'
            : size === 'xl'
              ? 'w-24 h-24'
              : 'w-11 h-11';
    return (
      <div
        className={`${dims} rounded-full overflow-hidden shrink-0 border-2 border-[#FFC20F]/80 shadow-lg relative`}
      >
        <FlagSvg teamId={teamId} />
        <div className="absolute inset-0 bg-gradient-to-br from-white/20 via-transparent to-black/25 pointer-events-none" />
      </div>
    );
  }

  const dims =
    size === 'xs'
      ? 'w-7 h-[19px] rounded-[4px]'
      : size === 'sm'
        ? 'w-9 h-6 rounded-[5px]'
        : size === 'lg'
          ? 'w-14 h-9 rounded-md'
          : size === 'xl'
            ? 'w-16 h-11 rounded-lg'
            : 'w-11 h-7 rounded-md';

  return (
    <div
      className={`${dims} overflow-hidden shrink-0 border border-white/25 shadow-md relative bg-slate-900`}
      aria-label={`${team.name} flag`}
    >
      <FlagSvg teamId={teamId} />
      <div className="absolute inset-0 bg-gradient-to-b from-white/15 via-transparent to-black/20 pointer-events-none" />
    </div>
  );
}

export function TeamJersey({
  teamId,
  className = 'w-11 h-11',
}: {
  teamId: string;
  className?: string;
}) {
  const team = getTeam(teamId);
  return (
    <div className={`${className} shrink-0 relative flex items-center justify-center`}>
      <svg viewBox="0 0 64 64" className="w-full h-full drop-shadow-[0_3px_6px_rgba(0,0,0,0.65)]">
        <path
          d="M20 10 L10 18 L6 30 L15 33 L18 24 L18 54 L46 54 L46 24 L49 33 L58 30 L54 18 L44 10 L38 14 C34 16 30 16 26 14 Z"
          fill={team.primary}
          stroke="rgba(255,255,255,0.35)"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M25 10 C28 15 36 15 39 10"
          fill="none"
          stroke={team.secondary}
          strokeWidth="3"
          strokeLinecap="round"
        />
        <rect x="20" y="31" width="24" height="3.5" rx="1.5" fill={team.secondary} opacity="0.92" />
        <text
          x="32"
          y="46"
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize="9"
          fontWeight="800"
          fontFamily="monospace"
          opacity="0.92"
        >
          {team.short}
        </text>
      </svg>
    </div>
  );
}

export function ScorecardModal({
  fixture,
  onClose,
}: {
  fixture: TournamentFixture;
  onClose: () => void;
}) {
  const stadium = getStadium(fixture.stadiumId);
  const details = fixture.details;
  const teamA = fixture.teamAId ? getTeam(fixture.teamAId) : null;
  const teamB = fixture.teamBId ? getTeam(fixture.teamBId) : null;

  const firstId = details?.firstBattingTeamId ?? fixture.teamAId ?? '';
  const secondId = details?.secondBattingTeamId ?? fixture.teamBId ?? '';
  const firstTeam = firstId ? getTeam(firstId) : null;
  const secondTeam = secondId ? getTeam(secondId) : null;

  const firstScore =
    fixture.scoreA?.teamId === firstId ? fixture.scoreA : fixture.scoreB;
  const secondScore =
    fixture.scoreA?.teamId === secondId ? fixture.scoreA : fixture.scoreB;

  const renderInningsBlock = (
    teamId: string,
    teamName: string,
    score: typeof firstScore
  ) => {
    const batters = (details?.batters ?? []).filter((b) => b.teamId === teamId);
    const bowlers = (details?.bowlers ?? []).filter((b) => b.teamId !== teamId);

    return (
      <div className="rounded-xl border border-white/10 bg-[#081020] overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-[#0E1B33] border-b border-white/10">
          <div className="flex items-center gap-2 min-w-0">
            <TeamCrest teamId={teamId} size="xs" />
            <span className="text-xs font-bold uppercase tracking-wider text-white truncate">
              {teamName} Innings
            </span>
          </div>
          {score && (
            <span className="font-mono-num text-sm font-bold text-[#FFC20F] shrink-0">
              {score.runs}/{score.wickets}{' '}
              <span className="text-slate-400 text-xs">({formatOvers(score.balls)} ov)</span>
            </span>
          )}
        </div>

        {batters.length > 0 && (
          <div className="px-3.5 py-2">
            <div className="grid grid-cols-12 text-[10px] uppercase tracking-wider text-slate-400 pb-1.5 border-b border-white/5">
              <div className="col-span-6">Batter</div>
              <div className="col-span-2 text-right">R</div>
              <div className="col-span-2 text-right">B</div>
              <div className="col-span-2 text-right">4/6</div>
            </div>
            <div className="divide-y divide-white/5">
              {batters.map((b, idx) => (
                <div key={`${b.name}-${idx}`} className="grid grid-cols-12 py-1.5 text-xs items-center">
                  <div className="col-span-6 text-slate-100 truncate pr-2">
                    {b.name}
                    {!b.out && <span className="text-[#78FF06] ml-1">*</span>}
                  </div>
                  <div className="col-span-2 text-right font-mono-num font-bold text-white">
                    {b.runs}
                  </div>
                  <div className="col-span-2 text-right font-mono-num text-slate-400">
                    {b.balls}
                  </div>
                  <div className="col-span-2 text-right font-mono-num text-slate-400">
                    {b.fours}/{b.sixes}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {bowlers.length > 0 && (
          <div className="px-3.5 py-2 border-t border-white/8 bg-[#060C18]/70">
            <div className="grid grid-cols-12 text-[10px] uppercase tracking-wider text-slate-400 pb-1.5 border-b border-white/5">
              <div className="col-span-6">Bowler</div>
              <div className="col-span-2 text-right">O</div>
              <div className="col-span-2 text-right">R</div>
              <div className="col-span-2 text-right">W</div>
            </div>
            <div className="divide-y divide-white/5">
              {bowlers.map((bw, idx) => (
                <div key={`${bw.name}-${idx}`} className="grid grid-cols-12 py-1.5 text-xs items-center">
                  <div className="col-span-6 text-slate-200 truncate pr-2">{bw.name}</div>
                  <div className="col-span-2 text-right font-mono-num text-slate-400">
                    {formatOvers(bw.balls)}
                  </div>
                  <div className="col-span-2 text-right font-mono-num text-slate-300">
                    {bw.runsConceded}
                  </div>
                  <div className="col-span-2 text-right font-mono-num font-bold text-[#FFC20F]">
                    {bw.wickets}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center pt-safe pb-safe px-safe"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-[#FFC20F]/35 bg-[#0A1324] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sticky top-0 z-10 flex items-center justify-between px-4 py-3.5 bg-[#0C172D]/95 backdrop-blur-md border-b border-white/10">
          <div className="min-w-0">
            <div className="text-[10px] font-mono-num uppercase tracking-wider text-[#FFC20F]">
              {fixture.label} · {fixture.simulatedByAI ? 'AI Simulated' : 'Played Match'}
            </div>
            <h3 className="font-display text-2xl text-white leading-tight truncate">
              {teamA?.short ?? 'TBD'} vs {teamB?.short ?? 'TBD'} Scorecard
            </h3>
          </div>
          <button
            type="button"
            {...fastTap(onClose)}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-white/8 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 pb-6 pb-safe space-y-3.5">
          <div className="rounded-xl border border-[#FFC20F]/30 bg-gradient-to-r from-[#17223B] to-[#0D1628] p-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#FFC20F]">
                {fixture.summaryText ?? 'Match Completed'}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 mt-1">
                <MapPin className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {stadium.name}, {stadium.city}
                </span>
              </div>
            </div>
            {details?.manOfTheMatch && (
              <div className="text-right shrink-0">
                <div className="inline-flex items-center gap-1 text-[10px] uppercase tracking-wider text-[#FFC20F]">
                  <Award className="w-3 h-3" />
                  POTM
                </div>
                <div className="text-xs font-semibold text-white">{details.manOfTheMatch}</div>
              </div>
            )}
          </div>

          {firstTeam && renderInningsBlock(firstId, firstTeam.name, firstScore)}
          {secondTeam && renderInningsBlock(secondId, secondTeam.name, secondScore)}

          {!details && (
            <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Shield className="w-4 h-4 text-slate-500" />
              Detailed innings scorecard unavailable for this match.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
