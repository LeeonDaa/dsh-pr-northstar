/**
 * GitHub REST adapter.
 *
 * The adapter maps GitHub's JSON into the provider-neutral vocabulary used by
 * the review pipeline. It follows Link-header pagination and never assumes
 * that optional fields (patches, additions, labels) are present.
 */
import { type FetchLike } from '../http.js';
import type { CommentRef, CommitSummary, DiscussionComment, IssueSummary, PullFile, PullProvider, PullRef, PullRequest, PullSummary, RelatedItem, ReleaseSummary, RepoDoc, RepoIdentity, RepositoryInfo, TreeEntry } from '../types.js';
/** Construction options for the GitHub adapter. */
export interface GitHubOptions {
    readonly token: string;
    readonly baseUrl?: string;
    readonly fetchImpl?: FetchLike;
    readonly timeoutMs?: number;
    readonly logger?: (level: 'debug' | 'warn', message: string) => void;
}
/** GitHub REST implementation of {@link PullProvider}. */
export declare class GitHubProvider implements PullProvider {
    #private;
    readonly id: "github";
    readonly apiBase: string;
    /**
     * @param options - token and optional transport overrides.
     */
    constructor(options: GitHubOptions);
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
    searchRelated(repo: RepoIdentity, query: string, signal: AbortSignal): Promise<readonly RelatedItem[]>;
}
