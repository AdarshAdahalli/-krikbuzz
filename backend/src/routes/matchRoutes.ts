import { Router } from 'express';
import { askMatchHandler } from '../controllers/askController.js';
import { getChatHistoryHandler, postChatHandler } from '../controllers/chatController.js';
import {
  getMatchBallsHandler,
  getMatchSummariesHandler,
  getMatchesHandler,
  simulateMatchHandler,
} from '../controllers/matchController.js';
import {
  createPredictionHandler,
  getFanPredictionHistoryHandler,
  getLeaderboardHandler,
  getMyPredictionsHandler,
} from '../controllers/predictionController.js';
import { getMatchScorecardHandler } from '../controllers/scorecardController.js';
import { authenticate, requireAdmin } from '../middleware/auth.js';

export const matchRouter = Router();

matchRouter.get('/matches', getMatchesHandler);
matchRouter.get('/matches/:id/scorecard', getMatchScorecardHandler);
matchRouter.get('/matches/:id/summaries', getMatchSummariesHandler);
matchRouter.get('/matches/:id/balls', getMatchBallsHandler);
matchRouter.get('/matches/:id/leaderboard', getLeaderboardHandler);
matchRouter.get('/matches/:id/leaderboard/:userId/history', getFanPredictionHistoryHandler);
matchRouter.get('/matches/:id/predictions/me', authenticate, getMyPredictionsHandler);
matchRouter.post('/matches/:id/predictions', authenticate, createPredictionHandler);
matchRouter.get('/matches/:id/chat', getChatHistoryHandler);
matchRouter.post('/matches/:id/chat', authenticate, postChatHandler);
matchRouter.post('/matches/:id/ask', authenticate, askMatchHandler);
matchRouter.post('/matches/:id/simulate', authenticate, requireAdmin, simulateMatchHandler);
