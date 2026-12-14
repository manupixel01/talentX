import { create } from 'zustand';
import { User } from '../types';
import { queryClient } from '../lib/queryClient';

const VALID_ROLES = new Set(['owner', 'superadmin', 'admin', 'judge', 'student', 'tutor']);

function isTokenExpired(token: string | null): boolean {
  if (!token) return true;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64));
    if (typeof payload.exp === 'number' && payload.exp * 1000 <= Date.now()) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

interface AuthState {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  sessionVerified: boolean;
  login: (token: string, user: User) => void;
  logout: () => void;
  setSessionVerified: (verified: boolean) => void;
  updateUser: (user: Partial<User>) => void;
}

const rawToken = localStorage.getItem('token');
let savedUser: User | null = null;
let savedToken: string | null = isTokenExpired(rawToken) ? null : rawToken;
try {
  const parsed = JSON.parse(localStorage.getItem('user') || 'null');
  if (parsed && typeof parsed === 'object' && parsed.id && VALID_ROLES.has(parsed.role) && savedToken) {
    savedUser = parsed;
  } else {
    savedUser = null;
    savedToken = null;
    localStorage.removeItem('user');
    localStorage.removeItem('token');
  }
} catch {
  savedUser = null;
  savedToken = null;
  localStorage.removeItem('user');
  localStorage.removeItem('token');
}

export const useAuthStore = create<AuthState>((set) => ({
  token: savedToken,
  user: savedUser,
  isAuthenticated: Boolean(savedToken && savedUser),
  sessionVerified: !savedToken,
  login: (token, user) => {
    queryClient.clear();
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(user));
    set({ token, user, isAuthenticated: true, sessionVerified: true });
  },
  logout: () => {
    queryClient.clear();
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    set({ token: null, user: null, isAuthenticated: false, sessionVerified: true });
  },
  setSessionVerified: (sessionVerified) => set({ sessionVerified }),
  updateUser: (updatedUser) => set((state) => {
    if (!state.user) return state;
    const user = { ...state.user, ...updatedUser };
    localStorage.setItem('user', JSON.stringify(user));
    return { user };
  })
}));
