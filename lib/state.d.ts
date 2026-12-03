/**
 * Durable, repository-scoped review memory.
 *
 * The state file is intentionally small and inspectable: the last reviewed
 * head, the sticky comment id, per-PR history, the daily budget, and the
 * trajectory brief. It contains no credentials. Writes are atomic and
 * single-owner so a restart cannot lose the comment anchor and start posting
 * duplicate reviews.
 */
import type { Logger, RepoBrief, ReviewVerdict } from './types.js';
/** One reviewed pull request. */
export interface PullState {
    readonly headSha: string;
    readonly reviewedAt?: string;
    readonly verdict?: ReviewVerdict;
    readonly summary?: string;
    readonly commentId?: string;
    readonly commentUrl?: string;
    readonly reviewCount: number;
    readonly findings?: readonly {
        readonly fingerprint: string;
        readonly claim: string;
    }[];
    readonly baseline?: boolean;
    readonly dryRun?: boolean;
}
/** One repository's durable state. */
export interface RepositoryState {
    readonly baselineAt?: string;
    readonly lastScanAt?: string;
    readonly lastError?: string;
    readonly budget?: {
        readonly day: string;
        readonly count: number;
    };
    readonly brief?: RepoBrief;
    readonly prs: Record<string, PullState>;
}
/** Full state document. */
export interface NorthstarState {
    readonly version: number;
    readonly repos: Record<string, RepositoryState>;
}
/** Serializable facts recorded after a successful review. */
export interface ReviewRecord {
    readonly headSha: string;
    readonly verdict: ReviewVerdict;
    readonly summary: string;
    readonly findings: readonly {
        readonly fingerprint: string;
        readonly claim: string;
    }[];
    readonly commentId?: string;
    readonly commentUrl?: string;
    readonly dryRun?: boolean;
}
/**
 * State store with synchronous, atomic persistence.
 *
 * A missing state file is normal. A corrupt file is quarantined rather than
 * overwritten silently, because losing the comment anchor can produce duplicate
 * public comments.
 */
export declare class StateStore {
    #private;
    readonly directory: string;
    readonly file: string;
    /**
     * @param directory - directory that owns `state.json`.
     * @param logger - optional structured logger.
     * @throws {NorthstarError} when the directory cannot be created or read.
     */
    constructor(directory: string, logger?: Logger);
    /** Whether this store can persist state. */
    get persistent(): boolean;
    /** Return a repository snapshot. */
    repository(id: string): RepositoryState;
    /** Return one pull request snapshot. */
    pull(id: string, number: number): PullState | undefined;
    /**
     * Record the first-seen head of every currently open pull request without
     * reviewing it. This is the default install behavior: no comment storm on
     * existing work.
     */
    recordBaseline(id: string, pulls: readonly {
        readonly number: number;
        readonly headSha: string;
    }[], now?: Date): void;
    /** Persist a successful review and bind the sticky comment. */
    recordReview(id: string, number: number, record: ReviewRecord, now?: Date): PullState;
    /** Set or clear the repository's last error. */
    setLastError(id: string, message: string | undefined, now?: Date): void;
    /** Mark a scan as complete. */
    touchScan(id: string, now?: Date): void;
    /**
     * Check and consume one auto-review budget slot for the current UTC day.
     *
     * @returns true when the review may proceed.
     */
    consumeBudget(id: string, perDayLimit: number, now?: Date): boolean;
    /** Save the model's updated trajectory brief. */
    saveBrief(id: string, text: string, headSha: string, now?: Date): void;
    /** Remove the oldest reviewed entries when a repository exceeds the cap. */
    prune(id: string): void;
}
