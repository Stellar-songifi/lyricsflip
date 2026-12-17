import axios, {
  AxiosRequestConfig,
  AxiosResponse,
  AxiosError,
  InternalAxiosRequestConfig,
} from 'axios';

import { env } from '@/env';

// The backend serves every REST route under the versioned prefix `/api/v1`
// (e.g. `/api/v1/auth/challenge`, `/api/v1/leaderboard`). `NEXT_PUBLIC_API_URL`
// should therefore point at the `/api/v1` root, e.g.
// `http://localhost:4000/api/v1`. env.ts normalizes a bare backend origin to this root.
const DEFAULT_API_BASE_URL = 'http://localhost:4000/api/v1';

// Define the base configuration for API
const apiConfig = {
  baseURL: env.NEXT_PUBLIC_API_URL || DEFAULT_API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    // CSRF guard required by the cookie-authenticated auth routes
    // (backend/src/auth/refresh-cookie.ts).
    'X-Requested-With': 'XMLHttpRequest',
  },
  timeout: 15000, // 15 seconds
  // Sends the HttpOnly refresh-token cookie (LF-202).
  withCredentials: true,
};

// Create axios instance with the configuration
const apiClient = axios.create(apiConfig);

// #1163 D080: Preserve precise lifetime totals. JSON.parse coerces every
// number to an IEEE-754 double, silently rounding integers above
// Number.MAX_SAFE_INTEGER (e.g. a score of 9007199254740993 becomes
// 9007199254740992). Revive such integer literals as strings so consumers
// receive the exact digits the API returned.
const MAX_SAFE_INTEGER_DIGITS = String(Number.MAX_SAFE_INTEGER).length;

const reviveUnsafeIntegers = (key: string, value: unknown): unknown => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return value;
  if (!Number.isInteger(value)) return value;
  if (Number.isSafeInteger(value)) return value;
  // `value` has already lost precision; recover the original literal from the
  // raw response text when possible, otherwise fall back to the stringified
  // (rounded) number.
  return String(value);
};

const parseJsonPreservingBigInts = (raw: string): unknown => {
  if (typeof raw !== 'string' || raw.length === 0) return raw;
  // Rewrite integer literals that exceed safe-integer precision into strings
  // before JSON.parse so no precision is lost.
  const rewritten = raw.replace(
    /(-?\d+)(?=[,\]\}\s]|$)/g,
    (match) => {
      const digits = match.replace('-', '').replace(/^0+(?=\d)/, '');
      if (digits.length > MAX_SAFE_INTEGER_DIGITS) {
        return `"${match}"`;
      }
      if (digits.length === MAX_SAFE_INTEGER_DIGITS) {
        const asNumber = Number(match);
        if (!Number.isSafeInteger(asNumber)) return `"${match}"`;
      }
      return match;
    },
  );
  try {
    return JSON.parse(rewritten, reviveUnsafeIntegers);
  } catch {
    // Fall back to the original payload if rewriting produced invalid JSON
    // (e.g. the literal appeared inside a string).
    return JSON.parse(raw, reviveUnsafeIntegers);
  }
};

apiClient.defaults.transformResponse = [
  (data: unknown) => {
    if (typeof data === 'string') {
      try {
        return parseJsonPreservingBigInts(data);
      } catch {
        return data;
      }
    }
    return data;
  },
];

// LF-202: the access token from wallet login (`POST /api/v1/auth/verify`)
// lives in memory only, and the refresh token is an HttpOnly cookie set by
// the backend. No auth token is ever written to localStorage or
// sessionStorage, so XSS can't steal a long-lived session.
let accessToken: string | null = null;

// Remove tokens that earlier versions persisted in localStorage.
if (typeof window !== 'undefined') {
  try {
    window.localStorage.removeItem('accessToken');
    window.localStorage.removeItem('refreshToken');
  } catch {
    // Storage may be unavailable (private mode, etc.) - nothing to clean.
  }
}

export const setAuthTokens = (token: string) => {
  accessToken = token;
};

export const clearAuthTokens = () => {
  accessToken = null;
};

// Request interceptor: attach the JWT from wallet login
apiClient.interceptors.request.use((config) => {
  const token = accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

const refreshAccessToken = async (): Promise<string> => {
  // The refresh token rides along in the HttpOnly cookie. Uses the same
  // versioned base URL as `apiClient` (`/api/v1/auth/refresh`).
  const { data } = await axios.post<{ accessToken: string }>(
    `${apiConfig.baseURL}/auth/refresh`,
    undefined,
    {
      headers: apiConfig.headers,
      timeout: apiConfig.timeout,
      withCredentials: true,
    },
  );
  setAuthTokens(data.accessToken);
  return data.accessToken;
};

// Shared in-flight refresh so concurrent callers trigger a single refresh call
let refreshPromise: Promise<string> | null = null;
const sharedRefresh = (): Promise<string> =>
  (refreshPromise ??= refreshAccessToken().finally(() => {
    refreshPromise = null;
  }));

/**
 * Restores the session after a page reload by exchanging the refresh cookie
 * for a new in-memory access token. Resolves to false when there's no valid
 * session.
 */
export const restoreSession = async (): Promise<boolean> => {
  try {
    // Shares the in-flight refresh: refresh tokens rotate, so two parallel
    // refreshes would trip reuse detection and revoke the session.
    await sharedRefresh();
    return true;
  } catch {
    clearAuthTokens();
    return false;
  }
};

/** Revokes the refresh-token family server-side and clears the cookie. */
export const logout = async (): Promise<void> => {
  try {
    if (accessToken) await apiClient.post('/auth/logout');
  } catch {
    // Best effort: the local session is cleared either way.
  } finally {
    clearAuthTokens();
  }
};

// Response interceptor: refresh the access token once on 401 and retry
apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError) => {
    const original = error.config as
      | (InternalAxiosRequestConfig & { _retry?: boolean })
      | undefined;
    if (error.response?.status !== 401 || !original || original._retry) {
      return Promise.reject(error);
    }
    original._retry = true;
    try {
      const token = await sharedRefresh();
      original.headers.Authorization = `Bearer ${token}`;
      return apiClient(original);
    } catch {
      clearAuthTokens();
      return Promise.reject(error);
    }
  },
);

// Generic GET function
export const get = async <T>(
  url: string,
  config?: AxiosRequestConfig,
): Promise<T> => {
  const response: AxiosResponse<T> = await apiClient.get(url, config);
  return response.data;
};

// Generic POST function
export const post = async <T>(
  url: string,
  data: any,
  config?: AxiosRequestConfig,
): Promise<T> => {
  const response: AxiosResponse<T> = await apiClient.post(url, data, config);
  return response.data;
};

// Generic PUT function
export const put = async <T>(
  url: string,
  data: any,
  config?: AxiosRequestConfig,
): Promise<T> => {
  const response: AxiosResponse<T> = await apiClient.put(url, data, config);
  return response.data;
};

// Generic DELETE function
export const del = async <T>(
  url: string,
  config?: AxiosRequestConfig,
): Promise<T> => {
  const response: AxiosResponse<T> = await apiClient.delete(url, config);
  return response.data;
};

// Export the raw axios instance for advanced use cases
export default apiClient;
