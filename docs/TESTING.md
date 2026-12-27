# Testing Guide & Verification Commands

## Automated Suites (95/95 tests across 3 workspaces)

```powershell
# Typecheck, lint, and production build (incl. PWA dist/sw.js)
npm run typecheck
npm run lint
npm run build

# Full Vitest suite (shared 4 + backend 71 + frontend 20 = 95 tests)
npm run test
```

## Load & Distributed Tests

```powershell
# Test A: Single-instance 50-client 300s WS load + 10-client reconnect
$env:LOAD_DURATION_MS="300000"; $env:LOAD_CLIENTS="50"; npm run test:ws-load

# Test B: Two-instance Redis Pub/Sub 50-client (25+25) 300s WS load + 10-client alternate-instance reconnect
npx tsx backend/scripts/wsDistributedLoadTest.ts --clients-per-instance 25 --duration-sec 300
```

## Manual Interactive Verification Steps (Browser Permissions)

- **B1 Real Web Push Wicket Alert:**
  1. Open `http://localhost:5173/match/demo` in Chrome/Edge (with backend `:5000` running).
  2. Click **Wicket Alerts** → click **Allow** in the browser permission prompt.
  3. Confirm button switches to **Alerts On**.
  4. Wait for the next wicket delivery (or trigger `POST /api/matches/demo/simulate` as admin) and verify the OS notification `WICKET! <Team> <Score> (<Overs> ov)` appears and clicking it focuses `/match/demo`.
- **B3 Real Microphone Voice Ask:**
  1. Sign in at `http://localhost:5173/login`, navigate to `/match/demo` → **Ask AI**.
  2. Click the microphone icon → click **Allow** microphone access.
  3. Speak `"Who is the top scorer?"` → confirm the editable transcript fills the input.
  4. Submit and optionally click the speaker icon to hear the grounded answer read aloud.

See [FINAL_TEST_REPORT.md](FINAL_TEST_REPORT.md) for exact verified results from Phase 13.1.
