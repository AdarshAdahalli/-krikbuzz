import type { z } from 'zod';
import type {
  aiCommentarySchema,
  apiErrorSchema,
  authResponseSchema,
  ballSchema,
  chatMessageRequestSchema,
  chatMessageSchema,
  createPredictionRequestSchema,
  dismissalTypeSchema,
  extraTypeSchema,
  healthResponseSchema,
  inningsSchema,
  leaderboardEntrySchema,
  loginRequestSchema,
  matchQuestionRequestSchema,
  matchQuestionResponseSchema,
  matchQuestionSchema,
  matchSchema,
  matchStatusSchema,
  playerSchema,
  predictionBucketSchema,
  predictionSchema,
  scoreboardSchema,
  signupRequestSchema,
  teamSchema,
  userRoleSchema,
  userSchema,
  webSocketEventSchema,
  wsBallEventSchema,
} from '../schemas/index.js';

export type UserRole = z.infer<typeof userRoleSchema>;
export type User = z.infer<typeof userSchema>;
export type SignupRequest = z.infer<typeof signupRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type AuthResponse = z.infer<typeof authResponseSchema>;
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export type Team = z.infer<typeof teamSchema>;
export type Player = z.infer<typeof playerSchema>;
export type MatchStatus = z.infer<typeof matchStatusSchema>;
export type Match = z.infer<typeof matchSchema>;
export type Innings = z.infer<typeof inningsSchema>;
export type ExtraType = z.infer<typeof extraTypeSchema>;
export type DismissalType = z.infer<typeof dismissalTypeSchema>;
export type Ball = z.infer<typeof ballSchema>;
export type Scoreboard = z.infer<typeof scoreboardSchema>;

export type PredictionBucket = z.infer<typeof predictionBucketSchema>;
export type CreatePredictionRequest = z.infer<typeof createPredictionRequestSchema>;
export type Prediction = z.infer<typeof predictionSchema>;
export type LeaderboardEntry = z.infer<typeof leaderboardEntrySchema>;

export type ChatMessageRequest = z.infer<typeof chatMessageRequestSchema>;
export type ChatMessage = z.infer<typeof chatMessageSchema>;
export type AICommentary = z.infer<typeof aiCommentarySchema>;
export type MatchQuestionRequest = z.infer<typeof matchQuestionRequestSchema>;
export type MatchQuestionResponse = z.infer<typeof matchQuestionResponseSchema>;
export type MatchQuestion = z.infer<typeof matchQuestionSchema>;

export type APIError = z.infer<typeof apiErrorSchema>;
export type WSBallEvent = z.infer<typeof wsBallEventSchema>;
export type WebSocketEvent = z.infer<typeof webSocketEventSchema>;
