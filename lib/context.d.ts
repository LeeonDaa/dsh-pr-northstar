/**
 * Context collection: turn one pull request into the smallest evidence pack
 * that still supports a code review and a repository-direction assessment.
 *
 * The collectors are deterministic and budgeted. They never call a model, and
 * every fact they keep is later available for evidence verification.
 */
import type { DiffBundle, Dossier, PullFile, PullProvider, PullRequest, RepoBrief, RepoIdentity, RepositoryInfo, ReviewSettings } from './types.js';
/** Compile a small, predictable glob subset used by ignore patterns. */
export declare function globToRegExp(pattern: string): RegExp;
/** Return whether a repository path matches any ignore pattern. */
export declare function isIgnored(path: string, patterns: readonly string[]): boolean;
/**
 * Fit the changed files into the configured review budget.
 *
 * Source and test files are considered before docs and other assets, larger
 * changes within a class come first, and every omission is recorded so the
 * published review can state exactly what it did not see.
 */
export declare function buildDiffBundle(files: readonly PullFile[], settings: ReviewSettings): DiffBundle;
/** Render the fitted diff for a model prompt. */
export declare function renderDiff(bundle: DiffBundle): string;
/** Render the complete changed-file list, including files outside the diff budget. */
export declare function renderFileList(bundle: DiffBundle): string;
/**
 * Locate an exact quote on an added line of a unified diff and return its
 * new-file line number. Returns undefined when the quote is not on an added
 * line, which is how unsupported findings are discarded.
 */
export declare function locateQuote(patch: string, quote: string): number | undefined;
/** Inputs accepted by the dossier collector. */
export interface DossierOptions {
    readonly settings: ReviewSettings;
    readonly maxDocuments: number;
    readonly cachedBrief?: RepoBrief;
    readonly includeRelated: boolean;
    readonly repository?: RepositoryInfo;
}
/**
 * Collect repository context from the provider within fixed request budgets.
 *
 * Request failures for optional context are surfaced as an incomplete dossier
 * rather than silently pretending the repository has no history. The caller
 * may then publish an `insufficient_context` review instead of an unfounded
 * direction claim.
 */
export declare function collectDossier(provider: PullProvider, repo: RepoIdentity, pull: PullRequest, options: DossierOptions, signal: AbortSignal): Promise<Dossier>;
/** Render the dossier as a bounded, source-labelled prompt section. */
export declare function renderDossier(dossier: Dossier, limit: number): string;
/** Render pull request metadata for a prompt. */
export declare function renderPull(pull: PullRequest): string;
/** Build a compact review-thread context for re-review. */
export declare function renderPriorReview(prior: {
    readonly headSha: string;
    readonly verdict: string;
    readonly summary: string;
    readonly findings: readonly {
        readonly fingerprint: string;
        readonly claim: string;
    }[];
} | undefined): string;
