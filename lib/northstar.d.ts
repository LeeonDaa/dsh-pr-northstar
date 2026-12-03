/**
 * PR Northstar orchestration: repository lookup, policy loading, review
 * execution, sticky-comment publication, durable memory, and the auto-review
 * watcher.
 *
 * This module is the only place that knows about both hosting providers and
 * DSH publication. The engine and context modules remain transport-free.
 */
import { type ProviderFactory } from './providers/index.js';
import { StateStore } from './state.js';
import type { Logger, NorthstarConfig, PluginContext, ProviderId, PullProvider, RepositoryConfig, RepositoryInfo, ReviewOutcome, ReviewTrigger } from './types.js';
/** Address of one pull request accepted by the manual tool. */
export interface ReviewTarget {
    readonly provider: ProviderId;
    readonly owner: string;
    readonly repo: string;
    readonly number: number;
}
/** Options for one review execution. */
export interface ReviewExecutionOptions {
    readonly signal: AbortSignal;
    readonly trigger: ReviewTrigger;
    readonly post: boolean;
    readonly force: boolean;
    readonly effectiveRepository?: RepositoryConfig;
    readonly repositoryInfo?: RepositoryInfo;
    readonly provider?: PullProvider;
    readonly token?: string;
}
/** Summary of one automatic scan pass. */
export interface ScanSummary {
    readonly startedAt: string;
    readonly finishedAt: string;
    readonly repositories: number;
    readonly openPulls: number;
    readonly reviewed: readonly {
        readonly repository: string;
        readonly number: number;
        readonly verdict: string;
        readonly posted: boolean;
    }[];
    readonly skipped: number;
    readonly errors: readonly {
        readonly repository: string;
        readonly message: string;
    }[];
}
/** Status returned by the `pr_northstar_status` tool. */
export interface NorthstarStatus {
    readonly plugin: {
        readonly version: string;
        readonly model: string;
        readonly stateFile: string;
        readonly stateError?: string;
        readonly autoLoop: boolean;
        readonly inFlight: readonly string[];
    };
    readonly repositories: readonly {
        readonly id: string;
        readonly provider: ProviderId;
        readonly autoReview: boolean;
        readonly comment: boolean;
        readonly dryRun: boolean;
        readonly intervalSeconds: number;
        readonly baselineAt?: string;
        readonly lastScanAt?: string;
        readonly lastError?: string;
        readonly budget?: {
            readonly day: string;
            readonly count: number;
        };
        readonly reviewedPullRequests: number;
        readonly brief?: string;
    }[];
}
/**
 * Long-lived plugin runtime. One instance owns one resolved plugin config and
 * one durable state file for the lifetime of the plugin fiber.
 */
export declare class Northstar {
    #private;
    /**
     * @param options - plugin context, resolved config, logger, and test seams.
     */
    constructor(options: {
        readonly ctx: PluginContext;
        readonly config: NorthstarConfig;
        readonly logger?: Logger;
        readonly providerFactory?: ProviderFactory;
        readonly state?: StateStore;
        readonly now?: () => Date;
    });
    /**
     * Register tools and start the automatic watcher.
     *
     * @returns cleanup for both registrations.
     */
    start(): () => Promise<void>;
    /**
     * Review one configured pull request.
     *
     * @param target - provider and repository coordinates plus PR number.
     * @param options - cancellation, trigger, publication, and test seams.
     * @returns the verified review.
     */
    review(target: ReviewTarget, options: ReviewExecutionOptions): Promise<ReviewOutcome>;
    /**
     * Run one automatic scan over every auto-review repository.
     *
     * @param signal - cancellation from plugin teardown.
     * @returns scanned repository, review, skip, and error counts.
     */
    scan(signal: AbortSignal): Promise<ScanSummary>;
    /** Return the current runtime and memory status without network calls. */
    status(): NorthstarStatus;
}
