# API Contract

All mandatory competition endpoints and payload formats are implemented and verified against the running localhost stack (`http://localhost:5000`).

## Base URLs (Local Development)

- **REST API:** `http://localhost:5000`
- **WebSocket:** `ws://localhost:5000/ws`

---

## 1. Health Check *(Verified)*

- **Endpoint:** `GET /api/health`
- **Auth:** Public
- **Response (`200 OK`):**
```json
{
  "status": "ok"
}
```

---

## 2. User Signup *(Verified)*

- **Endpoint:** `POST /api/auth/signup`
- **Auth:** Public (always assigns role `FAN`; client-supplied `role: "ADMIN"` is ignored)
- **Request:**
```json
{
  "email": "fan@example.com",
  "password": "ExamplePassword123!",
  "name": "Cricket Fan"
}
```
- **Response (`201 Created`):**
```json
{
  "token": "<jwt>",
  "user": {
    "id": "...",
    "name": "Cricket Fan",
    "email": "fan@example.com",
    "role": "FAN"
  }
}
```
*(Never returns `passwordHash`.)*

---

## 3. User Login *(Verified)*

- **Endpoint:** `POST /api/auth/login`
- **Auth:** Public (`401` generic error for unknown email or wrong password)
- **Request:**
```json
{
  "email": "fan@example.com",
  "password": "ExamplePassword123!"
}
```
- **Response (`200 OK`):**
```json
{
  "token": "<jwt>",
  "user": {
    "id": "...",
    "name": "Cricket Fan",
    "email": "fan@example.com",
    "role": "FAN"
  }
}
```

---

## 4. List Matches *(Verified)*

- **Endpoint:** `GET /api/matches`
- **Auth:** Public (always includes match with exact ID `"demo"` and current scoreboard)

---

## 5. Get Match Balls *(Verified)*

- **Endpoint:** `GET /api/matches/:id/balls?since=<seq>`
- **Auth:** Public (`400` on invalid `since`, `404` on unknown match)
- **Response (`200 OK`):**
```json
{
  "balls": [
    {
      "type": "ball",
      "seq": 1,
      "commentary": "...",
      "commentarySource": "ollama"
    }
  ]
}
```
Balls are returned in strictly ascending `seq` order with no duplicates.

---

## 6. Match Scorecard *(Additional Read-Only Endpoint — Verified)*

- **Endpoint:** `GET /api/matches/:id/scorecard`
- **Auth:** Public
- **Response (`200 OK`):** Full persisted batting (including non-striker run-outs), bowling, extras, wides, no-balls, and active partnership per innings for the active match cycle.

---

## 7. WebSocket Stream *(Verified)*

- **Endpoint:** `WS /ws?matchId=<id>&since=<seq>`
- **Behavior:** Race-condition-safe replay of all missed deliveries (`seq > since`) in ascending order before live events, followed by `{ "type": "sync_complete" }`.
- **Ball Event Payload:**
```json
{
  "type": "ball",
  "seq": 1
}
```
*(Additional non-ball room events: `scoreboard`, `prediction_open`, `prediction_locked`, `over_result`, `leaderboard_update`, `chat_message`, `commentary`, `innings_summary`.)*

---

## 8. Create Over Prediction *(Verified)*

- **Endpoint:** `POST /api/matches/:id/predictions`
- **Auth:** Authenticated user (`401` if unauthenticated)
- **Allowed Buckets:** `"0-5"`, `"6-10"`, `"11+"`
- **Rules:** Accepted only before the target over starts (locks on first delivery including wide/no-ball); one prediction per user per over per innings per cycle (`409` on duplicate/locked); scoring: exact = `10` pts, adjacent = `3` pts, non-adjacent = `0` pts.
- **Request:**
```json
{
  "innings": 1,
  "over": 2,
  "bucket": "6-10"
}
```

---

## 9. Match Leaderboard *(Verified)*

- **Endpoint:** `GET /api/matches/:id/leaderboard`
- **Auth:** Public (active match cycle, no private user fields exposed)

---

## 10. Fan Chat *(Verified)*

- **Endpoint:** `POST /api/matches/:id/chat` & `GET /api/matches/:id/chat?limit=50&cursor=<id>`
- **Auth:** `POST` requires authenticated user; `GET` is public.
- **Rules:** Rolling rate limit of `5` messages per `10` seconds per user (`429` + `Retry-After`); AI moderation rejects abusive messages with HTTP `422` (never stored or broadcast); fails closed with HTTP `503` if moderation is unavailable.
- **Request:**
```json
{
  "text": "What a brilliant shot!"
}
```

---

## 11. Ask the Match *(Verified)*

- **Endpoint:** `POST /api/matches/:id/ask`
- **Auth:** Authenticated user (`401` if unauthenticated)
- **Rules:** Strictly grounded in single-cycle persisted PostgreSQL match statistics; never invents statistics; refuses unsupported/injection questions with `"I can only answer questions using the available data from this match."`
- **Request:**
```json
{
  "question": "Who is the top scorer?"
}
```
- **Response (`200 OK`):**
```json
{
  "answer": "..."
}
```

---

## 12. Manual Match Simulation Trigger *(Verified)*

- **Endpoint:** `POST /api/matches/:id/simulate`
- **Auth:** **ADMIN role required** (`401` unauthenticated, `403` `FAN`, `200` `ADMIN`)

---

## 13. AI Innings Summaries *(Phase 11 — Verified)*

- **Endpoint:** `GET /api/matches/:id/summaries?cycle=<number>`
- **Auth:** Public
- **Response (`200 OK`):**
```json
{
  "matchId": "demo",
  "summaries": [
    {
      "id": "...",
      "matchId": "demo",
      "cycle": 25,
      "inningsNumber": 1,
      "battingTeamName": "Coastal Comets",
      "bowlingTeamName": "Deccan Strikers",
      "finalScore": "206/3",
      "overs": "20.0",
      "summary": "Coastal Comets posted 206/3 in 20.0 overs at 10.30 RPO, setting a target of 207.",
      "highlights": ["...", "...", "..."],
      "provider": "ollama",
      "model": "qwen2.5:1.5b",
      "isFallback": false,
      "createdAt": "..."
    }
  ]
}
```

---

## 14. Web Push Wicket Notifications *(Phase 12 — Verified)*

- `GET /api/notifications/vapid-public-key` → `{ "enabled": true, "publicKey": "<public-vapid-key>" }` (never returns private key)
- `GET /api/notifications/status?endpoint=<url>` → `{ "configured": true, "subscribed": true }`
- `POST /api/notifications/subscribe` → Validates `https` (or `localhost`/`127.0.0.1`) endpoint + `p256dh` + `auth`, stores subscription in PostgreSQL
- `DELETE /api/notifications/unsubscribe` → Deletes subscription by endpoint

---

## Standard Error Format *(Verified)*

```json
{
  "error": {
    "code": "NOT_FOUND",
    "message": "Route GET /api/example not found"
  }
}
```
