/**
 * Small dependency-free helpers shared across PR Northstar.
 *
 * Everything here is deterministic and side-effect free so the review pipeline
 * can be tested without network access or a model.
 */

import { createHash } from 'node:crypto'

/** Error type carrying a stable machine code and an actionable message. */
export class NorthstarError extends Error {
  readonly code: string

  /**
   * @param message - human-readable, actionable explanation.
   * @param code - stable machine code for logs and tests.
   * @param options - optional cause.
   */
  constructor(message: string, code: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'NorthstarError'
    this.code = code
  }
}

/** Abort if either signal aborts. */
export function anySignal(signals: readonly (AbortSignal | undefined)[]): AbortSignal {
  const present = signals.filter((signal): signal is AbortSignal => signal !== undefined)
  if (present.length === 1) return present[0] as AbortSignal
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(present)
  const controller = new AbortController()
  for (const signal of present) {
    if (signal.aborted) {
      controller.abort(signal.reason)
      break
    }
    signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true })
  }
  return controller.signal
}

/** Resolve after a delay, rejecting when the signal aborts. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    if (signal?.aborted) {
      reject(abortError(signal))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolvePromise()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(abortError(signal))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Create a DOM-style abort error without relying on a specific runtime class. */
export function abortError(signal?: AbortSignal): Error {
  const error = new Error('operation aborted')
  error.name = 'AbortError'
  if (signal?.reason instanceof Error) return signal.reason
  return error
}

/** Hash an arbitrary string to a short stable identifier. */
export function shortHash(value: string, length = 16): string {
  return createHash('sha256').update(value).digest('hex').slice(0, length)
}

/** Normalize whitespace for evidence comparisons without changing meaning. */
export function normalizeForMatch(value: string): string {
  return value.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim()
}

/** Truncate text and append an explicit marker. */
export function truncateText(value: string, limit: number, label = 'truncated'): string {
  if (value.length <= limit) return value
  return `${value.slice(0, Math.max(0, limit))}\n… (${label}, ${value.length - limit} characters omitted)`
}

/** Keep only the first `limit` array entries. */
export function take<T>(values: readonly T[], limit: number): readonly T[] {
  return values.length <= limit ? values : values.slice(0, limit)
}

/** Parse JSON from a model answer, tolerating a fenced code block or prose around it. */
export function extractJsonObject(text: string): unknown {
  const trimmed = text.trim()
  const candidates: string[] = [trimmed]
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  if (fenced?.[1] !== undefined) candidates.push(fenced[1].trim())
  const first = trimmed.indexOf('{')
  const last = trimmed.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(trimmed.slice(first, last + 1))
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as unknown
    } catch {
      continue
    }
  }
  throw new NorthstarError('the model did not return a valid JSON object', 'MODEL_INVALID_JSON')
}

/** Clamp a number to an inclusive range. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Format a duration for logs and comments. */
export function formatDuration(ms: number): string {
  if (ms < 1_000) return `${ms}ms`
  const seconds = Math.round(ms / 1_000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`
}

/** Pick the first non-empty string. */
export function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return ''
}

/** Return a number from a number or numeric string, else a fallback. */
export function numberOr(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

/** Check whether an unknown value is a plain object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Read a nested record without throwing. */
export function recordAt(value: unknown, ...keys: string[]): Record<string, unknown> | undefined {
  let current: unknown = value
  for (const key of keys) {
    if (!isRecord(current)) return undefined
    current = current[key]
  }
  return isRecord(current) ? current : undefined
}

/** Replace configured secrets and common token patterns in text bound for a public comment. */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  let result = text
  for (const secret of secrets) {
    if (secret.length >= 8) result = result.split(secret).join('[REDACTED]')
  }
  result = result.replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED]')
  result = result.replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED]')
  result = result.replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED]')
  result = result.replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi, 'Bearer [REDACTED]')
  return result
}

/** Parse a date string and fall back to the original when invalid. */
export function safeIsoDate(value: unknown, fallback = ''): string {
  if (typeof value !== 'string' || value === '') return fallback
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString()
}

/** Escape a value for a Markdown table cell. */
export function markdownCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}
