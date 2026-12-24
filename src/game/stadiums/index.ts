import type { StadiumId } from '../types';
import { buildCapetownNewlands } from './capetownNewlands';
import { buildDubaiRingArena } from './dubaiRingArena';
import { buildIslamabadMargalla } from './islamabadMargalla';
import { buildLondonLords } from './londonLords';
import { buildMumbaiWankhede } from './mumbaiWankhede';
import type { BuiltStadiumArchitecture, StadiumBuildContext } from './types';

export * from './types';

const STADIUM_BUILDERS: Record<
  StadiumId,
  (ctx: StadiumBuildContext) => BuiltStadiumArchitecture
> = {
  mumbai: buildMumbaiWankhede,
  london: buildLondonLords,
  dubai: buildDubaiRingArena,
  capetown: buildCapetownNewlands,
  islamabad: buildIslamabadMargalla,
};

export function buildStadiumArchitecture(
  stadiumId: StadiumId,
  ctx: StadiumBuildContext
): BuiltStadiumArchitecture {
  const builder = STADIUM_BUILDERS[stadiumId] ?? STADIUM_BUILDERS.mumbai;
  return builder(ctx);
}

export const ALL_STADIUM_IDS: StadiumId[] = [
  'mumbai',
  'london',
  'dubai',
  'capetown',
  'islamabad',
];
