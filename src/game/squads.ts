import type { BowlerArchetype, Handedness } from './types';

export interface SquadPlayer {
  id: string;
  name: string;
  battingOrder: number; // 1..11
  role:
    | 'Opener'
    | 'Top Order'
    | 'Middle Order'
    | 'Wicketkeeper'
    | 'All-Rounder'
    | 'Fast Bowler'
    | 'Medium Pacer'
    | 'Off-Spinner'
    | 'Leg-Spinner';
  handedness: Handedness;
  bowlerArchetype?: BowlerArchetype;
  career: {
    matches: number;
    runs: number;
    average: number;
    strikeRate: number;
    highScore: number;
    fifties: number;
    hundreds: number;
    wickets?: number;
    economy?: number;
  };
}

function p(
  teamShort: string,
  order: number,
  name: string,
  role: SquadPlayer['role'],
  handedness: Handedness,
  matches: number,
  runs: number,
  average: number,
  strikeRate: number,
  highScore: number,
  fifties: number,
  hundreds: number,
  bowlerArchetype?: BowlerArchetype,
  wickets?: number,
  economy?: number
): SquadPlayer {
  return {
    id: `${teamShort.toLowerCase()}-${order}`,
    name,
    battingOrder: order,
    role,
    handedness,
    bowlerArchetype,
    career: {
      matches,
      runs,
      average,
      strikeRate,
      highScore,
      fifties,
      hundreds,
      wickets,
      economy,
    },
  };
}

const RAW_SQUADS: Record<string, SquadPlayer[]> = {
  IND: [
    p('IND', 1, 'A. Kulkarni', 'Opener', 'RHB', 84, 2864, 37.2, 139.4, 114, 21, 3),
    p('IND', 2, 'R. Deshmukh', 'Opener', 'LHB', 68, 2248, 35.8, 144.6, 108, 16, 2),
    p('IND', 3, 'V. Nair', 'Top Order', 'RHB', 112, 4120, 44.3, 136.8, 122, 34, 4),
    p('IND', 4, 'S. Banerjee', 'Middle Order', 'RHB', 76, 2410, 38.9, 149.2, 104, 18, 1),
    p('IND', 5, 'K. Joshi', 'Wicketkeeper', 'LHB', 64, 1795, 33.4, 141.7, 92, 12, 0),
    p('IND', 6, 'H. Rathore', 'All-Rounder', 'RHB', 82, 1690, 29.8, 148.5, 86, 8, 0, 'medium', 74, 7.6),
    p('IND', 7, 'P. Menon', 'All-Rounder', 'LHB', 59, 980, 26.5, 134.2, 68, 4, 0, 'off_spin', 68, 6.7),
    p('IND', 8, 'N. Tiwari', 'Leg-Spinner', 'RHB', 52, 265, 14.2, 108.4, 34, 0, 0, 'leg_spin', 79, 6.9),
    p('IND', 9, 'D. Chawla', 'Off-Spinner', 'RHB', 46, 210, 12.6, 102.0, 28, 0, 0, 'off_spin', 63, 6.8),
    p('IND', 10, 'M. Thakur', 'Medium Pacer', 'RHB', 61, 184, 11.4, 112.5, 24, 0, 0, 'medium', 82, 7.8),
    p('IND', 11, 'T. Rawat', 'Fast Bowler', 'RHB', 73, 112, 8.9, 94.6, 19, 0, 0, 'express', 104, 7.2),
  ],
  AUS: [
    p('AUS', 1, 'L. Mercer', 'Opener', 'RHB', 79, 2690, 36.1, 143.2, 118, 19, 3),
    p('AUS', 2, 'C. Hollis', 'Opener', 'LHB', 88, 3015, 38.4, 146.5, 109, 24, 2),
    p('AUS', 3, 'M. Callahan', 'Top Order', 'RHB', 71, 2320, 36.8, 137.4, 98, 17, 0),
    p('AUS', 4, 'B. Sinclair', 'Middle Order', 'RHB', 65, 2045, 34.7, 152.1, 112, 14, 1),
    p('AUS', 5, 'J. McAllister', 'Wicketkeeper', 'LHB', 54, 1340, 29.8, 139.0, 81, 8, 0),
    p('AUS', 6, 'D. Gallagher', 'All-Rounder', 'RHB', 84, 1820, 31.2, 147.6, 89, 10, 0, 'medium', 69, 7.9),
    p('AUS', 7, 'T. OConnor', 'All-Rounder', 'LHB', 49, 780, 24.4, 136.5, 62, 3, 0, 'off_spin', 54, 7.1),
    p('AUS', 8, 'N. Hargrave', 'Leg-Spinner', 'RHB', 62, 230, 11.9, 101.2, 29, 0, 0, 'leg_spin', 88, 7.0),
    p('AUS', 9, 'S. Keaton', 'Medium Pacer', 'RHB', 70, 340, 14.5, 118.4, 38, 0, 0, 'medium', 91, 7.5),
    p('AUS', 10, 'R. Donovan', 'Fast Bowler', 'RHB', 81, 165, 10.2, 106.0, 22, 0, 0, 'express', 112, 7.3),
    p('AUS', 11, 'E. Bramwell', 'Fast Bowler', 'RHB', 44, 88, 7.8, 90.4, 16, 0, 0, 'express', 64, 7.6),
  ],
  ENG: [
    p('ENG', 1, 'O. Bennett', 'Opener', 'RHB', 74, 2450, 35.6, 146.9, 115, 18, 2),
    p('ENG', 2, 'H. Whitaker', 'Opener', 'LHB', 66, 2090, 34.1, 141.2, 102, 14, 1),
    p('ENG', 3, 'E. Fletcher', 'Top Order', 'RHB', 82, 2680, 38.0, 138.7, 106, 20, 1),
    p('ENG', 4, 'G. Hartley', 'Middle Order', 'RHB', 69, 2110, 34.9, 150.4, 96, 15, 0),
    p('ENG', 5, 'S. Aldridge', 'Wicketkeeper', 'LHB', 61, 1580, 31.6, 143.8, 88, 10, 0),
    p('ENG', 6, 'L. Pemberton', 'All-Rounder', 'RHB', 77, 1610, 28.9, 145.3, 84, 9, 0, 'medium', 72, 7.7),
    p('ENG', 7, 'C. Ashworth', 'All-Rounder', 'LHB', 53, 840, 25.2, 132.4, 61, 3, 0, 'off_spin', 61, 6.8),
    p('ENG', 8, 'A. Redfern', 'Leg-Spinner', 'RHB', 64, 215, 12.1, 104.2, 27, 0, 0, 'leg_spin', 86, 7.1),
    p('ENG', 9, 'F. Lockwood', 'Medium Pacer', 'RHB', 58, 275, 13.8, 114.6, 33, 0, 0, 'medium', 75, 7.6),
    p('ENG', 10, 'J. Bramston', 'Fast Bowler', 'RHB', 72, 138, 9.6, 98.5, 21, 0, 0, 'express', 99, 7.4),
    p('ENG', 11, 'W. Thornton', 'Fast Bowler', 'RHB', 49, 74, 7.4, 88.2, 14, 0, 0, 'express', 68, 7.7),
  ],
  PAK: [
    p('PAK', 1, 'Z. Farooqi', 'Opener', 'RHB', 86, 2940, 39.2, 133.5, 116, 24, 2),
    p('PAK', 2, 'H. Qureshi', 'Opener', 'LHB', 74, 2380, 35.1, 142.8, 104, 17, 1),
    p('PAK', 3, 'A. Siddiqui', 'Top Order', 'RHB', 69, 2190, 36.4, 135.9, 99, 16, 0),
    p('PAK', 4, 'F. Mirza', 'Middle Order', 'RHB', 62, 1895, 33.8, 146.7, 94, 13, 0),
    p('PAK', 5, 'M. Latif', 'Wicketkeeper', 'LHB', 58, 1410, 29.4, 136.4, 79, 8, 0),
    p('PAK', 6, 'S. Abbasi', 'All-Rounder', 'RHB', 76, 1520, 28.1, 144.2, 82, 7, 0, 'medium', 68, 7.8),
    p('PAK', 7, 'B. Niazi', 'All-Rounder', 'LHB', 64, 920, 24.9, 133.7, 66, 4, 0, 'off_spin', 77, 6.9),
    p('PAK', 8, 'R. Kazmi', 'Leg-Spinner', 'RHB', 57, 290, 14.8, 116.5, 39, 0, 0, 'leg_spin', 81, 6.8),
    p('PAK', 9, 'T. Mahmood', 'Medium Pacer', 'RHB', 65, 220, 12.2, 110.3, 30, 0, 0, 'medium', 84, 7.5),
    p('PAK', 10, 'N. Afran', 'Fast Bowler', 'RHB', 78, 142, 9.8, 101.0, 23, 0, 0, 'express', 108, 7.2),
    p('PAK', 11, 'I. Haider', 'Fast Bowler', 'RHB', 53, 66, 6.9, 86.4, 15, 0, 0, 'express', 76, 7.4),
  ],
  RSA: [
    p('RSA', 1, 'D. Vermeulen', 'Opener', 'RHB', 78, 2590, 36.4, 141.6, 111, 19, 2),
    p('RSA', 2, 'T. Botha', 'Opener', 'LHB', 83, 2810, 37.9, 145.1, 119, 21, 3),
    p('RSA', 3, 'R. Hendrikse', 'Top Order', 'RHB', 66, 2180, 37.1, 138.2, 101, 16, 1),
    p('RSA', 4, 'G. Coetzee', 'Middle Order', 'RHB', 73, 2340, 38.4, 153.6, 105, 17, 1),
    p('RSA', 5, 'K. Pretorius', 'Wicketkeeper', 'LHB', 59, 1480, 30.8, 142.3, 85, 9, 0),
    p('RSA', 6, 'J. Marais', 'All-Rounder', 'RHB', 68, 1390, 27.6, 146.1, 77, 6, 0, 'medium', 64, 7.7),
    p('RSA', 7, 'S. Naidoo', 'All-Rounder', 'LHB', 52, 740, 22.4, 130.8, 54, 2, 0, 'off_spin', 61, 6.9),
    p('RSA', 8, 'L. Abrahams', 'Leg-Spinner', 'RHB', 56, 170, 10.5, 96.4, 24, 0, 0, 'leg_spin', 79, 7.0),
    p('RSA', 9, 'P. Steenberg', 'Medium Pacer', 'RHB', 62, 245, 13.1, 113.2, 31, 0, 0, 'medium', 80, 7.4),
    p('RSA', 10, 'M. Nkosi', 'Fast Bowler', 'RHB', 75, 158, 10.1, 104.2, 22, 0, 0, 'express', 106, 7.1),
    p('RSA', 11, 'K. Dlamini', 'Fast Bowler', 'RHB', 48, 80, 7.9, 89.5, 16, 0, 0, 'express', 67, 7.5),
  ],
};

function buildFallbackSquad(teamShort: string): SquadPlayer[] {
  const s = teamShort.toUpperCase();
  const baseNames = [
    'A. Fernando',
    'R. Perera',
    'K. Silva',
    'M. Hassan',
    'T. Rahman',
    'D. Jaya',
    'S. Ahmed',
    'N. Rashid',
    'P. Samar',
    'J. Khan',
    'R. Kandasamy',
  ];
  // Use clean regional-style fictional initials without referencing real players
  const safeNames: Record<string, string[]> = {
    NZL: ['M. Halstead', 'C. Wakefield', 'T. Redmayne', 'D. Calder', 'J. Holloway', 'K. Prentiss', 'R. Dunmore', 'S. Avery', 'B. Kerrigan', 'L. McBride', 'N. Whitaker'],
    WI: ['D. Holderby', 'K. Bramble', 'S. Corbin', 'N. Marlowe', 'R. Alleyne', 'J. Sealy', 'A. Stoute', 'T. Weekes', 'C. Greaves', 'M. Prescod', 'O. Hinds'],
    SL: ['K. Jayasena', 'D. Madushanka', 'N. Senaratne', 'C. Bandara', 'P. Gunasekara', 'R. Wickrama', 'S. Abeysinghe', 'T. Samarasinghe', 'M. Rathna', 'A. Gamage', 'L. Herath'],
    BAN: ['T. Mahmud', 'S. Hossain', 'M. Islam', 'N. Chowdhury', 'R. Uddin', 'A. Rahman', 'K. Zaman', 'F. Haque', 'J. Sarkar', 'H. Mollah', 'E. Karim'],
    AFG: ['R. Stanik', 'I. Hotak', 'H. Mangal', 'M. Wardak', 'S. Zadran', 'N. Ahmadzai', 'F. Noori', 'K. Shirzai', 'A. Barak', 'Z. Safi', 'Q. Akbari'],
  };
  const names = safeNames[s] ?? baseNames.map((_, i) => `${s} Player ${i + 1}`);
  return [
    p(s, 1, names[0], 'Opener', 'RHB', 64, 2140, 35.2, 138.4, 107, 15, 1),
    p(s, 2, names[1], 'Opener', 'LHB', 58, 1890, 34.0, 141.6, 101, 13, 1),
    p(s, 3, names[2], 'Top Order', 'RHB', 72, 2410, 36.8, 136.2, 104, 18, 1),
    p(s, 4, names[3], 'Middle Order', 'RHB', 61, 1860, 33.9, 144.8, 92, 12, 0),
    p(s, 5, names[4], 'Wicketkeeper', 'LHB', 55, 1390, 30.2, 139.5, 83, 8, 0),
    p(s, 6, names[5], 'All-Rounder', 'RHB', 67, 1340, 27.9, 142.3, 76, 6, 0, 'medium', 59, 7.6),
    p(s, 7, names[6], 'All-Rounder', 'LHB', 53, 820, 24.1, 131.6, 58, 3, 0, 'off_spin', 62, 6.9),
    p(s, 8, names[7], 'Leg-Spinner', 'RHB', 50, 225, 12.8, 103.5, 31, 0, 0, 'leg_spin', 73, 6.8),
    p(s, 9, names[8], 'Medium Pacer', 'RHB', 54, 205, 11.9, 109.4, 28, 0, 0, 'medium', 69, 7.5),
    p(s, 10, names[9], 'Fast Bowler', 'RHB', 66, 124, 9.2, 95.8, 20, 0, 0, 'express', 88, 7.3),
    p(s, 11, names[10], 'Fast Bowler', 'RHB', 47, 72, 7.5, 88.0, 14, 0, 0, 'express', 61, 7.6),
  ];
}

const SQUAD_CACHE = new Map<string, SquadPlayer[]>();

export function getTeamSquad(teamShort: string): SquadPlayer[] {
  const key = teamShort.toUpperCase();
  const cached = SQUAD_CACHE.get(key);
  if (cached) return cached;
  const squad = RAW_SQUADS[key] ?? buildFallbackSquad(key);
  SQUAD_CACHE.set(key, squad);
  return squad;
}

export function getSquadBatter(teamShort: string, battingOrder: number): SquadPlayer {
  const squad = getTeamSquad(teamShort);
  const idx = Math.max(0, Math.min(squad.length - 1, Math.floor(battingOrder) - 1));
  return squad[idx];
}

export function getSquadBowlerRotation(teamShort: string): SquadPlayer[] {
  const squad = getTeamSquad(teamShort);
  const express = squad.find((pl) => pl.bowlerArchetype === 'express') ?? squad[10];
  const offSpin = squad.find((pl) => pl.bowlerArchetype === 'off_spin') ?? squad[6];
  const medium = squad.find((pl) => pl.bowlerArchetype === 'medium') ?? squad[9];
  const legSpin = squad.find((pl) => pl.bowlerArchetype === 'leg_spin') ?? squad[7];
  return [express, offSpin, medium, legSpin];
}
