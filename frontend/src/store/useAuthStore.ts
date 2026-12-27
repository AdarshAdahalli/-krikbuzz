import { create } from 'zustand';
import type { AuthResponse, User } from '@krikbuzz/shared';

interface AuthState {
  // JWT token is intentionally stored ONLY in memory (never localStorage/sessionStorage).
  token: string | null;
  user: User | null;
  authNotice: string | null;
  setSession: (auth: AuthResponse) => void;
  clearSession: (notice?: string | null) => void;
  clearNotice: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  token: null,
  user: null,
  authNotice: null,
  setSession: (auth) =>
    set({
      token: auth.token,
      user: auth.user,
      authNotice: null,
    }),
  clearSession: (notice = null) =>
    set({
      token: null,
      user: null,
      authNotice: notice,
    }),
  clearNotice: () => set({ authNotice: null }),
}));
