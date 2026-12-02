import { ApiServiceConfig, FetchOptions } from '../types';
import { InterceptorManager } from '../interceptors';
import {
  createHttpError,
  NetworkError,
  parseRetryAfterSeconds,
  REQUEST_ID_HEADER,
  TimeoutError,
} from '../errors';
import { UPLOAD_PATHS } from '../constants/api-paths';
import { ImageUploadResponseSchema, type ImageUploadResponse } from '../schemas/upload-schemas';

/**
 * ApiService - Pure HTTP transport layer with interceptors and error handling
 */
const METHODS_WITH_BODY: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH']);

export class ApiService {
  private config: Required<Omit<ApiServiceConfig, 'onUnauthorized'>>;
  private onUnauthorized: (() => void) | undefined;
  private cache: Map<string, unknown> = new Map();
  private baseURL: string;
  private defaultTimeout: number = 10000;
  public interceptors: InterceptorManager;
  private csrfToken: string | null = null;
  private csrfTokenPromise: Promise<string> | null = null;
  // Single-flight refresh: parallel 401s all await the same in-flight
  // refresh and then retry. lib.auth registers the handler at startup
  // via setRefreshHandler() — this class can't import authService
  // directly without creating a circular dependency.
  private refreshHandler: (() => Promise<unknown>) | null = null;
  private refreshPromise: Promise<void> | null = null;

  constructor(config: ApiServiceConfig = {}) {
    // Set up the base URL from environment variables or fallback
    this.baseURL = config.apiUrl || this.getBaseUrl();

    this.config = {
      apiUrl: this.baseURL,
      debug: config.debug ?? false,
      timeout: config.timeout ?? this.defaultTimeout,
      headers: config.headers ?? {},
      getAuthToken: config.getAuthToken ?? (() => null),
    };
    this.onUnauthorized = config.onUnauthorized;

    this.interceptors = new InterceptorManager();
    this.setupDefaultInterceptors();
  }

  private setupDefaultInterceptors(): void {
    // Add default request interceptor for CSRF token (must be first)
    this.interceptors.addRequestInterceptor(async (config) => {
      // Only add CSRF token for state-changing requests
      const needsCsrfToken = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(config.method);

      if (needsCsrfToken && !config.headers['x-csrf-token']) {
        try {
          const csrfToken = await this.getCsrfToken();
          if (csrfToken) {
            config.headers['x-csrf-token'] = csrfToken;
          }
        } catch (error) {
          if (this.config.debug) {
            console.warn('Failed to get CSRF token:', error);
          }
          // Continue without CSRF token - let the server reject if needed
        }
      }
      return config;
    });

    // Add default request interceptor for authentication
    this.interceptors.addRequestInterceptor(async (config) => {
      const token = this.getAuthToken();
      if (token && !config.headers['Authorization']) {
        config.headers['Authorization'] = `Bearer ${token}`;
      }
      return config;
    });

    // Add default response interceptor for error handling
    this.interceptors.addResponseInterceptor(async (response) => {
      if (!response.ok) {
        let errorMessage = `HTTP ${response.status}: ${response.statusText}`;
        let errorDetails;

        try {
          const errorBody = await response.json();
          // `error` is a string from the gateway, or `{ code, message }` from the
          // shared ops contract (`/ops/v1`).
          errorMessage =
            errorBody.message ||
            (typeof errorBody.error === 'string' ? errorBody.error : errorBody.error?.message) ||
            errorMessage;
          // ADS-1203: some 400s convey structured error metadata under `data`
          // (e.g. the quick-application endpoint's `{ error, data: { missingFields } }`).
          // Surface it too so consumers can read it off ValidationError.errors
          // (e.g. `error.errors.missingFields`).
          errorDetails = errorBody.details || errorBody.errors || errorBody.data;
        } catch {
          // If we can't parse error as JSON, use the default message
        }

        // Clear CSRF token on 403 errors (invalid CSRF token)
        if (response.status === 403 && errorMessage.toLowerCase().includes('csrf')) {
          if (this.config.debug) {
            console.warn('🔒 CSRF token validation failed - clearing cached token');
          }
          this.clearCsrfToken();
        }

        throw createHttpError(
          response.status,
          errorMessage,
          undefined,
          errorDetails,
          parseRetryAfterSeconds(response.headers.get('Retry-After')),
          response.headers.get(REQUEST_ID_HEADER) ?? undefined
        );
      }
      return response;
    });

    // Add default error interceptor for network errors
    this.interceptors.addErrorInterceptor(async (error) => {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new TimeoutError(this.config.timeout);
      }

      if (error instanceof TypeError && error.message.includes('fetch')) {
        throw new NetworkError('Network request failed', error);
      }

      return error;
    });
  }

  private getBaseUrl(): string {
    // For browser environments, use relative URLs so all requests go through
    // the same origin (Vite proxy in dev, nginx in prod). This is critical
    // for CSRF cookies to be scoped to the same origin as the app.
    if (typeof window !== 'undefined') {
      return '';
    }

    // For Node.js environments (SSR / tests): require an explicit env var.
    // A hardcoded production domain would silently target the wrong host in
    // staging/preview environments or any non-browser context.
    if (typeof process !== 'undefined' && process.env.NODE_ENV) {
      const apiBaseUrl = process.env.API_BASE_URL;
      if (process.env.NODE_ENV === 'production' && !apiBaseUrl) {
        throw new Error(
          'API_BASE_URL environment variable is required in Node.js production environments. ' +
            'Set it to the backend base URL (e.g. https://api.example.com).'
        );
      }
      return apiBaseUrl ?? '';
    }

    return '';
  }

  /**
   * Update service configuration
   */
  updateConfig(config: Partial<ApiServiceConfig>): void {
    const { onUnauthorized, ...rest } = config;
    this.config = { ...this.config, ...rest };

    if ('onUnauthorized' in config) {
      this.onUnauthorized = onUnauthorized;
    }

    // ✅ FIX: Also update baseURL when apiUrl changes
    if (config.apiUrl) {
      this.baseURL = config.apiUrl;
      this.config.apiUrl = config.apiUrl;
    }
  }

  /**
   * Get current configuration
   */
  getConfig(): ApiServiceConfig {
    return { ...this.config, onUnauthorized: this.onUnauthorized };
  }

  /**
   * Clear cache
   */
  clearCache(): void {
    this.cache.clear();
  }

  // Auth token management (delegated to external auth service)
  private getAuthToken(): string | null {
    // Use the provided auth token function if available
    if (this.config.getAuthToken) {
      return this.config.getAuthToken();
    }

    // Tokens are now stored in HttpOnly cookies — do not read from localStorage.
    return null;
  }

  /**
   * Get the CSRF token — fetches from the server on first call and caches
   * the result. Safe to call concurrently (promise is deduplicated).
   *
   * Public so other services (e.g. lib.chat's ChatService) that don't
   * route through this class can still reuse the same cached token rather
   * than fetching their own.
   */
  async getCsrfToken(): Promise<string> {
    // Prefer the live `csrfToken` cookie. It is non-HttpOnly by design (the
    // double-submit pattern needs JS to read it), and it is the exact value
    // the gateway compares the `x-csrf-token` header against. Reading it
    // directly on every call guarantees the header can never diverge from
    // the cookie — even when another ApiService instance, browser tab, or
    // the periodic analytics flush rotated the shared host cookie between
    // this instance's token fetch and its state-changing request. That
    // divergence was the root cause of the intermittent
    // "missing/invalid CSRF token" 403s on login (ADS-919). We only fall
    // back to fetching when no cookie exists yet.
    const cookieToken = this.readCsrfCookieValue();
    if (cookieToken) {
      this.csrfToken = cookieToken;
      return cookieToken;
    }

    // Return cached token if available
    if (this.csrfToken) {
      return this.csrfToken;
    }

    // If a fetch is already in progress, wait for it
    if (this.csrfTokenPromise) {
      return this.csrfTokenPromise;
    }

    // Create new fetch promise
    this.csrfTokenPromise = this.fetchCsrfToken();

    try {
      const token = await this.csrfTokenPromise;
      this.csrfToken = token;
      return token;
    } finally {
      this.csrfTokenPromise = null;
    }
  }

  /**
   * Read the current `csrfToken` cookie value directly from the browser
   * cookie jar. Returns null outside a browser (SSR / Node tests) or when
   * the cookie is absent. The cookie name matches the gateway's
   * CSRF_COOKIE_NAME (services/gateway/src/middleware/csrf.ts).
   */
  private readCsrfCookieValue(): string | null {
    if (typeof document === 'undefined' || typeof document.cookie !== 'string') {
      return null;
    }
    const match = document.cookie.match(/(?:^|;\s*)csrfToken=([^;]*)/);
    if (!match) {
      return null;
    }
    const value = decodeURIComponent(match[1]);
    return value.length > 0 ? value : null;
  }

  /**
   * Fetch CSRF token from server
   * This method makes a direct fetch call without interceptors to avoid circular dependencies
   */
  private async fetchCsrfToken(): Promise<string> {
    const url = `${this.baseURL}/api/v1/csrf-token`;

    try {
      const response = await fetch(url, {
        method: 'GET',
        credentials: 'include', // Required for cookie-based CSRF
        headers: {
          'Content-Type': 'application/json',
        },
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch CSRF token: ${response.status} ${response.statusText}`);
      }

      const data = (await response.json()) as { csrfToken: string };

      if (!data.csrfToken) {
        throw new Error('CSRF token not found in response');
      }

      return data.csrfToken;
    } catch (error) {
      if (this.config.debug) {
        console.error('🔒 Failed to fetch CSRF token:', error);
      }
      throw error;
    }
  }

  /**
   * Clear cached CSRF token (useful after 403 errors or logout)
   */
  public clearCsrfToken(): void {
    this.csrfToken = null;
    this.csrfTokenPromise = null;
  }

  /**
   * Register a token-refresh callback used when a request gets a 401.
   * Must not call back into this service for endpoints that themselves
   * require auth (caller's refresh implementation should hit
   * /auth/refresh-token, which we treat as non-retryable below).
   *
   * Lives behind a setter rather than a constructor option to break the
   * import cycle with lib.auth's authService — authService imports this
   * module, so this module can't import authService.
   */
  public setRefreshHandler(handler: (() => Promise<unknown>) | null): void {
    this.refreshHandler = handler;
  }

  // Endpoints whose own 401 must NOT trigger a refresh+retry — otherwise
  // a failed refresh recurses, and the login flow itself would retry on
  // bad credentials.
  private shouldAttemptRefresh(url: string, isRetry: boolean, skipAuthHandling?: boolean): boolean {
    if (isRetry || skipAuthHandling || !this.refreshHandler) {
      return false;
    }
    return (
      !url.includes('/auth/refresh-token') &&
      !url.includes('/auth/login') &&
      !url.includes('/auth/logout')
    );
  }

  // Core request method.
  //
  // ADS-261: this used to return `response as unknown as T` for any non-JSON
  // response, which lied about the runtime shape and pushed callers into
  // double-casting. Now `makeRequest` always parses JSON (or returns
  // `undefined` for empty-body responses like 204 No Content). Callers
  // wanting the raw `Response` use `fetchRaw()` instead.
  //
  // CONTRACT — empty-body responses (204 / Content-Length: 0 / no Content-Type):
  //   `makeRequest` returns `undefined` at runtime. Callers that target these
  //   endpoints MUST type-parameterise with `void` (e.g. `apiService.post<void>(…)`)
  //   so the TypeScript type system reflects what is actually returned.
  //   Using any other `T` for a void-returning endpoint is a type lie that will
  //   surface as a runtime `undefined` where an object is expected.
  //
  //   TODO (follow-up): add typed overloads so `post('/endpoint')` with no type
  //   argument infers `void` for known 204-returning routes. Until then, callers
  //   must opt in via the explicit `<void>` type argument.
  private async makeRequest<T>(url: string, options: FetchOptions = {}): Promise<T> {
    const response = await this.executeFetch(url, options);

    // 204 No Content / explicit empty body — `T` is expected to be `void`.
    if (response.status === 204) {
      return undefined as T;
    }

    const contentType = response.headers.get('content-type');
    if (!contentType || !contentType.includes('application/json')) {
      // Empty body with no Content-Type (some 200/202 responses) is
      // treated like 204 — there's nothing to parse.
      const contentLength = response.headers.get('content-length');
      if (
        contentLength === '0' ||
        (!contentType && response.status >= 200 && response.status < 300)
      ) {
        return undefined as T;
      }
      throw new Error(
        `makeRequest expected JSON but received '${contentType ?? 'no Content-Type'}'. ` +
          `Use fetchRaw() if you need the raw Response object.`
      );
    }

    return (await response.json()) as T;
  }

  // Issue the HTTP request and return the raw `Response`. Internally shared
  // by `makeRequest` (which then parses JSON) and `fetchRaw` (which doesn't).
  private async executeFetch(
    url: string,
    options: FetchOptions = {},
    isRetry = false
  ): Promise<Response> {
    const { method = 'GET', headers = {}, body, timeout = this.config.timeout } = options;

    // Build full URL
    const fullUrl = url.startsWith('http') ? url : `${this.baseURL}${url}`;

    // Prepare headers
    let requestHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...this.config.headers,
      ...headers,
    };

    // Apply request interceptors
    const requestConfig = await this.interceptors.applyRequestInterceptors({
      url: fullUrl,
      method,
      headers: requestHeaders,
      body,
    });

    // Update headers from interceptors
    requestHeaders = requestConfig.headers;

    // Prepare body
    let requestBody: string | FormData | undefined;
    if (body) {
      if (body instanceof FormData) {
        // Remove Content-Type header for FormData, let browser set it
        delete requestHeaders['Content-Type'];
        requestBody = body;
      } else {
        requestBody = JSON.stringify(body);
      }
    } else if (METHODS_WITH_BODY.has(method)) {
      // The gateway (Fastify) rejects `Content-Type: application/json` with an
      // empty body, and routes that declare an object body reject a missing
      // one — so a payload-less POST/PUT/PATCH sends an empty object.
      requestBody = '{}';
    } else {
      delete requestHeaders['Content-Type'];
    }

    // Create abort controller for timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    try {
      let response = await fetch(fullUrl, {
        method,
        headers: requestHeaders,
        body: requestBody,
        signal: controller.signal,
        credentials: 'include', // Include cookies for CSRF protection and session management
      });

      clearTimeout(timeoutId);

      // 401 single-flight refresh + retry. Parallel 401s share one
      // refresh promise; once it resolves each original request is
      // re-issued with isRetry=true so a still-401 reply falls through
      // to the normal onUnauthorized path. The retry happens before
      // response interceptors run so they don't see (and act on) the
      // first 401's body/headers.
      if (
        response.status === 401 &&
        this.shouldAttemptRefresh(url, isRetry, options.skipAuthHandling)
      ) {
        const refreshed = await this.attemptRefresh();
        if (refreshed) {
          return this.executeFetch(url, options, true);
        }
      }

      // A 401 that survived the refresh path clears auth state (the caller's
      // onUnauthorized handler = logout), unless this request opted out. A
      // self-challenging request (e.g. the step-up re-auth on GDPR erasure,
      // ADS-1205) treats a 401 as an expected inline error, not a session
      // expiry, so it must not eject the user.
      if (response.status === 401 && !options.skipAuthHandling) {
        this.onUnauthorized?.();
      }

      // Apply response interceptors
      response = await this.interceptors.applyResponseInterceptors(response);

      return response;
    } catch (error) {
      clearTimeout(timeoutId);

      // Apply error interceptors
      const processedError = await this.interceptors.applyErrorInterceptors(error as Error);

      if (this.config.debug) {
        console.error('API request failed:', processedError);
      }
      throw processedError;
    }
  }

  // Returns true if the refresh succeeded and the caller should retry.
  // Failures are swallowed (logged in debug) so the original 401 still
  // surfaces normally — invoking onUnauthorized via the response
  // interceptor path.
  private async attemptRefresh(): Promise<boolean> {
    if (!this.refreshHandler) {
      return false;
    }
    try {
      if (!this.refreshPromise) {
        this.refreshPromise = this.refreshHandler().then(
          () => undefined,
          (err) => {
            // Reset before rethrowing so a later request can try again
            // (e.g. the user logs in fresh after a stale-refresh fail).
            this.refreshPromise = null;
            throw err;
          }
        );
      }
      await this.refreshPromise;
      this.refreshPromise = null;
      return true;
    } catch (err) {
      if (this.config.debug) {
        console.warn('Token refresh failed:', err);
      }
      return false;
    }
  }

  // Public fetch method without authentication
  async fetch<T>(url: string, options: FetchOptions = {}): Promise<T> {
    return this.makeRequest<T>(url, options);
  }

  // Public fetch method with authentication
  async fetchWithAuth<T>(url: string, options: FetchOptions = {}): Promise<T> {
    const token = this.getAuthToken();

    const headers = {
      ...options.headers,
      ...(token && { Authorization: `Bearer ${token}` }),
    };

    return this.makeRequest<T>(url, { ...options, headers });
  }

  // ADS-261: escape hatch for callers that genuinely need the raw `Response`
  // (binary downloads, custom Content-Types, etc.). Going through this entry
  // point keeps them honest — the call site uses `Response`, not a typed
  // payload that doesn't exist.
  async fetchRaw(url: string, options: FetchOptions = {}): Promise<Response> {
    return this.executeFetch(url, options);
  }

  async fetchRawWithAuth(url: string, options: FetchOptions = {}): Promise<Response> {
    const token = this.getAuthToken();
    const headers = {
      ...options.headers,
      ...(token && { Authorization: `Bearer ${token}` }),
    };
    return this.executeFetch(url, { ...options, headers });
  }

  // Generic HTTP methods with authentication
  async get<T>(
    url: string,
    params?: Record<string, unknown> | unknown,
    options?: Pick<FetchOptions, 'headers'>
  ): Promise<T> {
    let fullUrl = url;
    if (params && typeof params === 'object') {
      const searchParams = new URLSearchParams();

      const flattenParams = (obj: Record<string, unknown>, prefix = '') => {
        Object.keys(obj).forEach((key) => {
          const value = obj[key];
          const paramKey = prefix ? `${prefix}.${key}` : key;

          if (value !== undefined && value !== null && value !== '') {
            if (typeof value === 'object' && !Array.isArray(value)) {
              flattenParams(value as Record<string, unknown>, paramKey);
            } else {
              searchParams.append(paramKey, String(value));
            }
          }
        });
      };

      flattenParams(params as Record<string, unknown>);
      fullUrl = `${url}?${searchParams.toString()}`;
    }

    const response = await this.fetchWithAuth<T>(fullUrl, { method: 'GET', ...options });

    return response;
  }

  async post<T>(
    url: string,
    data?: unknown,
    options?: Pick<FetchOptions, 'skipAuthHandling'>
  ): Promise<T> {
    return this.fetchWithAuth<T>(url, {
      method: 'POST',
      body: data,
      ...options,
    });
  }

  async put<T>(url: string, data?: unknown): Promise<T> {
    return this.fetchWithAuth<T>(url, {
      method: 'PUT',
      body: data,
    });
  }

  async patch<T>(url: string, data?: unknown): Promise<T> {
    return this.fetchWithAuth<T>(url, {
      method: 'PATCH',
      body: data,
    });
  }

  async delete<T>(url: string, data?: unknown): Promise<T> {
    return this.fetchWithAuth<T>(url, { method: 'DELETE', body: data });
  }

  // File upload method
  async uploadFile<T>(
    url: string,
    file: File,
    additionalData?: Record<string, unknown>
  ): Promise<T> {
    const formData = new FormData();
    formData.append('file', file);

    if (additionalData) {
      Object.keys(additionalData).forEach((key) => {
        const value = additionalData[key];
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
          formData.append(key, String(value));
        }
      });
    }

    return this.fetchWithAuth<T>(url, {
      method: 'POST',
      body: formData,
    });
  }

  /**
   * ADS-574: typed client for the staged image upload endpoint
   * (`POST /api/v1/uploads/images`).
   *
   * The backend route expects `multipart/form-data` with field name `image`
   * (singular) — different from {@link uploadFile}'s generic `file` field —
   * and returns the public URL + thumbnail URL pair that the rescue UI
   * embeds in the `images: string[]` payload of a subsequent create/update
   * pet request. We validate the response shape with the Zod schema to
   * catch backend drift early.
   */
  async uploadImage(file: File): Promise<ImageUploadResponse> {
    const formData = new FormData();
    formData.append('image', file);

    const raw = await this.fetchWithAuth<unknown>(UPLOAD_PATHS.IMAGES, {
      method: 'POST',
      body: formData,
    });

    return ImageUploadResponseSchema.parse(raw);
  }

  /**
   * Health check method
   */
  async healthCheck(): Promise<boolean> {
    try {
      await this.fetch('/health/simple');
      return true;
    } catch (error) {
      if (this.config.debug) {
        console.error(`${ApiService.name} health check failed:`, error);
      }
      return false;
    }
  }
}

const getApiUrl = (): string | undefined => {
  if (typeof process !== 'undefined' && process.env) {
    return process.env.VITE_API_BASE_URL ?? process.env.VITE_API_URL ?? undefined;
  }
  return undefined;
};

const isDevelopment = (): boolean => {
  return typeof process !== 'undefined' && process.env?.NODE_ENV === 'development';
};

const apiUrl = getApiUrl();
const debug = isDevelopment();

// Export singleton instance with environment-aware configuration
export const apiService = new ApiService({
  apiUrl,
  debug,
});
export const api = apiService;
