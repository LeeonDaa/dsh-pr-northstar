/**
 * Deterministic rendering of a review into one sticky Markdown comment.
 *
 * The renderer owns the public voice of the plugin. It never adds claims the
 * verifier removed, states coverage honestly, and keeps a hidden marker so the
 * next review can update the same comment instead of adding noise.
 */
import type { Coverage, DirectionAssessment, Finding, PullRequest, ReviewOutcome, ReviewVerdict } from './types.js';
import type { OutputLanguage } from './prompts.js';
/** Hidden marker that identifies the bot's single sticky comment. */
export declare const STICKY_MARKER = "<!-- pr-northstar:sticky -->";
/**
 * Build the hidden and visible body of one review.
 *
 * @param input - verified review data.
 * @returns Markdown ready to publish.
 */
export declare function renderReview(input: {
    readonly pull: PullRequest;
    readonly verdict: ReviewVerdict;
    readonly risk: 'low' | 'medium' | 'high';
    readonly summary: string;
    readonly findings: readonly Finding[];
    readonly suppressed: readonly {
        readonly reason: string;
        readonly count: number;
    }[];
    readonly direction?: DirectionAssessment;
    readonly coverage: Coverage;
    readonly model: string;
    readonly trigger: string;
    readonly language: OutputLanguage;
    readonly previousHeadSha?: string;
    readonly showCoverage?: boolean;
}): string;
/** Build the canonical hidden marker used to recognize a Northstar comment. */
export declare function stickyMarkerFor(headSha: string): string;
/** Find the bot's existing sticky comment, optionally constrained to one author. */
export declare function findStickyComment(comments: readonly {
    readonly id: string;
    readonly body: string;
    readonly author: string;
    readonly url?: string;
}[], viewerLogin?: string): {
    readonly id: string;
    readonly url?: string;
} | undefined;
/** Return a short, human-readable summary for tool output. */
export declare function renderToolSummary(outcome: ReviewOutcome): string;
