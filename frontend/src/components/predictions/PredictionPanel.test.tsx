import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { PredictionPanel } from './PredictionPanel';
import * as predictionService from '../../services/predictionService';
import { useAuthStore } from '../../store/useAuthStore';
import { useMatchStore } from '../../store/useMatchStore';

describe('PredictionPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession();
    useMatchStore.setState({ matchId: null, scoreboard: null });
    useMatchStore.getState().resetMatch('demo');
    useMatchStore.getState().setPredictionOpen({ cycle: 1, innings: 1, over: 6 });
  });

  it('shows Login to Predict for unauthenticated users', () => {
    render(
      <MemoryRouter>
        <PredictionPanel matchId="demo" />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: /login to predict/i })).toBeInTheDocument();
  });

  it('submits prediction, displays confirmation, and locks when over starts', async () => {
    useAuthStore.getState().setSession({
      token: 'jwt-test',
      user: { id: 'u1', name: 'Test Fan', email: 'fan@example.com', role: 'FAN' },
    });

    vi.spyOn(predictionService, 'fetchMyPredictionState').mockResolvedValue({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      eligibleOver: 6,
      lockedOver: 5,
      predictions: [],
    });

    const submitSpy = vi.spyOn(predictionService, 'submitMatchPrediction').mockResolvedValue({
      id: 'p1',
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 6,
      bucket: '6-10',
      actualRuns: null,
      actualBucket: null,
      points: null,
      isSettled: false,
      settledAt: null,
      createdAt: new Date().toISOString(),
    });

    render(
      <MemoryRouter>
        <PredictionPanel matchId="demo" />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: /6–10 runs/i }));
    fireEvent.click(screen.getByRole('button', { name: /submit prediction/i }));

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledWith('demo', {
        innings: 1,
        over: 6,
        bucket: '6-10',
      });
    });

    expect(await screen.findByText(/prediction saved/i)).toBeInTheDocument();
    expect(screen.getByText(/prediction locked in for innings 1, over 6/i)).toBeInTheDocument();
  });

  it('shows Predictions Locked when current over is locked', async () => {
    useAuthStore.getState().setSession({
      token: 'jwt-test',
      user: { id: 'u1', name: 'Test Fan', email: 'fan@example.com', role: 'FAN' },
    });
    vi.spyOn(predictionService, 'fetchMyPredictionState').mockResolvedValue({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      eligibleOver: null,
      lockedOver: 20,
      predictions: [],
    });

    useMatchStore.getState().setPredictionLocked({ cycle: 1, innings: 1, over: 6 });

    render(
      <MemoryRouter>
        <PredictionPanel matchId="demo" />
      </MemoryRouter>,
    );

    expect((await screen.findAllByText('Predictions Locked')).length).toBeGreaterThan(0);
  });

  it('refreshes authoritative eligibility on HTTP 409 PREDICTION_LOCKED without auto-submitting', async () => {
    useAuthStore.getState().setSession({
      token: 'jwt-test',
      user: { id: 'u1', name: 'Test Fan', email: 'fan@example.com', role: 'FAN' },
    });
    useMatchStore.getState().setPredictionOpen({ cycle: 1, innings: 1, over: 13 }, 100);

    const fetchSpy = vi
      .spyOn(predictionService, 'fetchMyPredictionState')
      .mockResolvedValueOnce({
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        eligibleOver: 13,
        lockedOver: 12,
        lastSeq: 100,
        predictions: [],
      })
      .mockResolvedValueOnce({
        matchId: 'demo',
        cycle: 1,
        innings: 1,
        eligibleOver: 14,
        lockedOver: 13,
        lastSeq: 101,
        predictions: [],
      });

    const err409 = new AxiosError(
      'Request failed',
      '409',
      undefined,
      undefined,
      {
        status: 409,
        statusText: 'Conflict',
        headers: {},
        config: { headers: new AxiosHeaders() },
        data: {
          error: {
            code: 'PREDICTION_LOCKED',
            message: 'Predictions for innings 1 over 13 are locked',
            details: {
              cycle: 1,
              innings: 1,
              eligibleOver: 14,
              lockedOver: 13,
              totalOvers: 20,
              lastSeq: 101,
            },
          },
        },
      },
    );
    const submitSpy = vi.spyOn(predictionService, 'submitMatchPrediction').mockRejectedValue(err409);

    render(
      <MemoryRouter>
        <PredictionPanel matchId="demo" />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/Inn 1 · Over 13 Open/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /6–10 runs/i }));
    fireEvent.click(screen.getByRole('button', { name: /submit prediction/i }));

    expect(
      await screen.findByText(/Predictions for innings 1 over 13 are locked/i),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Inn 1 · Over 14 Open/i)).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    // Must NEVER auto-submit for Over 14.
    expect(submitSpy).toHaveBeenCalledTimes(1);

    // Moving to Over 15 clears the stale Over 13 error.
    useMatchStore.getState().setPredictionOpen({ cycle: 1, innings: 1, over: 15 }, 107);
    await waitFor(() => {
      expect(
        screen.queryByText(/Predictions for innings 1 over 13 are locked/i),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByText(/Inn 1 · Over 15 Open/i)).toBeInTheDocument();
  });

  it('ignores stale prediction_open and stale REST /predictions/me responses', () => {
    const store = useMatchStore.getState();
    store.resetMatch('demo');
    store.setPredictionOpen({ cycle: 47, innings: 1, over: 14 }, 200);
    store.setPredictionLocked({ cycle: 47, innings: 1, over: 13 }, 200);

    // Stale WS prediction_open for over 13 must NOT overwrite over 14.
    store.setPredictionOpen({ cycle: 47, innings: 1, over: 13 }, 199);
    expect(useMatchStore.getState().eligiblePrediction?.over).toBe(14);

    // Stale WS prediction_open with no seq for an already-locked over must NOT reopen it.
    store.setPredictionOpen({ cycle: 47, innings: 1, over: 13 });
    expect(useMatchStore.getState().eligiblePrediction?.over).toBe(14);

    // Stale REST response (lastSeq 195 < 200) must NOT roll eligible over back to 13.
    store.setMyPredictionState({
      cycle: 47,
      innings: 1,
      eligibleOver: 13,
      lockedOver: 12,
      lastSeq: 195,
      predictions: [],
    });
    expect(useMatchStore.getState().eligiblePrediction?.over).toBe(14);
    expect(useMatchStore.getState().lockedOver?.over).toBe(13);
  });

  it('updates eligiblePrediction during applyBallBatch replay using authoritative predictionWindow', () => {
    const store = useMatchStore.getState();
    store.resetMatch('demo');
    store.setPredictionOpen({ cycle: 1, innings: 1, over: 10 }, 50);

    store.applyBallBatch(
      [
        {
          type: 'ball',
          seq: 79,
          id: 'b-79',
          matchId: 'demo',
          cycle: 1,
          innings: 1,
          over: 14,
          ballInOver: 1,
          legalBallInOver: 1,
          isLegalDelivery: true,
          deliveryType: 'SINGLE',
          strikerId: 'p1',
          strikerName: 'A',
          nonStrikerId: 'p2',
          nonStrikerName: 'B',
          bowlerId: 'p3',
          bowlerName: 'C',
          runsOffBat: 1,
          extraRuns: 0,
          extraType: 'NONE',
          totalRuns: 1,
          isBoundaryFour: false,
          isBoundarySix: false,
          isFreeHit: false,
          isWicket: false,
          dismissalType: null,
          dismissedPlayerId: null,
          runsAfterBall: 100,
          wicketsAfterBall: 3,
          legalBallsAfterBall: 79,
          scoreAfterBall: '100/3',
          oversAfterBall: '13.1',
          timestamp: new Date().toISOString(),
          scoreboard: {
            matchId: 'demo',
            cycle: 1,
            status: 'LIVE',
            inningsNumber: 1,
            battingTeam: { id: 't1', name: 'Coastal Comets', shortName: 'CMT', primaryColor: null },
            bowlingTeam: { id: 't2', name: 'Deccan Strikers', shortName: 'DCS', primaryColor: null },
            runs: 100,
            wickets: 3,
            overs: '13.1',
            legalBalls: 79,
            extras: 0,
            wides: 0,
            noBalls: 0,
            fours: 0,
            sixes: 0,
            runRate: 7.59,
            requiredRunRate: null,
            target: null,
            runsNeeded: null,
            ballsRemaining: null,
            isFreeHit: false,
            striker: null,
            nonStriker: null,
            bowler: null,
            lastSeq: 79,
            lastResult: null,
            predictionWindow: {
              cycle: 1,
              innings: 1,
              eligibleOver: 15,
              lockedOver: 14,
              totalOvers: 20,
              lastSeq: 79,
            },
          },
        },
      ],
      { isReplay: true },
    );

    expect(useMatchStore.getState().eligiblePrediction).toEqual({ cycle: 1, innings: 1, over: 15 });
    expect(useMatchStore.getState().lockedOver).toEqual({ cycle: 1, innings: 1, over: 14 });
    expect(useMatchStore.getState().predictionSyncSeq).toBe(79);
  });

  it('renders Select Over dropdown with statuses and preserves manual future-over selection across live updates', async () => {
    useAuthStore.getState().setSession({
      token: 'jwt-test',
      user: { id: 'u1', name: 'Test Fan', email: 'fan@example.com', role: 'FAN' },
    });
    const store = useMatchStore.getState();
    store.resetMatch('demo');
    store.setMyPredictionState({
      cycle: 1,
      innings: 1,
      eligibleOver: 3,
      lockedOver: 2,
      totalOvers: 6,
      lastSeq: 10,
      allowFutureOvers: true,
      predictions: [
        {
          id: 'p-5',
          matchId: 'demo',
          cycle: 1,
          innings: 1,
          over: 5,
          bucket: '11+',
          actualRuns: null,
          actualBucket: null,
          points: null,
          isSettled: false,
          settledAt: null,
          createdAt: new Date().toISOString(),
        },
      ],
    });

    vi.spyOn(predictionService, 'fetchMyPredictionState').mockResolvedValue({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      eligibleOver: 3,
      lockedOver: 2,
      totalOvers: 6,
      lastSeq: 10,
      allowFutureOvers: true,
      predictions: [
        {
          id: 'p-5',
          matchId: 'demo',
          cycle: 1,
          innings: 1,
          over: 5,
          bucket: '11+',
          actualRuns: null,
          actualBucket: null,
          points: null,
          isSettled: false,
          settledAt: null,
          createdAt: new Date().toISOString(),
        },
      ],
    });

    const submitSpy = vi.spyOn(predictionService, 'submitMatchPrediction').mockResolvedValue({
      id: 'p-4',
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 4,
      bucket: '6-10',
      actualRuns: null,
      actualBucket: null,
      points: null,
      isSettled: false,
      settledAt: null,
      createdAt: new Date().toISOString(),
    });

    render(
      <MemoryRouter>
        <PredictionPanel matchId="demo" />
      </MemoryRouter>,
    );

    const select = await screen.findByLabelText(/select over/i);
    expect(select).toHaveValue('3');

    const options = Array.from(select.querySelectorAll('option'));
    expect(options.map((o) => o.textContent)).toEqual([
      'Over 1 — Completed',
      'Over 2 — In Progress',
      'Over 3 — Available',
      'Over 4 — Available',
      'Over 5 — Already Predicted',
      'Over 6 — Available',
    ]);
    expect(options[0]).toBeDisabled();
    expect(options[1]).toBeDisabled();
    expect(options[2]).not.toBeDisabled();
    expect(options[3]).not.toBeDisabled();
    expect(options[4]).toBeDisabled();
    expect(options[5]).not.toBeDisabled();

    // Manually select Over 4 and verify live update locking Over 3 preserves Over 4!
    fireEvent.change(select, { target: { value: '4' } });
    expect(select).toHaveValue('4');

    useMatchStore.getState().setPredictionLocked({ cycle: 1, innings: 1, over: 3 }, 11);
    useMatchStore.getState().setPredictionOpen({ cycle: 1, innings: 1, over: 4 }, 11);

    await waitFor(() => {
      expect(select).toHaveValue('4');
    });

    fireEvent.click(screen.getByRole('button', { name: /6–10 runs/i }));
    fireEvent.click(screen.getByRole('button', { name: /submit prediction/i }));

    await waitFor(() => {
      expect(submitSpy).toHaveBeenCalledWith('demo', {
        innings: 1,
        over: 4,
        bucket: '6-10',
      });
    });
  });

  it('disables future overs when allowFutureOvers is false', async () => {
    useAuthStore.getState().setSession({
      token: 'jwt-test',
      user: { id: 'u1', name: 'Test Fan', email: 'fan@example.com', role: 'FAN' },
    });
    vi.spyOn(predictionService, 'fetchMyPredictionState').mockResolvedValue({
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      eligibleOver: 2,
      lockedOver: 1,
      totalOvers: 4,
      lastSeq: 5,
      allowFutureOvers: false,
      predictions: [],
    });

    render(
      <MemoryRouter>
        <PredictionPanel matchId="demo" />
      </MemoryRouter>,
    );

    const select = await screen.findByLabelText(/select over/i);
    await waitFor(() => {
      expect(select.querySelectorAll('option')).toHaveLength(4);
    });
    const options = Array.from(select.querySelectorAll('option'));
    expect(options[0]).toBeDisabled(); // Over 1 - In Progress
    expect(options[1]).not.toBeDisabled(); // Over 2 - Available
    expect(options[2]).toBeDisabled(); // Over 3 - Next Over Only
    expect(options[3]).toBeDisabled(); // Over 4 - Next Over Only
    expect(options[2]?.textContent).toContain('Next Over Only');
  });

  it('clears stale lastOverResult across innings and match cycle transitions', () => {
    const store = useMatchStore.getState();
    store.resetMatch('demo');
    store.setOverResult({
      cycle: 1,
      innings: 1,
      over: 20,
      totalRuns: 14,
      winningBucket: '11+',
    });
    expect(useMatchStore.getState().lastOverResult).not.toBeNull();

    // Advancing to Innings 2 of the same cycle MUST clear Innings 1's lastOverResult.
    store.setPredictionOpen({ cycle: 1, innings: 2, over: 1 }, 125);
    expect(useMatchStore.getState().lastOverResult).toBeNull();

    // Set Innings 2 result, then advance to Cycle 2 -> MUST clear as well.
    store.setOverResult({
      cycle: 1,
      innings: 2,
      over: 20,
      totalRuns: 8,
      winningBucket: '6-10',
    });
    store.applyAuthoritativePredictionWindow({
      cycle: 2,
      innings: 1,
      eligibleOver: 1,
      lockedOver: null,
      totalOvers: 20,
      lastSeq: 250,
    });
    expect(useMatchStore.getState().lastOverResult).toBeNull();
  });
});
