import type { PlayerRole } from '@prisma/client';
import { DEMO_MATCH_ID } from '@krikbuzz/shared';

export interface SeedPlayer {
  id: string;
  name: string;
  role: PlayerRole;
  battingOrder: number;
  jerseyNumber: number;
}

export interface SeedTeam {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string;
  players: SeedPlayer[];
}

export const SEED_TEAMS: readonly SeedTeam[] = [
  {
    id: 'team-coastal-comets',
    name: 'Coastal Comets',
    shortName: 'CMT',
    primaryColor: '#10b981',
    players: [
      { id: 'cmt-p01', name: 'Aarav Nair', role: 'BATTER', battingOrder: 1, jerseyNumber: 7 },
      { id: 'cmt-p02', name: 'Rohan Kulkarni', role: 'WICKET_KEEPER', battingOrder: 2, jerseyNumber: 12 },
      { id: 'cmt-p03', name: 'Siddharth Rao', role: 'BATTER', battingOrder: 3, jerseyNumber: 18 },
      { id: 'cmt-p04', name: 'Kabir Menon', role: 'ALL_ROUNDER', battingOrder: 4, jerseyNumber: 24 },
      { id: 'cmt-p05', name: 'Vikram Shetty', role: 'BATTER', battingOrder: 5, jerseyNumber: 9 },
      { id: 'cmt-p06', name: 'Dev Patel', role: 'ALL_ROUNDER', battingOrder: 6, jerseyNumber: 33 },
      { id: 'cmt-p07', name: 'Arjun Deshmukh', role: 'ALL_ROUNDER', battingOrder: 7, jerseyNumber: 14 },
      { id: 'cmt-p08', name: 'Pranav Joshi', role: 'BOWLER', battingOrder: 8, jerseyNumber: 27 },
      { id: 'cmt-p09', name: 'Nikhil Verma', role: 'BOWLER', battingOrder: 9, jerseyNumber: 55 },
      { id: 'cmt-p10', name: 'Harshvardhan Iyer', role: 'BOWLER', battingOrder: 10, jerseyNumber: 88 },
      { id: 'cmt-p11', name: 'Karan Hegde', role: 'BOWLER', battingOrder: 11, jerseyNumber: 99 },
    ],
  },
  {
    id: 'team-deccan-strikers',
    name: 'Deccan Strikers',
    shortName: 'DCS',
    primaryColor: '#38bdf8',
    players: [
      { id: 'dcs-p01', name: 'Ishaan Reddy', role: 'BATTER', battingOrder: 1, jerseyNumber: 10 },
      { id: 'dcs-p02', name: 'Manav Gupta', role: 'BATTER', battingOrder: 2, jerseyNumber: 21 },
      { id: 'dcs-p03', name: 'Tejas Naidu', role: 'WICKET_KEEPER', battingOrder: 3, jerseyNumber: 5 },
      { id: 'dcs-p04', name: 'Varun Krishnan', role: 'ALL_ROUNDER', battingOrder: 4, jerseyNumber: 17 },
      { id: 'dcs-p05', name: 'Aditya Malhotra', role: 'BATTER', battingOrder: 5, jerseyNumber: 45 },
      { id: 'dcs-p06', name: 'Samarth Gowda', role: 'ALL_ROUNDER', battingOrder: 6, jerseyNumber: 11 },
      { id: 'dcs-p07', name: 'Raghav Bansal', role: 'ALL_ROUNDER', battingOrder: 7, jerseyNumber: 29 },
      { id: 'dcs-p08', name: 'Zaid Khan', role: 'BOWLER', battingOrder: 8, jerseyNumber: 63 },
      { id: 'dcs-p09', name: 'Deepak Chahar', role: 'BOWLER', battingOrder: 9, jerseyNumber: 90 },
      { id: 'dcs-p10', name: 'Anirudh Pillai', role: 'BOWLER', battingOrder: 10, jerseyNumber: 41 },
      { id: 'dcs-p11', name: 'Yashwant Bhat', role: 'BOWLER', battingOrder: 11, jerseyNumber: 74 },
    ],
  },
] as const;

export const SEED_DEMO_MATCH = {
  id: DEMO_MATCH_ID,
  title: 'Coastal Comets vs Deccan Strikers',
  format: 'T20',
  totalOvers: 20,
  venue: 'Krikbuzz Arena',
  homeTeamId: SEED_TEAMS[0]!.id,
  awayTeamId: SEED_TEAMS[1]!.id,
  initialCycleNumber: 1,
} as const;
