import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AskMatchPanel } from './AskMatchPanel';
import * as askService from '../../services/askService';
import { useAuthStore } from '../../store/useAuthStore';
import { useMatchStore } from '../../store/useMatchStore';

describe('AskMatchPanel & delayed commentary updates', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession();
    useMatchStore.getState().resetMatch('demo');
  });

  it('shows Login to Ask for unauthenticated users', () => {
    render(
      <MemoryRouter>
        <AskMatchPanel matchId="demo" />
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: /login to ask/i })).toBeInTheDocument();
  });

  it('clicks suggested question, submits custom question, and clears history', async () => {
    useAuthStore.getState().setSession({
      token: 'jwt-ask',
      user: { id: 'u1', name: 'Curious Fan', email: 'c@example.com', role: 'FAN' },
    });

    const askSpy = vi
      .spyOn(askService, 'askMatchQuestion')
      .mockResolvedValueOnce('The top scorer is Aarav Nair with 42 runs.')
      .mockResolvedValueOnce('I can only answer questions using the available data from this match.');

    render(
      <MemoryRouter>
        <AskMatchPanel matchId="demo" />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Who is the top scorer?' }));
    expect(await screen.findByText(/Aarav Nair with 42 runs/i)).toBeInTheDocument();

    const input = screen.getByLabelText(/ask a question about this match/i);
    fireEvent.change(input, { target: { value: 'What is the weather?' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(askSpy).toHaveBeenCalledTimes(2);
    });
    expect(
      await screen.findByText(/only answer questions using the available data/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /clear/i }));
    expect(screen.queryByText(/Aarav Nair with 42 runs/i)).not.toBeInTheDocument();
  });

  it('attaches delayed commentary to the exact ball without changing ball order', () => {
    const base = {
      type: 'ball' as const,
      matchId: 'demo',
      cycle: 1,
      innings: 1,
      over: 1,
      isLegalDelivery: true,
      deliveryType: 'DOT',
      strikerId: 'p1',
      strikerName: 'Aarav Nair',
      nonStrikerId: 'p2',
      nonStrikerName: 'Rohan Kulkarni',
      bowlerId: 'b1',
      bowlerName: 'Deepak Chahar',
      runsOffBat: 0,
      extraRuns: 0,
      extraType: 'NONE',
      totalRuns: 0,
      isBoundaryFour: false,
      isBoundarySix: false,
      isFreeHit: false,
      isWicket: false,
      dismissalType: null,
      dismissedPlayerId: null,
      runsAfterBall: 0,
      wicketsAfterBall: 0,
      legalBallsAfterBall: 1,
      scoreAfterBall: '0/0',
      oversAfterBall: '0.1',
      timestamp: new Date().toISOString(),
    };

    useMatchStore.getState().applyBallEvent({ ...base, seq: 1, id: 'b1', ballInOver: 1, legalBallInOver: 1 });
    useMatchStore.getState().applyBallEvent({ ...base, seq: 2, id: 'b2', ballInOver: 2, legalBallInOver: 2 });

    // Commentary for seq 1 arrives AFTER seq 2.
    useMatchStore.getState().applyBallCommentary(1, 'Aarav Nair scores no run.', 'ollama');

    const balls = useMatchStore.getState().balls;
    expect(balls.map((b) => b.seq)).toEqual([2, 1]);
    expect(balls[0]!.commentary).toBeUndefined();
    expect(balls[1]!.commentary).toBe('Aarav Nair scores no run.');
    expect(balls[1]!.commentarySource).toBe('ollama');
  });
});
