# Competition Requirements Verification Matrix (Phase 13.1)

| ID | Requirement | Status | Verified Evidence |
| --- | --- | --- | --- |
| M1 | Auth, bcrypt, JWT (in-memory), FAN/ADMIN RBAC | **PASS** | `auth.integration.test.ts` (7/7), `auth.unit.test.ts` (5/5), `Auth.test.tsx` (2/2) |
| M2 | Persistent live cricket feed (`demo`), strict `seq`, rules & replay | **PASS** | `simulator.integration.test.ts`, `cricket-engine.unit.test.ts`, Test A `avg 1901 ms` / `max 2414 ms` (`0` > `3000 ms`), restart recovery |
| M3 | Real-time WebSocket 50 clients `< 1 s`, reconnect & replay | **PASS** | Test A (`300 s`, `:5000`): `6900/6900`, `max 42 ms`, `0` missing/dup/order, `10/10` reconnect (`60` replayed). Test B (`300 s`, `:5000+:5001`): `7850/7850`, `max 182 ms`, `0` > `1000 ms`, `10/10` alternate-instance reconnect (`2` Neon RTT intervals > `3000 ms` noted honestly) |
| M4 | Over predictions (`0-5`/`6-10`/`11+`), wide/no-ball lock, 10/3/0, leaderboard | **PASS** | `predictions.integration.test.ts`, `predictions.unit.test.ts`, `prediction-contract.test.ts`, `PredictionPanel.test.tsx` |
| M5 | Fan chat, `5/10 s` rate limit (`429`), AI moderation (`422`/`503`) | **PASS** | `20/20` safe approved, `20/20` abusive rejected, concurrent `5+1` burst across `:5000+:5001` → `5 × 201`, `1 × 429` (`Retry-After: 10`), `0 × 503` |
| M6 | Non-blocking AI commentary & grounded Ask the Match | **PASS (minor tail)** | Commentary: `182/189` (`96.3%`) genuine AI, `3` fallback (`1.6%`), `4` live-tail pending. Ask: `30/30` supported, `15/15` unsupported refused (`0` hallucinations) |
| M7 | Mobile-first responsive UI, accessibility, offline/reconnect | **PASS** | Playwright: `0 px` overflow across 9 viewports (`320×568`–`1920×1080`), `0` page errors, `0` sensitive storage keys, `offlineReloadOk: true`, `recoveredLive: true` |
| G1 | Redis Pub/Sub dual-instance scaling + single simulator leader | **PASS (interval jitter)** | `7850/7850` exact, `0` > `1000 ms`, `10/10` cross-instance reconnect, failover `fencingToken: 1 → 2` (`seq 6018 → 6025`), distributed Lua `429`. Note `2/156` remote-Neon RTT intervals > `3000 ms` (`max 3446 ms`) |
| G2 | AI innings summaries (both innings, 3 verified highlights) | **PASS** | Cycle 28 Inn 1 (`190/6`) & Inn 2 (`165/10`): both `provider: "ollama", isFallback: false`, `3` verbatim deterministic highlights each |
| B1 | Web Push wicket alerts | **PARTIAL (manual browser grant)** | Backend VAPID, unique `PushDeliveryLog` idempotency & `410` cleanup verified in Vitest; UI verified (`Alerts Blocked` on denied permission). Real OS push popup requires interactive user permission grant |
| B2 | Offline scorecard PWA | **PASS** | `dist/sw.js` (`injectManifest`, 23 entries, `NavigationRoute` fallback, `NetworkOnly` `/api`+`/ws`), IndexedDB public-only cache, Playwright verified `offlineReloadOk: true` & `recoveredLive: true` |
| B3 | Voice-based Ask the Match | **PARTIAL (manual mic grant)** | `SpeechRecognition` + `speechSynthesis` UI verified via mocked Vitest test; real hardware microphone capture requires interactive user gesture & network |
