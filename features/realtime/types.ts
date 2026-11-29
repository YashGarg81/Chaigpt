export type RealtimeErrorCode =
  | "PROVIDER_UNAVAILABLE"
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "INVALID_RESPONSE"
  | "AUTH_CONFIG_ERROR"
  | "LICENSING_BLOCKED"
  | "INVALID_INPUT";

export class RealtimeProviderError extends Error {
  readonly code: RealtimeErrorCode;
  readonly provider: string;
  readonly httpStatus?: number;
  readonly retryAfter?: string | null;
  readonly transient: boolean;

  constructor(
    code: RealtimeErrorCode,
    provider: string,
    message: string,
    options?: { httpStatus?: number; retryAfter?: string | null; transient?: boolean }
  ) {
    super(message);
    this.name = "RealtimeProviderError";
    this.code = code;
    this.provider = provider;
    this.httpStatus = options?.httpStatus;
    this.retryAfter = options?.retryAfter;
    this.transient = options?.transient ?? (code === "TIMEOUT" || code === "RATE_LIMITED" || code === "PROVIDER_UNAVAILABLE");
  }
}

export type DataFreshness = "live" | "cached" | "reference" | "forecast";
export type CacheStatus = "HIT" | "MISS" | "BYPASS";

export interface SourceAttribution {
  name: string;
  url: string;
  license?: string;
}

export interface NormalizedRealtimeResult<T> {
  provider: string;
  operation: string;
  data: T;
  source: SourceAttribution;
  retrievedAt: string;
  freshness: DataFreshness;
  cacheStatus: CacheStatus;
  warnings: string[];
  metadata?: Record<string, unknown>;
}

export interface RealtimeProviderRequest {
  userId: string;
  conversationId?: string | null;
  requestId: string;
  signal?: AbortSignal;
}

export interface RealtimeProvider<TInput, TOutput> {
  readonly providerId: string;
  readonly supportedOperations: readonly string[];
  execute(
    operation: string,
    input: TInput,
    ctx: RealtimeProviderRequest
  ): Promise<NormalizedRealtimeResult<TOutput>>;
}
