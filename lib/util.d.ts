/**
 * Small dependency-free helpers shared across PR Northstar.
 *
 * Everything here is deterministic and side-effect free so the review pipeline
 * can be tested without network access or a model.
 */
/** Error type carrying a stable machine code and an actionable message. */
export declare class NorthstarError extends Error {
    readonly code: string;
    /**
     * @param message - human-readable, actionable explanation.
     * @param code - stable machine code for logs and tests.
     * @param options - optional cause.
     */
    constructor(message: string, code: string, options?: ErrorOptions);
}
/** Abort if either signal aborts. */
export declare function anySignal(signals: readonly (AbortSignal | undefined)[]): AbortSignal;
/** Resolve after a delay, rejecting when the signal aborts. */
export declare function sleep(ms: number, signal?: AbortSignal): Promise<void>;
/** Create a DOM-style abort error without relying on a specific runtime class. */
export declare function abortError(signal?: AbortSignal): Error;
/** Hash an arbitrary string to a short stable identifier. */
export declare function shortHash(value: string, length?: number): string;
/** Normalize whitespace for evidence comparisons without changing meaning. */
export declare function normalizeForMatch(value: string): string;
/** Truncate text and append an explicit marker. */
export declare function truncateText(value: string, limit: number, label?: string): string;
/** Keep only the first `limit` array entries. */
export declare function take<T>(values: readonly T[], limit: number): readonly T[];
/** Parse JSON from a model answer, tolerating a fenced code block or prose around it. */
export declare function extractJsonObject(text: string): unknown;
/** Clamp a number to an inclusive range. */
export declare function clamp(value: number, min: number, max: number): number;
/** Format a duration for logs and comments. */
export declare function formatDuration(ms: number): string;
/** Pick the first non-empty string. */
export declare function firstString(...values: unknown[]): string;
/** Return a number from a number or numeric string, else a fallback. */
export declare function numberOr(value: unknown, fallback: number): number;
/** Check whether an unknown value is a plain object. */
export declare function isRecord(value: unknown): value is Record<string, unknown>;
/** Read a nested record without throwing. */
export declare function recordAt(value: unknown, ...keys: string[]): Record<string, unknown> | undefined;
/** Replace configured secrets and common token patterns in text bound for a public comment. */
export declare function redactSecrets(text: string, secrets: readonly string[]): string;
/** Parse a date string and fall back to the original when invalid. */
export declare function safeIsoDate(value: unknown, fallback?: string): string;
/** Escape a value for a Markdown table cell. */
export declare function markdownCell(value: string): string;
