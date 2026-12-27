# Architecture

## System Overview

Krikbuzz Live is structured as a three-workspace TypeScript monorepo (`shared`, `backend`, `frontend`) designed for independent frontend/backend origins in future deployment.

```mermaid
flowchart LR
  subgraph Client["Frontend (React + Vite + TypeScript)"]
    UI["Mobile-First UI & Pages"]
    TQ["TanStack Query + Axios"]
    ZS["Zustand Store"]
    WSC["WebSocket Client (Phase 5)"]
  end

  subgraph Shared["@krikbuzz/shared"]
    SCH["Zod Schemas, Types & Constants"]
  end

  subgraph Server["Backend (Node.js + Express + TypeScript)"]
    API["Express REST API"]
    MW["Helmet, CORS, Pino, Error Handler"]
    WSS["Native ws Server (Phase 5)"]
    SIM["Match Simulator (Phase 4)"]
    MOD["Chat Moderation & Rate Limiter (Phase 7)"]
    AI["AI Provider Abstraction (Phase 8)"]
    REPO["Repositories / Prisma (Phase 2)"]
  end

  subgraph Data["External / Optional Services (Future Phases)"]
    PG["PostgreSQL / Neon (Phase 2)"]
    RD["Redis Pub/Sub (Phase 11)"]
    OL["Ollama Local LLM (Phase 8)"]
  end

  UI --> TQ
  UI --> ZS
  UI --> WSC
  TQ -->|"HTTP JSON /api/*"| API
  WSC <-->|"WS /ws?matchId=<id>&since=<seq>"| WSS
  API --- MW
  API --> REPO
  SIM --> REPO
  SIM --> WSS
  SIM -.->|"non-blocking"| AI
  MOD --> AI
  REPO --> PG
  WSS -.->|"optional"| RD
  AI --> OL
  SCH -.-> Client
  SCH -.-> Server
```

## Key Architectural Decisions

1. **Shared Contracts (`@krikbuzz/shared`)**
   - Single source of truth for TypeScript types, Zod validation schemas, and constants (e.g., `DEMO_MATCH_ID`, `PREDICTION_BUCKETS`, `CHAT_RATE_LIMIT`).
   - Built with `tsc` (`NodeNext` ESM) and consumed by both `backend` and `frontend`.

2. **Testable Backend Separation (`app.ts` vs `server.ts`)**
   - `backend/src/app.ts` constructs the Express application with security, CORS, JSON parsing, logging, routes, 404 handler, and centralized error handling.
   - `backend/src/server.ts` wraps the Express app in an explicit `node:http` `Server` instance prepared for native `ws` upgrade handling in Phase 5, plus graceful shutdown on `SIGINT`/`SIGTERM`.

3. **Degraded-Safe Health Endpoint**
   - `GET /api/health` returns HTTP `200` with `{"status":"ok"}` with zero dependency on PostgreSQL, Redis, or Ollama so liveness probes and Phase 1 development succeed cleanly.

4. **Frontend Origin Separation**
   - Backend CORS supports one or more comma-separated origins via `FRONTEND_URL`.
   - Frontend reads `VITE_API_URL` and `VITE_WS_URL` strictly from Vite env vars — no server secrets are exposed.

5. **Non-Blocking AI & Provider Abstraction (Future Phases)**
   - Live match deliveries will never wait on Ollama generation.
   - Provider interface allows swapping local Ollama (`qwen2.5:1.5b`) with a hosted model in later deployment phases.

6. **Database & Redis Readiness (Future Phases)**
   - `DATABASE_URL` and `DIRECT_URL` support Neon pooled/direct PostgreSQL connections.
   - `REDIS_URL` is optional for single-instance local development and enables Pub/Sub fanout in Phase 11.
