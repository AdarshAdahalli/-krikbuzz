# Development Plan

Krikbuzz Live is developed sequentially across 17 phases. Only **Phase 1** has been executed so far.

- **Phase 1 - Project setup** — Monorepo, npm workspaces, strict TypeScript, ESLint/Prettier, shared contracts, Express foundation + `/api/health`, React + Vite + Tailwind shell, Git init, documentation, verification.
- **Phase 2 - Database and Prisma** — Prisma ORM setup, PostgreSQL/Neon-compatible schema, migrations, seed data, and repositories.
- **Phase 3 - Authentication and roles** — Signup/login endpoints, bcrypt password hashing, JWT issuance/verification, server-side `fan`/`admin` authorization.
- **Phase 4 - Cricket simulator and scoring** — Always-live `"demo"` match simulator (target 2.5s interval), persistent deliveries, monotonic sequence numbers across loops/restarts, full cricket scoring engine, `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`, admin-only `POST /api/matches/:id/simulate`.
- **Phase 5 - WebSocket and reconnection** — Native `ws` server attached to HTTP server, `/ws?matchId=<id>&since=<seq>`, missed-ball replay in ascending order before live events, 50 concurrent client latency testing (`< 1s`).
- **Phase 6 - Predictions and leaderboard** — Over run-bucket predictions (`0-5`, `6-10`, `11+`), pre-over cutoff enforcement, uniqueness constraints, 10 / 3 / 0 scoring, `GET /api/matches/:id/leaderboard`.
- **Phase 7 - Chat and moderation** — Authenticated fan chat, 5 messages / 10s rate limit per user, AI moderation rejecting abusive messages with HTTP `422`.
- **Phase 8 - AI commentary and Q&A** — Local Ollama provider abstraction, non-blocking ball-by-ball AI commentary grounded strictly in ball data, `POST /api/matches/:id/ask` grounded in stored stats with refusal on missing data.
- **Phase 9 - Premium frontend** — Full scoreboard, live commentary feed, prediction widgets, leaderboard table, chat drawer, Ask the Match interface, auth screens, admin dashboard.
- **Phase 10 - Full integration** — End-to-end wiring of REST, WebSocket, auth, simulator, predictions, chat, and AI across the UI.
- **Phase 11 - Redis and innings summaries** — Optional Redis Pub/Sub adapter for multi-instance broadcasting and AI-generated innings summaries.
- **Phase 12 - Bonus features** — Offline scorecard PWA, wicket notifications, and voice-based match questions.
- **Phase 13 - Testing and optimization** — Load tests (50+ WS clients), Playwright E2E suite, security audit, accessibility polish, bundle/query optimization.
- **Phase 14 - GitHub** — Remote repository setup, CI workflows, clean commit history, secret scanning check.
- **Phase 15 - Backend deployment** — Deploy Express/WebSocket backend with managed PostgreSQL (Neon) and configured CORS.
- **Phase 16 - Frontend deployment** — Deploy React SPA with production `VITE_API_URL` and `VITE_WS_URL`.
- **Phase 17 - Final verification and walkthrough** — Full production smoke tests, competition contract verification, and demo walkthrough.
