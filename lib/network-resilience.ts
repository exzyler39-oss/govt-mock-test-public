export const NETWORK_RECONNECTED_EVENT = "govt-mock-test:network-reconnected";

export type NetworkConnectionLike = EventTarget & {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
};

export type NetworkProfile = {
  isOnline: boolean;
  saveData: boolean;
  effectiveType: string | null;
  downlink: number | null;
  rtt: number | null;
  isSlowConnection: boolean;
  isVerySlowConnection: boolean;
};

export class NetworkTimeoutError extends Error {
  readonly isTimeout = true;

  constructor(message = "Request timed out. Please check your connection and try again.") {
    super(message);
    this.name = "TimeoutError";
  }
}

export class NetworkAbortError extends Error {
  constructor(message = "Request was cancelled.") {
    super(message);
    this.name = "AbortError";
  }
}

export type ResilientRetryConfig = {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /**
   * Non-GET methods are NOT retried unless `idempotent: true` is passed
   * explicitly (for requests carrying a server-enforced idempotency key).
   */
  idempotent?: boolean;
};

export type ResilientFetchOptions = RequestInit & {
  timeoutMs?: number;
  retry?: false | ResilientRetryConfig;
  fetchImpl?: typeof fetch;
};

const RETRYABLE_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const IDEMPOTENT_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function getNavigatorConnection(): NetworkConnectionLike | null {
  if (typeof navigator === "undefined") return null;
  const candidate = (
    navigator as Navigator & { connection?: NetworkConnectionLike }
  ).connection;
  return candidate ?? null;
}

export function getNetworkProfile(): NetworkProfile {
  const isOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;
  const connection = getNavigatorConnection();
  const saveData = Boolean(connection?.saveData);
  const effectiveType =
    typeof connection?.effectiveType === "string"
      ? connection.effectiveType
      : null;
  const downlink =
    typeof connection?.downlink === "number" && Number.isFinite(connection.downlink)
      ? connection.downlink
      : null;
  const rtt =
    typeof connection?.rtt === "number" && Number.isFinite(connection.rtt)
      ? connection.rtt
      : null;

  const isVerySlowConnection =
    !isOnline ||
    saveData ||
    effectiveType === "slow-2g" ||
    effectiveType === "2g" ||
    (downlink !== null && downlink < 0.4) ||
    (rtt !== null && rtt >= 800);

  const isSlowConnection =
    isVerySlowConnection ||
    effectiveType === "3g" ||
    (downlink !== null && downlink < 1.2) ||
    (rtt !== null && rtt >= 500);

  return {
    isOnline,
    saveData,
    effectiveType,
    downlink,
    rtt,
    isSlowConnection,
    isVerySlowConnection,
  };
}

export function isRetryableHttpStatus(status: number): boolean {
  return RETRYABLE_HTTP_STATUSES.has(status);
}

export function isTimeoutError(error: unknown): boolean {
  if (error instanceof NetworkTimeoutError) return true;
  if (error instanceof DOMException && error.name === "TimeoutError") return true;
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "TimeoutError"
  );
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof NetworkAbortError) return true;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

export function computeBackoffDelayMs(
  retryIndex: number,
  baseDelayMs = 450,
  maxDelayMs = 8000,
  randomFn: () => number = Math.random,
): number {
  const safeIndex = Math.max(0, Math.floor(retryIndex));
  const capped = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, safeIndex));
  const jitterFactor = 0.65 + Math.max(0, Math.min(1, randomFn())) * 0.35;
  return Math.round(capped * jitterFactor);
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(new NetworkAbortError());
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new NetworkAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function isMethodRetrySafe(method: string, retryConfig?: ResilientRetryConfig): boolean {
  if (retryConfig?.idempotent) return true;
  return IDEMPOTENT_METHODS.has(method.toUpperCase());
}

/**
 * Executes fetch with strict timeout control and jittered exponential backoff
 * exclusively for idempotent or explicitly opted-in transient failures.
 * Never retries caller-initiated cancellations or 4xx validation/auth errors.
 */
export async function resilientFetch(
  input: RequestInfo | URL,
  options: ResilientFetchOptions = {},
): Promise<Response> {
  const {
    timeoutMs = 12_000,
    retry,
    fetchImpl = fetch,
    signal: callerSignal,
    ...fetchInit
  } = options;

  const method = (fetchInit.method ?? "GET").toUpperCase();
  const retryConfig: ResilientRetryConfig | null =
    retry === false
      ? null
      : {
          maxRetries: retry?.maxRetries ?? 2,
          baseDelayMs: retry?.baseDelayMs ?? 450,
          maxDelayMs: retry?.maxDelayMs ?? 6000,
          idempotent: retry?.idempotent ?? false,
        };

  const allowedRetries =
    retryConfig && isMethodRetrySafe(method, retryConfig)
      ? Math.max(0, retryConfig.maxRetries ?? 0)
      : 0;

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= allowedRetries; attempt += 1) {
    if (callerSignal?.aborted) {
      throw new NetworkAbortError();
    }

    const attemptController = new AbortController();
    let timedOut = false;

    const onCallerAbort = () => {
      attemptController.abort();
    };
    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

    const timeoutId =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            attemptController.abort();
          }, timeoutMs)
        : null;

    try {
      const response = await fetchImpl(input, {
        ...fetchInit,
        signal: attemptController.signal,
      });

      if (timeoutId !== null) clearTimeout(timeoutId);
      callerSignal?.removeEventListener("abort", onCallerAbort);

      if (
        !response.ok &&
        attempt < allowedRetries &&
        isRetryableHttpStatus(response.status)
      ) {
        const delayMs = computeBackoffDelayMs(
          attempt,
          retryConfig?.baseDelayMs,
          retryConfig?.maxDelayMs,
        );
        await waitWithSignal(delayMs, callerSignal ?? undefined);
        continue;
      }

      return response;
    } catch (error) {
      if (timeoutId !== null) clearTimeout(timeoutId);
      callerSignal?.removeEventListener("abort", onCallerAbort);

      if (callerSignal?.aborted) {
        throw new NetworkAbortError();
      }

      const normalizedError = timedOut ? new NetworkTimeoutError() : error;
      lastError = normalizedError;

      const isTransientNetworkError =
        timedOut ||
        normalizedError instanceof TypeError ||
        isTimeoutError(normalizedError);

      if (attempt < allowedRetries && isTransientNetworkError) {
        const delayMs = computeBackoffDelayMs(
          attempt,
          retryConfig?.baseDelayMs,
          retryConfig?.maxDelayMs,
        );
        await waitWithSignal(delayMs, callerSignal ?? undefined);
        continue;
      }

      throw normalizedError;
    }
  }

  throw lastError ?? new Error("Network request failed.");
}

export function formatNetworkErrorMessage(
  error: unknown,
  fallback = "Unable to connect right now. Check your internet connection and try again.",
): string {
  if (isTimeoutError(error)) {
    return "The connection timed out. Please check your internet and try again.";
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "You appear to be offline. Reconnect to the internet and try again.";
  }
  if (error instanceof TypeError) {
    return fallback;
  }
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  return fallback;
}
