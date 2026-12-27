import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LeaderboardTable } from './LeaderboardTable';
import * as predictionService from '../../services/predictionService';
import { useAuthStore } from '../../store/useAuthStore';
import { useMatchStore } from '../../store/useMatchStore';
import type { LeaderboardRow } from '../../types/match';

const sampleEntries: LeaderboardRow[] = [
  {
    rank: 1,
    userId: 'u-1',
    name: 'Asha Fan',
    points: 13,
    predictionsCount: 3,
    exactHits: 1,
    adjacentHits: 1,
  },
  {
    rank: 2,
    userId: 'u-2',
    name: 'Ravi Fan',
    points: 3,
    predictionsCount: 1,
    exactHits: 0,
    adjacentHits: 1,
  },
];

describe('LeaderboardTable & FanPredictionHistoryModal', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession();
    useMatchStore.getState().resetMatch('demo');
  });

  it('opens prediction history modal on row click, renders summary and all result badges, and closes on Escape', async () => {
    const fetchSpy = vi
      .spyOn(predictionService, 'fetchFanPredictionHistory')
      .mockResolvedValue({
        matchId: 'demo',
        cycle: 3,
        userId: 'u-1',
        name: 'Asha Fan',
        rank: 1,
        totalPoints: 13,
        totalSettled: 4,
        correctPredictions: 1,
        adjacentPredictions: 1,
        incorrectPredictions: 1,
        voidedPredictions: 1,
        history: [
          {
            id: 'h1',
            innings: 1,
            over: 1,
            predictedBucket: '6-10',
            actualRuns: 8,
            actualBucket: '6-10',
            points: 10,
            result: 'CORRECT',
            settledAt: '2026-12-27T10:00:00.000Z',
          },
          {
            id: 'h2',
            innings: 1,
            over: 2,
            predictedBucket: '0-5',
            actualRuns: 7,
            actualBucket: '6-10',
            points: 3,
            result: 'ADJACENT',
            settledAt: '2026-12-27T10:01:00.000Z',
          },
          {
            id: 'h3',
            innings: 1,
            over: 3,
            predictedBucket: '11+',
            actualRuns: 2,
            actualBucket: '0-5',
            points: 0,
            result: 'INCORRECT',
            settledAt: '2026-12-27T10:02:00.000Z',
          },
          {
            id: 'h4',
            innings: 1,
            over: 19,
            predictedBucket: '6-10',
            actualRuns: null,
            actualBucket: null,
            points: 0,
            result: 'VOIDED',
            settledAt: '2026-12-27T10:03:00.000Z',
          },
        ],
      });

    render(<LeaderboardTable matchId="demo" entries={sampleEntries} cycle={3} />);

    const row = screen.getByRole('button', {
      name: /view settled prediction history for asha fan/i,
    });
    fireEvent.click(row);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith('demo', 'u-1');

    expect(await within(dialog).findByText('Correct (+10)')).toBeInTheDocument();
    expect(within(dialog).getByText('Adjacent (+3)')).toBeInTheDocument();
    expect(within(dialog).getByText('Incorrect (0)')).toBeInTheDocument();
    expect(within(dialog).getByText('Voided')).toBeInTheDocument();
    expect(within(dialog).getByText('#1')).toBeInTheDocument();
    expect(within(dialog).getByText('13')).toBeInTheDocument();

    // Press Escape to close modal.
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('opens modal via keyboard Enter and handles empty and error states with retry', async () => {
    const fetchSpy = vi
      .spyOn(predictionService, 'fetchFanPredictionHistory')
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce({
        matchId: 'demo',
        cycle: 3,
        userId: 'u-2',
        name: 'Ravi Fan',
        rank: 2,
        totalPoints: 0,
        totalSettled: 0,
        correctPredictions: 0,
        adjacentPredictions: 0,
        incorrectPredictions: 0,
        voidedPredictions: 0,
        history: [],
      });

    render(<LeaderboardTable matchId="demo" entries={sampleEntries} cycle={3} />);

    const row = screen.getByRole('button', {
      name: /view settled prediction history for ravi fan/i,
    });
    fireEvent.keyDown(row, { key: 'Enter' });

    expect(
      await screen.findByText(/unable to load prediction history/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(
      await screen.findByText(/no settled predictions recorded for this fan/i),
    ).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: /close prediction history/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
