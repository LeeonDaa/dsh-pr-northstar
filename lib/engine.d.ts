/**
 * The review engine: two evidence-bound model passes, deterministic
 * verification, and one rendered result.
 *
 * The engine is deliberately unaware of hosting APIs and of comment
 * publication. It receives a pull request, its changed files, and a repository
 * dossier, and returns a review whose claims have already been checked against
 * the exact diff or dossier text they cite.
 */
import { type OutputLanguage } from './prompts.js';
import type { Category, DiffBundle, DirectionAssessment, Dossier, Finding, Logger, ModelService, NorthstarConfig, PullFile, PullRequest, RepositoryConfig, ReviewOutcome, ReviewTrigger, ReviewVerdict, Severity, FeatureSettings } from './types.js';
/** Previous review facts the engine passes back to the model and the renderer. */
export interface PriorReview {
    readonly headSha: string;
    readonly verdict: ReviewVerdict;
    readonly summary: string;
    readonly findings: readonly {
        readonly fingerprint: string;
        readonly claim: string;
    }[];
}
/** Input for one review. */
export interface ReviewInput {
    readonly repositoryConfig: RepositoryConfig;
    readonly pull: PullRequest;
    readonly files: readonly PullFile[];
    readonly dossier: Dossier;
    readonly prior?: PriorReview;
    readonly signal: AbortSignal;
    readonly trigger: ReviewTrigger;
    readonly dryRun: boolean;
}
/** Construction options for {@link ReviewEngine}. */
export interface ReviewEngineOptions {
    readonly llm: ModelService;
    readonly config: NorthstarConfig;
    readonly logger?: Logger;
}
interface RawFinding {
    readonly severity: Severity;
    readonly category: Category;
    readonly confidence: number;
    readonly path: string;
    readonly line?: number;
    readonly quote: string;
    readonly claim: string;
    readonly impact: string;
    readonly suggestion?: string;
}
interface VerifiedFindings {
    readonly findings: readonly Finding[];
    readonly suppressed: ReadonlyMap<string, number>;
}
/**
 * Execute the two-pass review and return a verified outcome.
 */
export declare class ReviewEngine {
    #private;
    /**
     * @param options - model service, resolved plugin config, and optional logger.
     */
    constructor(options: ReviewEngineOptions);
    /**
     * Review one pull request.
     *
     * @param input - pull request, changed files, dossier, and cancellation.
     * @returns verified review, including the rendered Markdown.
     * @throws {NorthstarError} when both passes fail or evidence cannot be assembled.
     */
    review(input: ReviewInput): Promise<ReviewOutcome>;
}
/** Resolve `auto` language from the pull request text. */
export declare function resolveLanguage(setting: RepositoryConfig['language'], pull: PullRequest): OutputLanguage;
declare function verifyFindings(rawFindings: readonly RawFinding[], bundle: DiffBundle, settings: NorthstarConfig['review']): VerifiedFindings;
declare function verifyDirection(assessment: DirectionAssessment, dossier: Dossier, pull: PullRequest): {
    assessment: DirectionAssessment;
    dropped: number;
    invalidatedVerdict: boolean;
};
export declare function deriveVerdict(input: {
    readonly findings: readonly Finding[];
    readonly featureSettings: FeatureSettings;
    readonly codeAssessed: boolean;
    readonly direction?: DirectionAssessment;
    readonly truncated: boolean;
    readonly codeFailed: boolean;
    readonly filesReviewed: number;
}): ReviewVerdict;
/** Re-exported helper used by tests. */
export { verifyFindings as verifyFindingsForTest, verifyDirection as verifyDirectionForTest };
