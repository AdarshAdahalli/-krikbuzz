export const DEMO_MATCH_ID = 'demo' as const;

export const USER_ROLES = ['FAN', 'ADMIN'] as const;

export const PREDICTION_BUCKETS = ['0-5', '6-10', '11+'] as const;

export const PREDICTION_POINTS = {
  EXACT: 10,
  ADJACENT: 3,
  MISS: 0,
} as const;

export const MATCH_STATUSES = ['upcoming', 'live', 'innings_break', 'completed'] as const;

export const EXTRA_TYPES = ['none', 'wide', 'no_ball', 'bye', 'leg_bye'] as const;

export const DISMISSAL_TYPES = [
  'bowled',
  'caught',
  'lbw',
  'run_out',
  'stumped',
  'hit_wicket',
] as const;

export const PLAYER_ROLES = ['batter', 'bowler', 'all_rounder', 'wicket_keeper'] as const;

export const CHAT_RATE_LIMIT = {
  MAX_MESSAGES: 5,
  WINDOW_MS: 10_000,
} as const;

export const SIMULATOR_DEFAULTS = {
  TARGET_INTERVAL_MS: 2_500,
  MAX_INTERVAL_MS: 3_000,
  BALLS_PER_OVER: 6,
} as const;

export const API_ROUTES = {
  HEALTH: '/api/health',
  AUTH_SIGNUP: '/api/auth/signup',
  AUTH_LOGIN: '/api/auth/login',
  MATCHES: '/api/matches',
  MATCH_BALLS: (matchId: string) => `/api/matches/${matchId}/balls`,
  MATCH_PREDICTIONS: (matchId: string) => `/api/matches/${matchId}/predictions`,
  MATCH_LEADERBOARD: (matchId: string) => `/api/matches/${matchId}/leaderboard`,
  MATCH_CHAT: (matchId: string) => `/api/matches/${matchId}/chat`,
  MATCH_ASK: (matchId: string) => `/api/matches/${matchId}/ask`,
  MATCH_SIMULATE: (matchId: string) => `/api/matches/${matchId}/simulate`,
} as const;
