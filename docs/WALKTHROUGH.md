# Krikbuzz Live — Engineering Walkthrough

## 1. System Architecture

Krikbuzz Live is a TypeScript npm-workspaces monorepo (`shared`, `backend`, `frontend`):

- **`shared/`**: Shared Zod schemas, prediction bucket constants, and TypeScript API contracts.
- **`backend/`**: Express + TypeScript REST API, native `ws` WebSocket hub, always-live T20 simulator, Prisma ORM + Neon PostgreSQL, local Ollama (`qwen2.5:1.5b`) AI services, Redis Pub/Sub bus (`redisBus.ts`), PostgreSQL fencing-lease leader coordinator (`simulatorLeader.ts`), distributed Lua sliding-window rate limiter (`chatRateLimiter.ts`), and `web-push` wicket notification service (`pushNotificationService.ts`).
- **`frontend/`**: React 19 + TypeScript + Vite + Tailwind CSS + Zustand + TanStack Query + Axios + Lucide React + Framer Motion + `vite-plugin-pwa` (`injectManifest` custom service worker `src/sw.ts`).

## 2. Core Data Flow (Zero-Blocking Live Pipeline)

1. Leader simulator ticks every `1800 ms` (target headroom below the `3000 ms` limit).
2. Inside one atomic Prisma transaction: `SELECT ... FOR UPDATE` on `matches` (plus `simulator_leases` fencing verification when `REDIS_ENABLED=true`), calculates cricket rules, inserts `Ball` with strictly monotonic `seq`, updates `Innings`/`Match`/`MatchCycle`.
3. Immediately after transaction commit, `matchEventBus` emits `ball`:
   - `wsHub` serializes once and fans out to local clients AND publishes to Redis channel `krikbuzz:match:<id>:events`.
   - Sibling backend instances receive the envelope (ignoring their own `originInstanceId` to prevent loops) and broadcast strictly to their locally connected clients.
   - `commentaryQueue` queues AI commentary asynchronously (never blocking live delivery).
   - `pushNotificationService` claims `(matchId, ballSeq)` atomically via `push_delivery_logs` unique constraint and sends Web Push alerts to subscribed clients.
4. On `over_completed`, predictions settle automatically (10 / 3 / 0 matrix) and `over_result` + `leaderboard_update` broadcast via Redis Pub/Sub.
5. On `innings_completed`, `inningsSummaryService` gathers verified single-innings PostgreSQL stats, generates a concise paraphrase-anchored Ollama summary, keeps 3 verbatim deterministic highlights, persists idempotently in `innings_summaries`, and broadcasts `innings_summary`.

## 3. Security & Privacy Guarantees

- Passwords hashed with `bcrypt`; JWT tokens stored **only in memory** on the frontend (never `localStorage`/`sessionStorage`).
- Role-based access control (`FAN`/`ADMIN`) enforced strictly server-side; public signup ignores client-supplied `role`.
- AI chat moderation runs two layers (deterministic abuse patterns + Ollama structured JSON classification with prompt-injection delimiters) and fails closed with `HTTP 503` when unavailable.
- Distributed rate limit (`5 messages / 10 seconds` per user) runs atomically via Redis Lua script and fails closed (`503`) if Redis is enabled and unreachable.
- Service worker precaches **only static build shell**; `/api/` and `/ws` use `NetworkOnly`.
- IndexedDB (`krikbuzz-public-cache`) stores **only public scoreboard and recent public deliveries**.
- Push private VAPID key never leaves `backend/.env`.

## 4. What Was Verified Locally vs. Hypothetical 100k Scale

- **Verified locally on this machine:**
  - Dual backend instances (`:5000` & `:5001`) backed by Neon PostgreSQL + WSL2 Redis `7.0.15` + Ollama `qwen2.5:1.5b`.
  - 50 concurrent WebSocket clients (`25 + 25` split across `:5000` & `:5001`): `1700/1700` exact delivery, `0` missing/duplicate/out-of-order.
  - Cross-instance chat Pub/Sub fan-out (`5/5` messages delivered to `:5001` listener).
  - Distributed concurrent 6-request rate limit across both instances (`6th` returned `HTTP 429`, `Retry-After: 10`).
  - Automatic simulator leader failover (`backend-1` killed → `backend-2` acquired lease with `fencingToken: 2` and continued sequence `6018 → 6025`).
  - Production PWA build (`dist/sw.js`, `manifest.webmanifest`, offline reload showing cached scorecard + banner).
- **Hypothetical production scaling (NOT load-tested at 100k):**
  - Scaling to 100,000 concurrent fans would require horizontal WS gateway pods behind a Layer-4/7 load balancer, managed Redis Cluster/Streams for fan-out, read replicas / PgBouncer transaction pooling, a dedicated GPU inference pool for Ollama/hosted LLM commentary, and CDN edge caching for `GET /api/matches`.

## 5. Recommended 5-Minute Competition Demo Sequence

1. Open `/` showing the real-time live match card (`Coastal Comets` vs `Deccan Strikers`).
2. Enter `/match/demo`: point out live scoreboard, `Live` badge, recent deliveries strip, ball-by-ball commentary, and scorecard.
3. Click **Register**, create a fan account, and return to `/match/demo`.
4. Submit a prediction for the upcoming over and watch it lock automatically on the first delivery (including wides/no-balls) and settle on over completion.
5. Open **Chat**: send a normal message (approved + appears live), send an abusive message (`HTTP 422`), and show rapid spam hitting `HTTP 429` with countdown.
6. Open **Ask AI**: ask `"Who is the top scorer?"` (grounded DB answer), then ask `"Who won the 2011 World Cup?"` (polite refusal).
7. Demonstrate **Offline PWA**: toggle browser Offline, refresh the page, show the cached scorecard + `"Offline — Showing last updated scorecard."` banner, then go back Online and watch missed balls replay seamlessly to `Live`.
8. Optionally show **Wicket Alerts** toggle and **Voice Input** microphone button in Ask AI.
