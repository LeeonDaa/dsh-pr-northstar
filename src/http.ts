/**
 * Minimal HTTP client for the GitHub and GitCode REST APIs.
 *
 * It owns authentication headers, retries, timeouts, pagination-header reads,
 * and redacted diagnostics. Provider adapters only translate JSON and build
 * API paths.
 */

import { anySignal, abortError, NorthstarError, redactSecrets, sleep } from './util.js'

/** Injectable fetch signature so tests can run without network access. */
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

/** Options shared by every request. */
export interface HttpOptions {
  readonly baseUrl: string
  readonly token: string
  readonly fetchImpl?: FetchLike
  readonly userAgent?: string
  readonly timeoutMs?: number
  readonly maxRetries?: number
  readonly logger?: (level: 'debug' | 'warn', message: string) => void
}

/** One request description. */
export interface RequestOptions {
  readonly method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  readonly query?: Readonly<Record<string, string | number | boolean | undefined>>
  readonly body?: unknown
  readonly headers?: Readonly<Record<string, string>>
  readonly accept?: string
  readonly allowNotFound?: boolean
  readonly signal?: AbortSignal
}

/** Parsed response with the headers pagination needs. */
export interface HttpResponse<T> {
  readonly data: T
  readonly status: number
  readonly headers: Headers
}

/** HTTP failure with status and a redacted body excerpt. */
export class HttpError extends NorthstarError {
  readonly status: number
  readonly method: string
  readonly url: string
  readonly retryAfterMs?: number
  readonly requestId?: string

  /**
   * @param message - redacted explanation.
   * @param options - status, method, URL, and retry metadata.
   */
  constructor(message: string, options: {
    status: number
    method: string
    url: string
    retryAfterMs?: number
    requestId?: string
    cause?: unknown
  }) {
    super(message, `HTTP_${options.status}`, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'HttpError'
    this.status = options.status
    this.method = options.method
    this.url = options.url
    this.retryAfterMs = options.retryAfterMs
    this.requestId = options.requestId
  }
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])

function buildUrl(baseUrl: string, path: string, query?: RequestOptions['query']): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  const url = new URL(path.replace(/^\//, ''), base)
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value))
  }
  return url.toString()
}

function retryDelay(response: Response | undefined, attempt: number): number {
  const retryAfter = response?.headers.get('retry-after')
  if (retryAfter !== null && retryAfter !== undefined) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(30_000, seconds * 1_000)
    const date = new Date(retryAfter)
    if (!Number.isNaN(date.getTime())) return Math.min(30_000, Math.max(0, date.getTime() - Date.now()))
  }
  const remaining = response?.headers.get('x-ratelimit-remaining')
  const reset = response?.headers.get('x-ratelimit-reset')
  if (remaining === '0' && reset !== null && reset !== undefined) {
    const resetSeconds = Number(reset)
    if (Number.isFinite(resetSeconds)) return Math.min(60_000, Math.max(1_000, resetSeconds * 1_000 - Date.now()))
  }
  return Math.min(8_000, 750 * 2 ** attempt)
}

/**
 * HTTP client bound to one provider route and token.
 */
export class HttpClient {
  readonly baseUrl: string
  readonly #token: string
  readonly #fetch: FetchLike
  readonly #timeoutMs: number
  readonly #maxRetries: number
  readonly #logger?: HttpOptions['logger']
  readonly #userAgent: string

  /**
   * @param options - base URL, token, and optional transport tuning.
   */
  constructor(options: HttpOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.#token = options.token
    this.#fetch = options.fetchImpl ?? fetch
    this.#timeoutMs = options.timeoutMs ?? 30_000
    this.#maxRetries = options.maxRetries ?? 2
    this.#logger = options.logger
    this.#userAgent = options.userAgent ?? 'dsh-pr-northstar/0.1 (+https://github.com/LeeonDaa/dsh-pr-northstar)'
  }

  /** Redact a value using the bound token. */
  redact(value: string): string {
    return redactSecrets(value, [this.#token])
  }

  /**
   * Execute one JSON request.
   *
   * @param path - API path relative to the configured base URL.
   * @param options - method, query, body, and cancellation.
   * @returns parsed JSON and response headers.
   */
  async json<T>(path: string, options: RequestOptions = {}): Promise<HttpResponse<T>> {
    const method = options.method ?? 'GET'
    const url = this.redact(buildUrl(this.baseUrl, path, options.query))
    let lastError: unknown
    for (let attempt = 0; attempt <= this.#maxRetries; attempt += 1) {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(new Error('request timed out')), this.#timeoutMs)
      const signal = anySignal([options.signal, controller.signal])
      try {
        const headers: Record<string, string> = {
          'User-Agent': this.#userAgent,
          Accept: options.accept ?? 'application/json',
          ...(this.#token === '' ? {} : { Authorization: `Bearer ${this.#token}` }),
          ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...options.headers,
        }
        const response = await this.#fetch(url, {
          method,
          headers,
          signal,
          ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        })
        if (response.status === 404 && options.allowNotFound === true) {
          return { data: undefined as T, status: response.status, headers: response.headers }
        }
        if (!response.ok) {
          const text = this.redact((await response.text()).slice(0, 800))
          const requestId = response.headers.get('x-github-request-id')
            ?? response.headers.get('trace-id')
            ?? response.headers.get('x-request-id')
            ?? undefined
          const error = new HttpError(
            `${method} ${url} failed with HTTP ${response.status}${requestId === undefined ? '' : ` (request ${requestId})`}: ${text}`,
            {
              status: response.status,
              method,
              url,
              ...(response.status === 429 || RETRYABLE_STATUS.has(response.status)
                ? { retryAfterMs: retryDelay(response, attempt) }
                : {}),
              ...(requestId === undefined ? {} : { requestId }),
            },
          )
          if (RETRYABLE_STATUS.has(response.status) && attempt < this.#maxRetries) {
            const delay = error.retryAfterMs ?? retryDelay(response, attempt)
            this.#logger?.('debug', `${method} ${url} returned ${response.status}; retrying in ${delay}ms`)
            await sleep(delay, options.signal)
            continue
          }
          throw error
        }
        const text = await response.text()
        let data: unknown = undefined
        if (text.trim() !== '') {
          try {
            data = JSON.parse(text) as unknown
          } catch (error) {
            throw new NorthstarError(
              `${method} ${url} returned a non-JSON success response`,
              'HTTP_INVALID_JSON',
              { cause: error },
            )
          }
        }
        return { data: data as T, status: response.status, headers: response.headers }
      } catch (error) {
        if (error instanceof HttpError) throw error
        if (options.signal?.aborted === true) throw abortError(options.signal)
        lastError = error
        const retryable = error instanceof Error && (error.name === 'TypeError' || error.name === 'AbortError')
        if (retryable && attempt < this.#maxRetries) {
          const delay = retryDelay(undefined, attempt)
          this.#logger?.('debug', `${method} ${url} failed (${error.message}); retrying in ${delay}ms`)
          await sleep(delay, options.signal)
          continue
        }
        throw new NorthstarError(
          `${method} ${url} failed: ${this.redact(error instanceof Error ? error.message : String(error))}`,
          'HTTP_NETWORK',
          { cause: error },
        )
      } finally {
        clearTimeout(timeout)
      }
    }
    throw new NorthstarError(
      `${method} ${url} failed after retries: ${this.redact(lastError instanceof Error ? lastError.message : String(lastError))}`,
      'HTTP_RETRIES_EXHAUSTED',
      { cause: lastError },
    )
  }

  /**
   * Execute one request expected to return plain text.
   *
   * @param path - API path relative to the configured base URL.
   * @param options - method, query, and cancellation.
   * @returns response text and headers.
   */
  async text(path: string, options: RequestOptions = {}): Promise<HttpResponse<string>> {
    const method = options.method ?? 'GET'
    const url = this.redact(buildUrl(this.baseUrl, path, options.query))
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(new Error('request timed out')), this.#timeoutMs)
    const signal = anySignal([options.signal, controller.signal])
    try {
      const response = await this.#fetch(url, {
        method,
        headers: {
          'User-Agent': this.#userAgent,
          Accept: options.accept ?? 'text/plain',
          ...(this.#token === '' ? {} : { Authorization: `Bearer ${this.#token}` }),
          ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...options.headers,
        },
        signal,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      })
      if (!response.ok) {
        const text = this.redact((await response.text()).slice(0, 800))
        throw new HttpError(`${method} ${url} failed with HTTP ${response.status}: ${text}`, {
          status: response.status,
          method,
          url,
        })
      }
      return { data: await response.text(), status: response.status, headers: response.headers }
    } catch (error) {
      if (error instanceof HttpError) throw error
      if (options.signal?.aborted === true) throw abortError(options.signal)
      throw new NorthstarError(
        `${method} ${url} failed: ${this.redact(error instanceof Error ? error.message : String(error))}`,
        'HTTP_NETWORK',
        { cause: error },
      )
    } finally {
      clearTimeout(timeout)
    }
  }
}

/** Read the next-page URL from a GitHub Link header. */
export function nextLink(headers: Headers): string | undefined {
  const link = headers.get('link')
  if (link === null) return undefined
  for (const part of link.split(',')) {
    const match = /<([^>]+)>\s*;\s*rel="next"/.exec(part.trim())
    if (match?.[1] !== undefined) return match[1]
  }
  return undefined
}

/** Read GitCode's pagination headers. */
export function totalPages(headers: Headers): number {
  const raw = headers.get('total_page') ?? headers.get('x-total-pages')
  const parsed = raw === null ? Number.NaN : Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : 1
}
