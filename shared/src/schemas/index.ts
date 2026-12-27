import { z } from 'zod';
import {
  DISMISSAL_TYPES,
  EXTRA_TYPES,
  MATCH_STATUSES,
  PLAYER_ROLES,
  PREDICTION_BUCKETS,
  USER_ROLES,
} from '../constants/index.js';

export const userRoleSchema = z.enum(USER_ROLES);

export const userSchema = z.object({
  id: z.string().min(1),
  email: z.string().email(),
  name: z.string().min(1).max(100),
  role: userRoleSchema,
  createdAt: z.string().datetime().optional(),
});

export const signupRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email('Please enter a valid email address'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(100, 'Name must be at most 100 characters'),
});

export const loginRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required').max(128),
});

export const authResponseSchema = z.object({
  token: z.string().min(1),
  user: userSchema,
});

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
});

export const teamSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  shortName: z.string().min(2).max(5),
  primaryColor: z.string().min(1).optional(),
});

export const playerSchema = z.object({
  id: z.string().min(1),
  teamId: z.string().min(1),
  name: z.string().min(1),
  role: z.enum(PLAYER_ROLES),
});

export const matchStatusSchema = z.enum(MATCH_STATUSES);

export const matchSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  status: matchStatusSchema,
  format: z.string().min(1),
  totalOvers: z.number().int().positive(),
  cycle: z.number().int().positive(),
  currentInnings: z.number().int().min(1).max(2),
  homeTeam: teamSchema,
  awayTeam: teamSchema,
  venue: z.string().min(1).optional(),
  target: z.number().int().positive().nullable().optional(),
  startedAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
});

export const inningsSchema = z.object({
  id: z.string().min(1),
  matchId: z.string().min(1),
  cycle: z.number().int().positive(),
  number: z.number().int().min(1).max(2),
  battingTeamId: z.string().min(1),
  bowlingTeamId: z.string().min(1),
  runs: z.number().int().nonnegative(),
  wickets: z.number().int().min(0).max(10),
  legalBalls: z.number().int().nonnegative(),
  extras: z.number().int().nonnegative(),
  overs: z.string(),
  runRate: z.number().nonnegative(),
  target: z.number().int().positive().nullable().optional(),
  isCompleted: z.boolean(),
});

export const extraTypeSchema = z.enum(EXTRA_TYPES);
export const dismissalTypeSchema = z.enum(DISMISSAL_TYPES);

export const ballSchema = z.object({
  seq: z.number().int().positive(),
  matchId: z.string().min(1),
  cycle: z.number().int().positive(),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().positive(),
  ballInOver: z.number().int().min(1),
  isLegalDelivery: z.boolean(),
  strikerId: z.string().min(1),
  nonStrikerId: z.string().min(1),
  bowlerId: z.string().min(1),
  runsOffBat: z.number().int().nonnegative(),
  extraRuns: z.number().int().nonnegative(),
  extraType: extraTypeSchema,
  totalRuns: z.number().int().nonnegative(),
  isWicket: z.boolean(),
  dismissalType: dismissalTypeSchema.nullable().optional(),
  dismissedPlayerId: z.string().nullable().optional(),
  scoreAfterBall: z.string().min(1),
  oversAfterBall: z.string().min(1),
  commentary: z.string().nullable().optional(),
  timestamp: z.string().datetime(),
});

export const scoreboardSchema = z.object({
  matchId: z.string().min(1),
  cycle: z.number().int().positive(),
  status: matchStatusSchema,
  inningsNumber: z.number().int().min(1).max(2),
  battingTeam: teamSchema,
  bowlingTeam: teamSchema,
  runs: z.number().int().nonnegative(),
  wickets: z.number().int().min(0).max(10),
  overs: z.string(),
  legalBalls: z.number().int().nonnegative(),
  extras: z.number().int().nonnegative(),
  runRate: z.number().nonnegative(),
  requiredRunRate: z.number().nonnegative().nullable().optional(),
  target: z.number().int().positive().nullable().optional(),
  runsNeeded: z.number().int().nonnegative().nullable().optional(),
  ballsRemaining: z.number().int().nonnegative().nullable().optional(),
  striker: playerSchema.nullable().optional(),
  nonStriker: playerSchema.nullable().optional(),
  bowler: playerSchema.nullable().optional(),
  lastSeq: z.number().int().nonnegative(),
});

export const predictionBucketSchema = z.enum(PREDICTION_BUCKETS);

export const createPredictionRequestSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().positive(),
  bucket: predictionBucketSchema,
});

export const predictionSchema = z.object({
  id: z.string().min(1),
  matchId: z.string().min(1),
  userId: z.string().min(1),
  cycle: z.number().int().positive(),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().positive(),
  bucket: predictionBucketSchema,
  actualRuns: z.number().int().nonnegative().nullable().optional(),
  pointsAwarded: z.number().int().nonnegative().nullable().optional(),
  createdAt: z.string().datetime(),
});

export const leaderboardEntrySchema = z.object({
  rank: z.number().int().positive(),
  userId: z.string().min(1),
  name: z.string().min(1),
  points: z.number().int().nonnegative(),
  predictionsCount: z.number().int().nonnegative(),
  exactHits: z.number().int().nonnegative(),
});

export const chatMessageRequestSchema = z.object({
  text: z.string().trim().min(1).max(500),
});

export const chatMessageSchema = z.object({
  id: z.string().min(1),
  matchId: z.string().min(1),
  userId: z.string().min(1),
  userName: z.string().min(1),
  text: z.string().min(1).max(500),
  createdAt: z.string().datetime(),
});

export const aiCommentarySchema = z.object({
  seq: z.number().int().positive(),
  matchId: z.string().min(1),
  text: z.string().min(1),
  provider: z.string().min(1),
  model: z.string().min(1),
  createdAt: z.string().datetime(),
});

export const matchQuestionRequestSchema = z.object({
  question: z.string().trim().min(1).max(500),
});

export const matchQuestionResponseSchema = z.object({
  answer: z.string().min(1),
});

export const matchQuestionSchema = z.object({
  question: z.string().min(1).max(500),
  answer: z.string().min(1),
  matchId: z.string().min(1),
  createdAt: z.string().datetime(),
});

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.unknown().optional(),
  }),
});

export const wsBallEventSchema = z.object({
  type: z.literal('ball'),
  seq: z.number().int().positive(),
  ball: ballSchema.optional(),
  scoreboard: scoreboardSchema.optional(),
});

export const wsCommentaryEventSchema = z.object({
  type: z.literal('commentary'),
  seq: z.number().int().positive(),
  commentary: aiCommentarySchema,
});

export const wsScoreboardEventSchema = z.object({
  type: z.literal('scoreboard'),
  scoreboard: scoreboardSchema,
});

export const wsChatEventSchema = z.object({
  type: z.literal('chat'),
  message: chatMessageSchema,
});

export const wsLeaderboardEventSchema = z.object({
  type: z.literal('leaderboard'),
  entries: z.array(leaderboardEntrySchema),
});

export const wsSyncCompleteEventSchema = z.object({
  type: z.literal('sync_complete'),
  lastSeq: z.number().int().nonnegative(),
});

export const wsErrorEventSchema = z.object({
  type: z.literal('error'),
  code: z.string().min(1),
  message: z.string().min(1),
});

export const webSocketEventSchema = z.discriminatedUnion('type', [
  wsBallEventSchema,
  wsCommentaryEventSchema,
  wsScoreboardEventSchema,
  wsChatEventSchema,
  wsLeaderboardEventSchema,
  wsSyncCompleteEventSchema,
  wsErrorEventSchema,
]);
