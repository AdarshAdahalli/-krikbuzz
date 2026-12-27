export interface PhaseItem {
  phase: number;
  title: string;
  status: 'complete' | 'planned';
  summary: string;
}

export const PHASE_OVERVIEW: PhaseItem[] = [
  {
    phase: 1,
    title: 'Project Setup & Foundation',
    status: 'complete',
    summary: 'Monorepo, strict TypeScript, shared contracts, Express API health check, React shell.',
  },
  {
    phase: 2,
    title: 'Database & Prisma',
    status: 'planned',
    summary: 'PostgreSQL schema, migrations, and repository layer supporting Neon.',
  },
  {
    phase: 3,
    title: 'Authentication & Roles',
    status: 'planned',
    summary: 'JWT auth, bcrypt hashing, signup/login, and fan/admin authorization.',
  },
  {
    phase: 4,
    title: 'Cricket Simulator & Scoring',
    status: 'planned',
    summary: 'Always-live demo match engine with strict sequence numbers and full cricket rules.',
  },
  {
    phase: 5,
    title: 'WebSocket & Reconnection',
    status: 'planned',
    summary: 'Real-time ws delivery and missed-ball recovery via ?since=<seq>.',
  },
  {
    phase: 6,
    title: 'Predictions & Leaderboard',
    status: 'planned',
    summary: 'Over run-bucket predictions with 10 / 3 / 0 scoring and live standings.',
  },
  {
    phase: 7,
    title: 'Chat & AI Moderation',
    status: 'planned',
    summary: 'Rate-limited fan chat with automated moderation returning HTTP 422 on abuse.',
  },
  {
    phase: 8,
    title: 'AI Commentary & Q&A',
    status: 'planned',
    summary: 'Non-blocking Ollama commentary and grounded Ask the Match responses.',
  },
];
