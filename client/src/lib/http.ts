import axios, {
  AxiosError,
  type AxiosInstance,
  type AxiosRequestConfig,
} from "axios";

export interface FastApiErrorItem {
  code: string;
  message: string;
}

export interface FastApiErrorEnvelope {
  data: { resend_token: string; email: string } | null;
  errors: FastApiErrorItem[];
  message: string | null;
  status_code: number;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: unknown;

  constructor(
    message: string,
    status: number,
    options?: { code?: string; details?: unknown; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = "ApiError";
    this.status = status;
    this.code = options?.code;
    this.details = options?.details;
  }
}

type TokenGetter = () => string | null | undefined | Promise<string | null | undefined>;

let tokenGetter: TokenGetter = () =>
  typeof window !== "undefined" ? window.sessionStorage.getItem("access_token") : null;

export function setAccessTokenGetter(getter: TokenGetter): void {
  tokenGetter = getter;
}

export const DEFAULT_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "/api/v1").replace(/\/$/, "");

function normalizeAxiosError(error: AxiosError<unknown>): ApiError {
  const status = error.response?.status ?? 0;
  const payload = error.response?.data;

  if (payload && typeof payload === "object") {
    const record = payload as Partial<FastApiErrorEnvelope> & {
      detail?: string | Array<{ loc?: string[]; msg?: string }>;
      code?: string;
    };
    const firstErr = Array.isArray(record.errors) ? record.errors[0] : undefined;
    const validation = Array.isArray(record.detail) ? record.detail[0] : undefined;
    const field = validation?.loc?.at(-1)?.toString().replaceAll("_", " ");
    const message =
      (typeof record.message === "string" && record.message) ||
      firstErr?.message ||
      (validation?.msg && (field ? `${field}: ${validation.msg}` : validation.msg)) ||
      (typeof record.detail === "string" && record.detail) ||
      error.message ||
      `Request failed with status ${status}`;
    const code = firstErr?.code ?? record.code;
    return new ApiError(message, status, {
      code,
      details: code === "EMAIL_UNVERIFIED" ? record.data : record.errors ?? payload,
      cause: error,
    });
  }

  return new ApiError(
    error.message || `Request failed with status ${status}`,
    status,
    { cause: error },
  );
}

export const http: AxiosInstance = axios.create({
  baseURL: DEFAULT_BASE_URL,
  timeout: 15_000,
  headers: {
    "Content-Type": "application/json",
  },
});

http.interceptors.request.use(async (config) => {
  const token = await tokenGetter();
  if (token && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

http.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error)) {
      const token = typeof window === "undefined" ? null : window.sessionStorage.getItem("access_token");
      if (error.response?.status === 401 && token &&
          error.config?.headers.Authorization === `Bearer ${token}` &&
          !error.config.url?.startsWith("/auth/login")) {
        window.sessionStorage.removeItem("access_token");
        window.dispatchEvent(new Event("session-expired"));
      }
      return Promise.reject(normalizeAxiosError(error));
    }
    return Promise.reject(error);
  },
);

export interface FetchApiOptions {
  method?: string;
  params?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  baseUrl?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function fetchApi<TResponse = unknown>(
  path: string,
  options: FetchApiOptions = {},
): Promise<TResponse> {
  const config: AxiosRequestConfig = {
    url: path,
    method: options.method ?? "GET",
    params: options.params,
    data: options.body,
    headers: options.headers,
    baseURL: options.baseUrl ?? DEFAULT_BASE_URL,
    timeout: options.timeoutMs ?? 15_000,
    signal: options.signal,
  };
  const response = await http.request<TResponse>(config);
  return response.data;
}
