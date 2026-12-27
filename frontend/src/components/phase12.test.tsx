import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { InningsSummaryCard } from './scoreboard/InningsSummaryCard';
import { NotificationToggle } from './common/NotificationToggle';
import { AskMatchPanel } from './ai/AskMatchPanel';
import {
  clearPublicScorecardCache,
  loadPublicScorecardCache,
  savePublicScorecardCache,
} from '../utils/offlineScorecardCache';
import { useAuthStore } from '../store/useAuthStore';
import type { LiveScoreboard } from '../types/match';

const sampleScoreboard: LiveScoreboard = {
  matchId: 'demo',
  cycle: 1,
  status: 'LIVE',
  inningsNumber: 1,
  battingTeam: { id: 't1', name: 'Coastal Comets', shortName: 'CMT', primaryColor: '#20D995' },
  bowlingTeam: { id: 't2', name: 'Deccan Strikers', shortName: 'DCS', primaryColor: '#38BDF8' },
  runs: 72,
  wickets: 2,
  overs: '8.3',
  legalBalls: 51,
  extras: 4,
  wides: 2,
  noBalls: 2,
  fours: 6,
  sixes: 3,
  runRate: 8.47,
  requiredRunRate: null,
  target: null,
  runsNeeded: null,
  ballsRemaining: null,
  isFreeHit: false,
  striker: null,
  nonStriker: null,
  bowler: null,
  lastSeq: 55,
  lastResult: null,
};

describe('Phase 11–12 Frontend Components', () => {
  beforeEach(async () => {
    await clearPublicScorecardCache();
    useAuthStore.getState().clearSession();
  });

  it('saves and loads public scorecard cache without sensitive auth data', async () => {
    await savePublicScorecardCache('demo', sampleScoreboard, [], 55);
    const loaded = await loadPublicScorecardCache('demo');
    expect(loaded).not.toBeNull();
    expect(loaded?.scoreboard.runs).toBe(72);
    expect(loaded?.lastSeq).toBe(55);
    expect(JSON.stringify(loaded)).not.toContain('token');
    expect(JSON.stringify(loaded)).not.toContain('password');
  });

  it('renders InningsSummaryCard with 3 highlights and honest AI/Fallback badge', () => {
    render(
      <InningsSummaryCard
        summaries={[
          {
            id: 's1',
            matchId: 'demo',
            cycle: 1,
            inningsNumber: 1,
            battingTeamName: 'Coastal Comets',
            bowlingTeamName: 'Deccan Strikers',
            finalScore: '158/6',
            overs: '20.0',
            summary: 'Coastal Comets posted 158/6 in 20.0 overs.',
            highlights: ['Highlight 1', 'Highlight 2', 'Highlight 3'],
            provider: 'ollama',
            model: 'qwen2.5:1.5b',
            isFallback: false,
            createdAt: new Date().toISOString(),
          },
          {
            id: 's2',
            matchId: 'demo',
            cycle: 1,
            inningsNumber: 2,
            battingTeamName: 'Deccan Strikers',
            bowlingTeamName: 'Coastal Comets',
            finalScore: '149/8',
            overs: '20.0',
            summary: 'Deccan Strikers finished 9 runs short at 149/8.',
            highlights: ['H1', 'H2', 'H3'],
            provider: 'fallback',
            model: 'deterministic-v1',
            isFallback: true,
            createdAt: new Date().toISOString(),
          },
        ]}
      />,
    );

    expect(screen.getByText('AI Recap')).toBeInTheDocument();
    expect(screen.getByText('Stats Recap')).toBeInTheDocument();
    expect(screen.getByText('Highlight 1')).toBeInTheDocument();
    expect(screen.getByText('Highlight 2')).toBeInTheDocument();
    expect(screen.getByText('Highlight 3')).toBeInTheDocument();
  });

  it('renders NotificationToggle safely as unsupported when PushManager is missing', async () => {
    render(<NotificationToggle matchId="demo" />);
    const btn = await screen.findByRole('button');
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent(/No Push/i);
  });

  it('supports mocked SpeechRecognition voice transcript filling in AskMatchPanel', () => {
    useAuthStore.getState().setSession({
      token: 'jwt-test',
      user: {
        id: 'u1',
        name: 'Voice Fan',
        email: 'voice@example.com',
        role: 'FAN',
        createdAt: new Date().toISOString(),
      },
    });

    const startMock = vi.fn();
    let capturedOnResult:
      | ((e: { results: Array<Array<{ transcript: string }> & { isFinal: boolean }> }) => void)
      | null = null;

    class MockSpeechRecognition {
      lang = 'en-IN';
      continuous = false;
      interimResults = true;
      maxAlternatives = 1;
      private _onresult: typeof capturedOnResult = null;
      get onresult() {
        return this._onresult;
      }
      set onresult(cb: typeof capturedOnResult) {
        this._onresult = cb;
        capturedOnResult = cb;
      }
      onerror = null;
      onend = null;
      start = startMock;
      stop = vi.fn();
      abort = vi.fn();
    }

    (window as unknown as { SpeechRecognition?: typeof MockSpeechRecognition }).SpeechRecognition =
      MockSpeechRecognition;

    render(
      <MemoryRouter>
        <AskMatchPanel matchId="demo" />
      </MemoryRouter>,
    );

    const micBtn = screen.getByRole('button', { name: /ask by voice/i });
    fireEvent.click(micBtn);
    expect(startMock).toHaveBeenCalledTimes(1);

    const resultRow = Object.assign([{ transcript: 'Who is the top scorer?' }], { isFinal: true });
    expect(capturedOnResult).not.toBeNull();
    act(() => {
      capturedOnResult!({ results: [resultRow] });
    });

    const input = screen.getByLabelText(/ask a question about this match/i) as HTMLInputElement;
    expect(input.value).toBe('Who is the top scorer?');

    delete (window as unknown as { SpeechRecognition?: typeof MockSpeechRecognition })
      .SpeechRecognition;
  });
});
