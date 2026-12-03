/**
 * Shared data model for PR Northstar.
 *
 * The module contains types only. Runtime code lives in the sibling modules so
 * that the provider adapters, the review engine, and the state store share one
 * vocabulary without importing each other.
 */
/** Hosting provider supported by this plugin. */
export type ProviderId = 'github' | 'gitcode';
/** Identity of a repository on one hosting provider. */
export interface RepoIdentity {
    readonly provider: ProviderId;
    readonly owner: string;
    readonly repo: string;
}
/** Fully qualified identity of one pull request. */
export interface PullRef extends RepoIdentity {
    readonly number: number;
}
/** Pull request metadata used by the review pipeline. */
export interface PullRequest {
    readonly number: number;
    readonly title: string;
    readonly body: string;
    readonly author: string;
    readonly authorAssociation?: string;
    readonly draft: boolean;
    readonly labels: readonly string[];
    readonly baseRef: string;
    readonly baseSha: string;
    readonly headRef: string;
    readonly headSha: string;
    readonly state: string;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly additions: number;
    readonly deletions: number;
    readonly changedFiles: number;
    readonly url: string;
}
/** One changed file in a pull request. */
export interface PullFile {
    readonly filename: string;
    readonly previousFilename?: string;
    readonly status: string;
    readonly additions: number;
    readonly deletions: number;
    readonly changes: number;
    /** Unified-diff hunk text without the `diff --git` headers; absent for binary files. */
    readonly patch?: string;
}
/** A public comment on the pull request conversation. */
export interface DiscussionComment {
    readonly id: string;
    readonly body: string;
    readonly author: string;
    readonly createdAt: string;
    readonly url?: string;
}
/** Reference returned after creating or updating a comment. */
export interface CommentRef {
    readonly id: string;
    readonly url: string;
}
/** Repository-level facts used to reason about direction. */
export interface RepositoryInfo {
    readonly owner: string;
    readonly repo: string;
    readonly fullName: string;
    readonly description: string;
    readonly defaultBranch: string;
    readonly stars: number;
    readonly forks: number;
    readonly openIssues: number;
    readonly topics: readonly string[];
    readonly language: string;
    readonly license: string;
    readonly url: string;
    readonly createdAt: string;
    readonly pushedAt: string;
}
/** One text document fetched from the repository. */
export interface RepoDoc {
    readonly path: string;
    readonly text: string;
    readonly url: string;
}
/** One release entry. */
export interface ReleaseSummary {
    readonly tag: string;
    readonly name: string;
    readonly publishedAt: string;
    readonly body: string;
    readonly url: string;
}
/** One entry in a repository tree listing. */
export interface TreeEntry {
    readonly path: string;
    readonly type: string;
    readonly size?: number;
}
/** Condensed pull request entry used for history and duplicate checks. */
export interface PullSummary {
    readonly number: number;
    readonly title: string;
    readonly author: string;
    readonly labels: readonly string[];
    readonly state: string;
    readonly createdAt: string;
    readonly mergedAt?: string;
    readonly url: string;
}
/** Condensed issue entry used for direction and duplicate checks. */
export interface IssueSummary {
    readonly number: number;
    readonly title: string;
    readonly author: string;
    readonly labels: readonly string[];
    readonly state: string;
    readonly comments: number;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly url: string;
}
/** One commit entry. */
export interface CommitSummary {
    readonly sha: string;
    readonly message: string;
    readonly author: string;
    readonly date: string;
}
/** Result of a keyword search for related work. */
export interface RelatedItem {
    readonly kind: 'pull' | 'issue';
    readonly number: number;
    readonly title: string;
    readonly state: string;
    readonly url: string;
}
/** Everything the direction pass knows about the repository. */
export interface Dossier {
    readonly repository: RepositoryInfo;
    readonly readme?: RepoDoc;
    readonly docs: readonly RepoDoc[];
    readonly releases: readonly ReleaseSummary[];
    readonly mergedPulls: readonly PullSummary[];
    readonly openIssues: readonly IssueSummary[];
    readonly commits: readonly CommitSummary[];
    readonly revertedPulls: readonly PullSummary[];
    readonly related?: readonly RelatedItem[];
    readonly brief?: RepoBrief;
    readonly fetchedAt: string;
    readonly headSha: string;
    readonly truncated: boolean;
}
/** Cached, model-written synthesis of the repository's trajectory. */
export interface RepoBrief {
    readonly text: string;
    readonly generatedAt: string;
    readonly headSha: string;
}
/** A diff bundle that fits the configured character budget. */
export interface DiffBundle {
    readonly files: readonly PullFile[];
    readonly included: readonly PullFile[];
    readonly skipped: readonly {
        readonly path: string;
        readonly reason: string;
    }[];
    readonly totalFiles: number;
    readonly totalChars: number;
    readonly truncated: boolean;
}
/** A model finding after deterministic evidence verification. */
export interface Finding {
    readonly severity: Severity;
    readonly category: Category;
    readonly confidence: number;
    readonly path: string;
    readonly line?: number;
    readonly quote: string;
    readonly claim: string;
    readonly impact: string;
    readonly suggestion?: string;
    readonly fingerprint: string;
}
/** A direction claim backed by a quoted source. */
export interface DirectionSignal {
    readonly kind: 'roadmap' | 'docs' | 'release' | 'history' | 'issue' | 'policy';
    readonly claim: string;
    readonly quote: string;
    readonly source: string;
    readonly url?: string;
}
/** Result of the direction pass. */
export interface DirectionAssessment {
    readonly verdict: 'aligned' | 'neutral' | 'misaligned' | 'insufficient_context';
    readonly summary: string;
    readonly signals: readonly DirectionSignal[];
    readonly questions: readonly string[];
    readonly maintenanceCost: 'low' | 'medium' | 'high';
    readonly brief?: string;
}
/** Severity vocabulary shared by prompts, rendering, and config. */
export type Severity = 'blocker' | 'major' | 'minor' | 'nit';
/** Finding category vocabulary shared by prompts, rendering, and config. */
export type Category = 'correctness' | 'security' | 'data' | 'api' | 'performance' | 'tests' | 'docs' | 'policy' | 'direction' | 'duplication' | 'maintainability';
/** Review verdict shown in the comment and tool result. */
export type ReviewVerdict = 'no_concerns' | 'needs_review' | 'changes_required' | 'insufficient_context';
/** Coverage facts attached to every review. */
export interface Coverage {
    readonly filesTotal: number;
    readonly filesReviewed: number;
    readonly filesSkipped: number;
    readonly diffChars: number;
    readonly truncated: boolean;
    readonly notes: readonly string[];
}
/** One completed review. */
export interface ReviewOutcome {
    readonly pull: PullRequest;
    readonly headSha: string;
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
    readonly markdown: string;
    readonly model: string;
    readonly startedAt: string;
    readonly finishedAt: string;
    readonly usage: TokenUsageTotal;
    readonly posted?: CommentRef;
    readonly dryRun: boolean;
    readonly trigger: ReviewTrigger;
}
/** Why a review ran. */
export type ReviewTrigger = 'auto-open' | 'auto-update' | 'manual';
/** Aggregated token usage across the model passes. */
export interface TokenUsageTotal {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly calls: number;
}
/** Resolved per-repository settings. */
export interface RepositoryConfig {
    readonly id: string;
    readonly provider: ProviderId;
    readonly owner: string;
    readonly repo: string;
    readonly tokenEnv: string;
    readonly tokenFile?: string;
    readonly baseUrl?: string;
    readonly enabled: boolean;
    readonly language: LanguageSetting;
    readonly autoReview: AutoReviewSettings;
    readonly features: FeatureSettings;
    readonly review: ReviewSettings;
    readonly repoConfigPath: string;
}
/** Language used for the generated review. */
export type LanguageSetting = 'auto' | 'en' | 'zh';
/** Feature switches resolved from global defaults and per-repository overrides. */
export interface FeatureSettings {
    /** Run the code-level review pass. */
    readonly code: boolean;
    /** Run the repository-direction pass. */
    readonly direction: boolean;
    /** Reuse the cached repository brief between reviews. */
    readonly memory: boolean;
    /** Ask the code pass to include security findings. */
    readonly security: boolean;
    /** Ask the code pass to include test-adequacy findings. */
    readonly tests: boolean;
    /** Publish coverage and truncation notes in the comment. */
    readonly coverage: boolean;
}
/** Automatic review settings. */
export interface AutoReviewSettings {
    readonly enabled: boolean;
    readonly intervalSeconds: number;
    readonly reviewExistingOnStart: boolean;
    readonly comment: boolean;
    readonly dryRun: boolean;
    readonly perPrLimit: number;
    readonly perDayLimit: number;
    readonly skipDrafts: boolean;
    readonly skipLabels: readonly string[];
    readonly requireLabels: readonly string[];
}
/** Review quality and budget settings. */
export interface ReviewSettings {
    readonly maxFindings: number;
    readonly minConfidence: number;
    readonly minimumSeverity: Severity;
    readonly maxFiles: number;
    readonly maxDiffChars: number;
    readonly maxFilePatchChars: number;
    readonly maxDossierChars: number;
    readonly ignorePaths: readonly string[];
    readonly quietWhenClean: boolean;
    readonly timeoutSeconds: number;
    readonly retryInvalidJson: boolean;
}
/** Fully resolved plugin configuration. */
export interface NorthstarConfig {
    readonly model: {
        readonly provider: string;
        readonly model: string;
        readonly reasoningEffort?: string;
        readonly temperature: number;
        readonly maxTokens: number;
    };
    readonly language: LanguageSetting;
    readonly autoReview: AutoReviewSettings;
    readonly features: FeatureSettings;
    readonly review: ReviewSettings;
    readonly stateDir: string;
    readonly logLevel: LogLevel;
    readonly repositories: readonly RepositoryConfig[];
}
/** Plugin log verbosity. */
export type LogLevel = 'silent' | 'error' | 'warn' | 'info' | 'debug';
/** Structural logger accepted from the Cordis context. */
export interface Logger {
    debug(...args: unknown[]): void;
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
}
/** Minimal tool schema accepted by the DSH tool registry. */
export interface ToolSchemaDefinition {
    readonly name: string;
    readonly description: string;
    readonly parameters: Record<string, unknown>;
}
/** Canonical tool output declaration accepted by the DSH tool registry. */
export interface ToolOutput {
    readonly schema: Record<string, unknown>;
    render(args: unknown, value: unknown): readonly ContentTextBlock[];
}
/** One text content block in a tool result. */
export interface ContentTextBlock {
    readonly type: 'text';
    readonly text: string;
}
/** Minimal tool definition accepted by the DSH tool registry. */
export interface ToolDefinition extends ToolSchemaDefinition {
    readonly output: ToolOutput;
    execute(args: unknown, exec: {
        readonly signal: AbortSignal;
    }): Promise<unknown>;
    readonly isConcurrencySafe?: (args: unknown) => boolean;
}
/** The subset of the DSH tool registry this plugin uses. */
export interface ToolRegistry {
    register(definition: ToolDefinition): () => void;
}
/** The subset of the DSH model-call service this plugin uses. */
export interface ModelService {
    stream(options: ModelRequest): AsyncIterable<ModelChunk>;
}
/** One request to the DSH model-call service. */
export interface ModelRequest {
    readonly provider: string;
    readonly model: string;
    readonly messages: readonly {
        readonly role: 'user' | 'assistant';
        readonly content: readonly {
            readonly type: 'text';
            readonly text: string;
        }[];
    }[];
    readonly system: string;
    readonly temperature?: number;
    readonly maxTokens?: number;
    readonly signal?: AbortSignal;
    readonly purpose?: string;
}
/** The model stream chunk subset consumed here. */
export type ModelChunk = {
    readonly type: 'text-delta';
    readonly text: string;
} | {
    readonly type: 'usage';
    readonly usage: {
        readonly inputTokens: number;
        readonly outputTokens: number;
    };
} | {
    readonly type: 'finish';
    readonly reason: FinishReason;
};
/** Terminal stream reasons. */
export type FinishReason = {
    readonly kind: 'stop';
} | {
    readonly kind: 'max-tokens';
} | {
    readonly kind: 'aborted';
    readonly failure?: {
        readonly message?: string;
        readonly code?: string;
    };
} | {
    readonly kind: 'error';
    readonly failure?: {
        readonly message?: string;
        readonly code?: string;
    };
};
/** The subset of the Cordis context this plugin uses. */
export interface PluginContext {
    readonly llm: ModelService;
    readonly tools: ToolRegistry;
    effect(execute: () => void | (() => void | Promise<void>) | Promise<void | (() => void | Promise<void>)>): () => void;
    logger?: ((name?: string) => Logger) & Partial<Logger>;
}
/** Provider adapter contract shared by GitHub and GitCode. */
export interface PullProvider {
    readonly id: ProviderId;
    readonly apiBase: string;
    listOpenPulls(repo: RepoIdentity, signal: AbortSignal): Promise<PullRequest[]>;
    getPull(ref: PullRef, signal: AbortSignal): Promise<PullRequest>;
    listFiles(ref: PullRef, signal: AbortSignal): Promise<PullFile[]>;
    listComments(ref: PullRef, signal: AbortSignal): Promise<DiscussionComment[]>;
    createComment(ref: PullRef, body: string, signal: AbortSignal): Promise<CommentRef>;
    updateComment(ref: PullRef, commentId: string, body: string, signal: AbortSignal): Promise<CommentRef>;
    deleteComment(ref: PullRef, commentId: string, signal: AbortSignal): Promise<void>;
    getViewer(signal: AbortSignal): Promise<{
        readonly login: string;
    }>;
    getRepository(repo: RepoIdentity, signal: AbortSignal): Promise<RepositoryInfo>;
    getReadme(repo: RepoIdentity, signal: AbortSignal): Promise<RepoDoc | undefined>;
    listTree(repo: RepoIdentity, signal: AbortSignal): Promise<readonly TreeEntry[]>;
    getFile(repo: RepoIdentity, path: string, ref: string, signal: AbortSignal): Promise<string | undefined>;
    listReleases(repo: RepoIdentity, signal: AbortSignal): Promise<readonly ReleaseSummary[]>;
    listMergedPulls(repo: RepoIdentity, limit: number, signal: AbortSignal): Promise<readonly PullSummary[]>;
    listOpenIssues(repo: RepoIdentity, limit: number, signal: AbortSignal): Promise<readonly IssueSummary[]>;
    listCommits(repo: RepoIdentity, limit: number, signal: AbortSignal): Promise<readonly CommitSummary[]>;
    searchRelated?(repo: RepoIdentity, query: string, signal: AbortSignal): Promise<readonly RelatedItem[]>;
}
