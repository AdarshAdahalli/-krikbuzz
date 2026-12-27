# Krikbuzz Live — Local Setup Guide (Windows PowerShell)

## Prerequisites

- **Node.js** `>= 20.0.0` (verified on `v24.15.0`)
- **npm** `>= 10.0.0`
- **Neon PostgreSQL** database (pooled `DATABASE_URL` and direct `DIRECT_URL`)
- **Ollama** installed locally with model `qwen2.5:1.5b`
- **Redis 7** (either Docker Desktop with `docker compose up -d redis`, OR WSL2 `redis-server` listening on `127.0.0.1:6379`)

## 1. Install Dependencies

```powershell
npm install
```

## 2. Configure Environment Variables

Copy `.env.example` to `.env` inside both `backend/` and `frontend/` (never commit `.env` files).

Key `backend/.env` variables:

```env
PORT=5000
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
DATABASE_URL="<neon-pooled-url>"
DIRECT_URL="<neon-direct-url>"
JWT_SECRET="<strong-random-secret>"
JWT_EXPIRES_IN=7d
AI_PROVIDER=ollama
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_MODEL=qwen2.5:1.5b
REDIS_ENABLED=true
REDIS_URL=redis://127.0.0.1:6379
INSTANCE_ID=backend-1
VAPID_PUBLIC_KEY="<generated-public-key>"
VAPID_PRIVATE_KEY="<generated-private-key>"
VAPID_SUBJECT="mailto:admin@krikbuzz-live.local"
```

Generate local VAPID keys (keep private key secret):

```powershell
npx web-push generate-vapid-keys
```

## 3. Start Local Ollama

```powershell
ollama pull qwen2.5:1.5b
ollama serve
```

## 4. Start Local Redis

**Option A — Docker Compose (recommended):**
```powershell
npm run redis:up
```

**Option B — WSL2 Ubuntu-24.04:**
```powershell
wsl -d Ubuntu-24.04 -u root -- redis-server --bind 127.0.0.1 --port 6379 --appendonly yes --dir /var/lib/redis
```

To run in **single-instance mode without Redis**, set `REDIS_ENABLED=false` in `backend/.env`.

## 5. Database Setup

Stop any running backend dev server before running Prisma generate/migrate on Windows to avoid DLL lock errors:

```powershell
npm run db:generate
npm run db:migrate
npm run db:seed
```

## 6. Run the Application

**Single-instance (recommended for normal dev):**
```powershell
npm run dev
```

- Frontend: `http://localhost:5173`
- Backend API: `http://localhost:5000/api/health`
- WebSocket: `ws://localhost:5000/ws?matchId=demo&since=0`

**Two-instance distributed mode (with Redis Pub/Sub):**
```powershell
npm run dev:multi
```

- Backend 1: `http://localhost:5000` (`INSTANCE_ID=backend-1`)
- Backend 2: `http://localhost:5001` (`INSTANCE_ID=backend-2`)

## 7. Promote an Admin User (Local CLI)

```powershell
npm run auth:promote-admin -- --email fan@example.com
```

## 8. Build & Production Preview (PWA Testing)

```powershell
npm run build
npm run preview --workspace=@krikbuzz/frontend -- --port 4173
```

## 9. Verification Commands

```powershell
npm run typecheck
npm run lint
npm run test
npm run test:ws-load
npm run test:ws-distributed
```
