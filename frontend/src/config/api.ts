// Centralized API configuration for EMS
let apiUrl = import.meta.env.VITE_API_URL || 'https://ems-backend-mr7p.onrender.com';

// Ensure protocol is present if Render passes only hostname
if (apiUrl && !apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
  apiUrl = `https://${apiUrl}`;
}

export const API_BASE_URL = apiUrl;

/**
 * Returns HTTP headers automatically populated with JWT Bearer Token if present.
 */
export function getAuthHeaders(customHeaders: Record<string, string> = {}): Record<string, string> {
  const token = localStorage.getItem('ems_token');
  const headers: Record<string, string> = {
    ...customHeaders,
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

let interceptorInstalled = false;

/**
 * Globally intercepts fetch() calls targeting API_BASE_URL and automatically
 * attaches the JWT Bearer token from localStorage if not already supplied.
 */
export function installAuthFetchInterceptor() {
  if (interceptorInstalled || typeof window === 'undefined') return;
  interceptorInstalled = true;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.startsWith(API_BASE_URL)) {
      const token = localStorage.getItem('ems_token');
      if (token) {
        const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
        if (!headers.has('Authorization')) {
          headers.set('Authorization', `Bearer ${token}`);
        }
        return originalFetch(input, { ...init, headers });
      }
    }

    return originalFetch(input, init);
  };
}
