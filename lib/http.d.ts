/**
 * Minimal HTTP client for the GitHub and GitCode REST APIs.
 *
 * It owns authentication headers, retries, timeouts, pagination-header reads,
 * and redacted diagnostics. Provider adapters only translate JSON and build
 * API paths.
 */
import { NorthstarError } from './util.js';
/** Injectable fetch signature so tests can run without network access. */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;
/** Options shared by every request. */
export interface HttpOptions {
    readonly baseUrl: string;
    readonly token: string;
    readonly fetchImpl?: FetchLike;
    readonly userAgent?: string;
    readonly timeoutMs?: number;
    readonly maxRetries?: number;
    readonly logger?: (level: 'debug' | 'warn', message: string) => void;
}
/** One request description. */
export interface RequestOptions {
    readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    readonly query?: Readonly<Record<string, string | number | boolean | undefined>>;
    readonly body?: unknown;
    readonly headers?: Readonly<Record<string, string>>;
    readonly accept?: string;
    readonly allowNotFound?: boolean;
    readonly signal?: AbortSignal;
}
/** Parsed response with the headers pagination needs. */
export interface HttpResponse<T> {
    readonly data: T;
    readonly status: number;
    readonly headers: Headers;
}
/** HTTP failure with status and a redacted body excerpt. */
export declare class HttpError extends NorthstarError {
    readonly status: number;
    readonly method: string;
    readonly url: string;
    readonly retryAfterMs?: number;
    readonly requestId?: string;
    /**
     * @param message - redacted explanation.
     * @param options - status, method, URL, and retry metadata.
     */
    constructor(message: string, options: {
        status: number;
        method: string;
        url: string;
        retryAfterMs?: number;
        requestId?: string;
        cause?: unknown;
    });
}
/**
 * HTTP client bound to one provider route and token.
 */
export declare class HttpClient {
    #private;
    readonly baseUrl: string;
    /**
     * @param options - base URL, token, and optional transport tuning.
     */
    constructor(options: HttpOptions);
    /** Redact a value using the bound token. */
    redact(value: string): string;
    /**
     * Execute one JSON request.
     *
     * @param path - API path relative to the configured base URL.
     * @param options - method, query, body, and cancellation.
     * @returns parsed JSON and response headers.
     */
    json<T>(path: string, options?: RequestOptions): Promise<HttpResponse<T>>;
    /**
     * Execute one request expected to return plain text.
     *
     * @param path - API path relative to the configured base URL.
     * @param options - method, query, and cancellation.
     * @returns response text and headers.
     */
    text(path: string, options?: RequestOptions): Promise<HttpResponse<string>>;
}
/** Read the next-page URL from a GitHub Link header. */
export declare function nextLink(headers: Headers): string | undefined;
/** Read GitCode's pagination headers. */
export declare function totalPages(headers: Headers): number;
