import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import * as authService from '../services/authService';
import * as healthService from '../services/healthService';
import { useAuthStore } from '../store/useAuthStore';

function renderAt(route: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Frontend authentication forms and logout', () => {
  beforeAll(async () => {
    // Pre-warm React.lazy auth route chunks in jsdom so tests stay deterministic.
    await Promise.all([
      import('./LoginPage'),
      import('./SignupPage'),
      import('./MatchCentrePage'),
    ]);
  }, 15_000);

  beforeEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().clearSession();
    localStorage.clear();
    sessionStorage.clear();
    vi.spyOn(healthService, 'fetchBackendHealth').mockResolvedValue({ status: 'ok' });
  });

  it('validates signup form, submits registration, stores JWT only in memory, and logs out', async () => {
    const signupSpy = vi.spyOn(authService, 'signup').mockResolvedValue({
      token: 'jwt-test-token',
      user: {
        id: 'u-1',
        name: 'Cricket Fan',
        email: 'fan@example.com',
        role: 'FAN',
      },
    });

    renderAt('/signup');

    fireEvent.change(await screen.findByLabelText(/full name/i, undefined, { timeout: 5000 }), {
      target: { value: 'Cricket Fan' },
    });
    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: 'fan@example.com' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'ExamplePassword123!' },
    });
    fireEvent.change(screen.getByLabelText(/^confirm password$/i), {
      target: { value: 'DifferentPassword123!' },
    });

    fireEvent.click(screen.getByRole('button', { name: /^register$/i }));
    expect(await screen.findByText(/passwords do not match/i)).toBeInTheDocument();
    expect(signupSpy).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/^confirm password$/i), {
      target: { value: 'ExamplePassword123!' },
    });

    const toggleBtn = screen.getByRole('button', { name: /^show password$/i });
    fireEvent.click(toggleBtn);
    expect(screen.getByLabelText(/^password$/i)).toHaveAttribute('type', 'text');

    fireEvent.click(screen.getByRole('button', { name: /^register$/i }));

    await waitFor(() => {
      expect(signupSpy).toHaveBeenCalledWith({
        name: 'Cricket Fan',
        email: 'fan@example.com',
        password: 'ExamplePassword123!',
      });
    });

    expect(useAuthStore.getState().token).toBe('jwt-test-token');
    expect(useAuthStore.getState().user?.role).toBe('FAN');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);

    // Wait for route transition to /match/demo to settle before interacting with header menu.
    await screen.findByRole('tablist', { name: /match centre sections/i }, { timeout: 5000 });
    const userMenuBtn = await screen.findByRole('button', { name: /cricket fan/i });
    fireEvent.click(userMenuBtn);
    const logoutButton = await screen.findByRole('menuitem', { name: /logout/i });
    fireEvent.click(logoutButton);

    expect(useAuthStore.getState().token).toBeNull();
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('logs in through /login form and displays backend errors cleanly', async () => {
    const loginSpy = vi
      .spyOn(authService, 'login')
      .mockRejectedValueOnce(new Error('Invalid email or password'))
      .mockResolvedValueOnce({
        token: 'jwt-login-token',
        user: {
          id: 'u-2',
          name: 'Returning Fan',
          email: 'fan@example.com',
          role: 'FAN',
        },
      });

    renderAt('/login');

    fireEvent.change(await screen.findByLabelText(/^email$/i, undefined, { timeout: 5000 }), {
      target: { value: 'fan@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'WrongPassword123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^login$/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid email or password/i);

    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'ExamplePassword123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^login$/i }));

    await waitFor(() => {
      expect(loginSpy).toHaveBeenCalledTimes(2);
      expect(useAuthStore.getState().token).toBe('jwt-login-token');
    });
    expect(useAuthStore.getState().user?.name).toBe('Returning Fan');
  });
});
