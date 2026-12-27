import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import { FanChatPanel } from './FanChatPanel';
import * as chatService from '../../services/chatService';
import { useAuthStore } from '../../store/useAuthStore';
import { useMatchStore } from '../../store/useMatchStore';

describe('FanChatPanel', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession();
    useMatchStore.getState().resetMatch('demo');
    vi.spyOn(chatService, 'fetchChatHistory').mockResolvedValue({
      matchId: 'demo',
      messages: [
        {
          id: 'm1',
          matchId: 'demo',
          userId: 'other-user',
          name: 'Stadium Fan',
          text: '<b>Safe plain text</b>',
          createdAt: '2026-12-26T14:00:00.000Z',
        },
      ],
      nextCursor: null,
      hasMore: false,
    });
  });

  it('allows unauthenticated users to read chat safely as plain text and shows Login to Chat', async () => {
    render(
      <MemoryRouter>
        <FanChatPanel matchId="demo" />
      </MemoryRouter>,
    );

    expect(await screen.findByText('<b>Safe plain text</b>')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /login to chat/i })).toBeInTheDocument();
  });

  it('sends messages, updates counter, deduplicates, and displays rate limit countdown', async () => {
    useAuthStore.getState().setSession({
      token: 'jwt-chat',
      user: { id: 'u1', name: 'Chat Fan', email: 'chat@example.com', role: 'FAN' },
    });

    const sendSpy = vi
      .spyOn(chatService, 'sendChatMessage')
      .mockResolvedValueOnce({
        id: 'm2',
        matchId: 'demo',
        userId: 'u1',
        name: 'Chat Fan',
        text: 'What a shot!',
        createdAt: '2026-12-26T14:01:00.000Z',
      })
      .mockRejectedValueOnce(
        Object.assign(new axios.AxiosError('Too Many Requests'), {
          response: {
            status: 429,
            data: {
              error: {
                code: 'RATE_LIMIT_EXCEEDED',
                message: 'Rate limit exceeded. Please wait 5 seconds.',
                details: { retryAfterSeconds: 5 },
              },
            },
            headers: { 'retry-after': '5' },
          },
        }),
      );

    render(
      <MemoryRouter>
        <FanChatPanel matchId="demo" />
      </MemoryRouter>,
    );

    const input = screen.getByLabelText(/^chat message$/i);
    fireEvent.change(input, { target: { value: 'What a shot!' } });
    expect(screen.getByText('12/500')).toBeInTheDocument();

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: false });
    expect(await screen.findByText('What a shot!')).toBeInTheDocument();

    // Duplicate message appended from WS is ignored
    useMatchStore.getState().appendChatMessage({
      id: 'm2',
      matchId: 'demo',
      userId: 'u1',
      name: 'Chat Fan',
      text: 'What a shot!',
      createdAt: '2026-12-26T14:01:00.000Z',
    });
    expect(screen.getAllByText('What a shot!')).toHaveLength(1);

    // Rate-limit rejection shows countdown
    fireEvent.change(input, { target: { value: 'Spam message' } });
    fireEvent.click(screen.getByRole('button', { name: /send chat message/i }));

    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledTimes(2);
    });
    expect(await screen.findByText(/rate limit active/i)).toBeInTheDocument();
  });
});
