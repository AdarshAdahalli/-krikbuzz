import type { PredictionBucket } from '@krikbuzz/shared';

export type LiveConnectionStatus =
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'offline'
  | 'error';

export interface PredictionTarget {
  cycle: number;
  innings: number;
  over: number;
}

export interface PredictionWindowState {
  cycle: number;
  innings: number;
  eligibleOver: number | null;
  lockedOver: number | null;
  totalOvers: number;
  lastSeq: number;
  allowFutureOvers?: boolean;
}

export interface OverResultSummary {
  cycle: number;
  innings: number;
  over: number;
  totalRuns: number;
  winningBucket: PredictionBucket;
}

export interface UserPredictionRecord {
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  isSettled: boolean;
  settledAt: string | null;
  createdAt: string;
}

export interface LeaderboardRow {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
  adjacentHits: number;
}

export type PredictionHistoryResult = 'CORRECT' | 'ADJACENT' | 'INCORRECT' | 'VOIDED';

export interface FanPredictionHistoryItem {
  id: string;
  innings: number;
  over: number;
  predictedBucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number;
  result: PredictionHistoryResult;
  settledAt: string | null;
}

export interface FanPredictionHistoryResponse {
  matchId: string;
  cycle: number;
  userId: string;
  name: string;
  rank: number | null;
  totalPoints: number;
  totalSettled: number;
  correctPredictions: number;
  adjacentPredictions: number;
  incorrectPredictions: number;
  voidedPredictions: number;
  history: FanPredictionHistoryItem[];
}

export interface ChatMessageItem {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}

export interface InningsSummaryItem {
  id: string;
  matchId: string;
  cycle: number;
  inningsNumber: number;
  battingTeamName: string;
  bowlingTeamName: string;
  finalScore: string;
  overs: string;
  summary: string;
  highlights: string[];
  provider: string;
  model: string;
  isFallback: boolean;
  createdAt: string;
}

export interface LiveTeam {
  id: string;
  name: string;
  shortName: string;
  primaryColor: string | null;
}

export interface LivePlayerRef {
  id: string;
  name: string;
  role: string;
}

export interface LiveScoreboard {
  matchId: string;
  cycle: number;
  status: string;
  inningsNumber: number;
  battingTeam: LiveTeam;
  bowlingTeam: LiveTeam;
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  extras: number;
  wides: number;
  noBalls: number;
  fours: number;
  sixes: number;
  runRate: number;
  requiredRunRate: number | null;
  target: number | null;
  runsNeeded: number | null;
  ballsRemaining: number | null;
  isFreeHit: boolean;
  striker: LivePlayerRef | null;
  nonStriker: LivePlayerRef | null;
  bowler: LivePlayerRef | null;
  lastSeq: number;
  lastResult: string | null;
  predictionWindow?: PredictionWindowState;
}

export interface LiveBall {
  type: 'ball';
  seq: number;
  id: string;
  matchId: string;
  cycle: number;
  innings: number;
  over: number;
  ballInOver: number;
  legalBallInOver: number | null;
  isLegalDelivery: boolean;
  deliveryType: string;
  strikerId: string;
  strikerName: string;
  nonStrikerId: string;
  nonStrikerName: string;
  bowlerId: string;
  bowlerName: string;
  runsOffBat: number;
  extraRuns: number;
  extraType: string;
  totalRuns: number;
  isBoundaryFour: boolean;
  isBoundarySix: boolean;
  isFreeHit: boolean;
  isWicket: boolean;
  dismissalType: string | null;
  dismissedPlayerId: string | null;
  runsAfterBall: number;
  wicketsAfterBall: number;
  legalBallsAfterBall: number;
  scoreAfterBall: string;
  oversAfterBall: string;
  commentary?: string | null;
  commentarySource?: string | null;
  timestamp: string;
  isReplay?: boolean;
  scoreboard?: LiveScoreboard;
  committedAtMs?: number;
}
