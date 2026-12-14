import axios from 'axios';
import { getPortalLoginPath } from './portalAuth';

const DEFAULT_PRODUCTION_API_URL = 'https://talent-x-backend.vercel.app';

export function resolveApiBaseUrl(
  rawValue: unknown = (import.meta as any).env?.VITE_API_URL,
  isProd: boolean = Boolean((import.meta as any).env?.PROD)
): string {
  const configured = String(rawValue || '').trim().replace(/\/+$/, '');
  if (configured) {
    return configured.endsWith('/api') ? configured : `${configured}/api`;
  }
  if (isProd) {
    console.warn(
      `VITE_API_URL is not configured for production build; defaulting API base URL to ${DEFAULT_PRODUCTION_API_URL}/api`
    );
    return `${DEFAULT_PRODUCTION_API_URL}/api`;
  }
  return '/api';
}

const baseURL = resolveApiBaseUrl();

const api = axios.create({ baseURL });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token && !config.headers.Authorization) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const requestUrl = String(error.config?.url || '');
    const skipAuthRedirect =
      requestUrl.includes('/auth/login') || requestUrl.includes('/auth/change-password');
    if (error.response?.status === 401 && !skipAuthRedirect) {
      let role: string | undefined;
      try {
        const stored = JSON.parse(localStorage.getItem('user') || 'null');
        role = typeof stored?.role === 'string' ? stored.role : undefined;
      } catch {}
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.location.href = getPortalLoginPath(role);
    } else if (
      error.response?.status === 403 &&
      error.response?.data?.code === 'MUST_CHANGE_PASSWORD' &&
      !window.location.pathname.startsWith('/change-password')
    ) {
      try {
        const stored = JSON.parse(localStorage.getItem('user') || 'null');
        if (stored && typeof stored === 'object') {
          stored.mustChangePassword = true;
          localStorage.setItem('user', JSON.stringify(stored));
        }
      } catch {}
      window.location.href = '/change-password';
    }
    return Promise.reject(error);
  }
);

export default api;
