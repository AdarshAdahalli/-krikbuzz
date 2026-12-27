import { beforeAll, describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from './App';
import * as healthService from './services/healthService';
import * as scorecardService from './services/scorecardService';
import { useMatchStore } from './store/useMatchStore';

function renderWithProviders(initialEntries: string[] = ['/']) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Frontend rendering and live match state handling', () => {
  beforeAll(async () => {
    // Pre-warm React.lazy route chunks in jsdom so first-render assertions never race module transform.
    await Promise.all([import('./pages/HomePage'), import('./pages/MatchCentrePage')]);
  }, 15_000);

  beforeEach(() => {
    vi.restoreAllMocks();
    useMatchStore.getState().resetMatch('__reset__');
  });

  it('renders the real live match card on the home page using backend data', async () => {
    const originalWebSocket = globalThis.WebSocket;
    class MockWebSocket {
      public onmessage: ((ev: MessageEvent) => void) | null = null;
      public onerror: (() => void) | null = null;
      public onclose: ((ev: CloseEvent) => void) | null = null;
      public close() {}
    }
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    vi.spyOn(healthService, 'fetchBackendHealth').mockResolvedValue({ status: 'ok' });
    vi.spyOn(scorecardService, 'fetchMatches').mockResolvedValue([
      {
        id: 'demo',
        title: 'Coastal Comets vs Deccan Strikers',
        format: 'T20',
        totalOvers: 20,
        venue: null,
        status: 'LIVE',
        cycle: 1,
        currentInnings: 1,
        lastSeq: 12,
        isAlwaysLive: true,
        homeTeam: { id: 't1', name: 'Coastal Comets', shortName: 'CMT', primaryColor: null },
        awayTeam: { id: 't2', name: 'Deccan Strikers', shortName: 'DCS', primaryColor: null },
        updatedAt: new Date().toISOString(),
        scoreboard: {
          matchId: 'demo',
          cycle: 1,
          status: 'LIVE',
          inningsNumber: 1,
          battingTeam: { id: 't1', name: 'Coastal Comets', shortName: 'CMT', primaryColor: null },
          bowlingTeam: { id: 't2', name: 'Deccan Strikers', shortName: 'DCS', primaryColor: null },
          runs: 24,
          wickets: 1,
          overs: '2.0',
          legalBalls: 12,
          extras: 2,
          wides: 1,
          noBalls: 1,
          fours: 3,
          sixes: 1,
          runRate: 12,
          requiredRunRate: null,
          target: null,
          runsNeeded: null,
          ballsRemaining: null,
          isFreeHit: false,
          striker: { id: 'p1', name: 'Aarav Nair', role: 'BATTER' },
          nonStriker: { id: 'p2', name: 'Rohan Kulkarni', role: 'BATTER' },
          bowler: { id: 'b1', name: 'Deepak Chahar', role: 'BOWLER' },
          lastSeq: 12,
          lastResult: null,
        },
      },
    ]);

    try {
      renderWithProviders(['/']);

      expect(await screen.findByRole('heading', { level: 1, name: /live match/i })).toBeInTheDocument();
      expect(await screen.findByText('Coastal Comets')).toBeInTheDocument();
      expect(screen.getByText('24/1')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /view live match/i })).toBeInTheDocument();
    } finally {
      globalThis.WebSocket = originalWebSocket;
    }
  });

  it('displays backend unavailable state when offline and no match data is loaded', async () => {
    const originalWebSocket = globalThis.WebSocket;
    class MockWebSocket {
      public onmessage: ((ev: MessageEvent) => void) | null = null;
      public onerror: (() => void) | null = null;
      public onclose: ((ev: CloseEvent) => void) | null = null;
      public close() {}
    }
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    vi.spyOn(healthService, 'fetchBackendHealth').mockRejectedValue(new Error('Network Error'));
    vi.spyOn(scorecardService, 'fetchMatches').mockRejectedValue(new Error('Network Error'));

    try {
      renderWithProviders(['/']);

      await waitFor(
        () => {
          expect(screen.getByText(/backend unavailable/i)).toBeInTheDocument();
        },
        { timeout: 3500 },
      );
      expect(screen.getByRole('button', { name: /^retry$/i })).toBeInTheDocument();
    } finally {
      globalThis.WebSocket = originalWebSocket;
    }
  });

  it('renders live match centre shell for /match/demo without fake scores', async () => {
    vi.spyOn(healthService, 'fetchBackendHealth').mockResolvedValue({ status: 'ok' });

    const originalWebSocket = globalThis.WebSocket;
    class MockWebSocket {
      public onmessage: ((ev: MessageEvent) => void) | null = null;
      public onerror: (() => void) | null = null;
      public onclose: ((ev: CloseEvent) => void) | null = null;
      public close() {}
    }
    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    try {
      renderWithProviders(['/match/demo']);
      expect(
        await screen.findByRole('heading', { name: /live match centre/i }, { timeout: 5000 }),
      ).toBeInTheDocument();
      expect(screen.getByText(/connecting to live match stream/i)).toBeInTheDocument();
    } finally {
      globalThis.WebSocket = originalWebSocket;
    }
  });
});
