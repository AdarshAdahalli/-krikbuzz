import type { LiveScoreboard, LiveTeam } from '../types/match';
import { apiClient } from './apiClient';

export interface ScorecardBatterRow {
  playerId: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
  isOnStrike: boolean;
  isNotOutActive: boolean;
}

export interface ScorecardBowlerRow {
  playerId: string;
  name: string;
  overs: string;
  legalBalls: number;
  runsConceded: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
  isCurrentBowler: boolean;
}

export interface ScorecardInningsDTO {
  inningsNumber: number;
  battingTeam: { id: string; name: string };
  bowlingTeam: { id: string; name: string };
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  extras: number;
  wides: number;
  noBalls: number;
  target: number | null;
  isCompleted: boolean;
  currentPartnership: { runs: number; balls: number } | null;
  batting: ScorecardBatterRow[];
  bowling: ScorecardBowlerRow[];
}

export interface MatchScorecardResponse {
  matchId: string;
  title: string;
  cycle: number;
  currentInnings: number;
  innings: ScorecardInningsDTO[];
}

export interface MatchSummaryDTO {
  id: string;
  title: string;
  format: string;
  totalOvers: number;
  venue: string | null;
  status: string;
  cycle: number;
  currentInnings: number;
  lastSeq: number;
  isAlwaysLive: boolean;
  homeTeam: LiveTeam;
  awayTeam: LiveTeam;
  scoreboard: LiveScoreboard | null;
  updatedAt: string;
}

export async function fetchMatchScorecard(matchId: string): Promise<MatchScorecardResponse> {
  const response = await apiClient.get<MatchScorecardResponse>(
    `/matches/${encodeURIComponent(matchId)}/scorecard`,
  );
  return response.data;
}

export async function fetchMatches(): Promise<MatchSummaryDTO[]> {
  const response = await apiClient.get<{ matches: MatchSummaryDTO[] }>('/matches');
  return response.data.matches;
}
