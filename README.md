# Krikbuzz Live

Krikbuzz Live is a mobile-first, real-time cricket match centre built as a TypeScript monorepo using npm workspaces (`shared`, `backend`, `frontend`).

> **Status:** Phases 1–13 implemented and verified locally (core M1–M7, Redis Pub/Sub multi-instance scaling + PostgreSQL leader lease fencing, AI innings summaries, Web Push wicket alerts, offline scorecard PWA, and voice-based Ask the Match). Not deployed yet.

## Technology Stack

- **Frontend:** React 19, TypeScript, Vite 6, Tailwind CSS 3, React Router 7, TanStack Query 5, Zustand 5, Axios, Lucide React, Framer Motion, `vite-plugin-pwa` (Workbox `injectManifest`)
- **Backend:** Node.js, Express 4, TypeScript, Native `ws`, Prisma ORM + Neon PostgreSQL, JWT + bcrypt, Zod, Helmet, CORS, Express Rate Limit, Pino logging, `redis` v4, `web-push`
- **AI:** Local Ollama (`qwen2.5:1.5b`) with provider abstraction — no paid API keys required
- **Infrastructure:** npm workspaces, Neon PostgreSQL, Redis 7 (Docker Compose or WSL2), optional single-instance fallback (`REDIS_ENABLED=false`)
- **Testing:** Vitest, Supertest, React Testing Library, WebSocket load tests (single & two-instance), Playwright PWA & responsive verification

## Quick Start

See [docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md) for complete Windows PowerShell setup instructions (Neon, Ollama, Redis, VAPID keys, and multi-instance mode).

```powershell
npm install
npm run dev          # Single-instance (http://localhost:5173 + http://localhost:5000)
npm run dev:multi    # Two-instance Redis mode (:5000 + :5001)
npm run build        # Build shared -> backend -> frontend (with PWA dist/sw.js)
npm run typecheck    # TypeScript check across all 3 workspaces
npm run lint         # ESLint across monorepo
npm run test         # Vitest across shared, backend, and frontend
npm run test:ws-load # 50-client single-instance WS load test
npm run test:ws-distributed # 50-client two-instance Redis WS load test
```

## Documentation

- [docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md) — Local environment setup & commands
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System architecture overview
- [docs/API_CONTRACT.md](docs/API_CONTRACT.md) — Exact REST & WebSocket contract
- [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md) — Engineering walkthrough & demo sequence
- [docs/FINAL_TEST_REPORT.md](docs/FINAL_TEST_REPORT.md) — Honest verified test & evaluation metrics
- [docs/REQUIREMENTS_VERIFICATION.md](docs/REQUIREMENTS_VERIFICATION.md) — Competition requirement matrix
- [docs/PROJECT_STATUS.md](docs/PROJECT_STATUS.md) — Phase-by-phase completion log
- [docs/TESTING.md](docs/TESTING.md) — Testing strategy and commands
