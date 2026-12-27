import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PredictionPanel } from './PredictionPanel';
import * as predictionService from '../../services/predictionService';
import { useAuthStore } from '../../store/useAuthStore';
import { useMatchStore } from '../../store/useMatchStore';

describe('PredictionPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession();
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
});
