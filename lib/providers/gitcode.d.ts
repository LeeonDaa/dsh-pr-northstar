/**
 * GitCode REST v5 adapter.
 *
 * GitCode's pull-request surface is GitLab-flavored: comments are flat notes
 * grouped by discussion, diffs live under `file.patch.diff`, pagination is
 * exposed through `total_page` headers, and reviews are approve-only. This
 * adapter maps those details into the same vocabulary as the GitHub adapter.
 */
import { type FetchLike } from '../http.js';
import type { CommentRef, CommitSummary, DiscussionComment, IssueSummary, PullFile, PullProvider, PullRef, PullRequest, PullSummary, RelatedItem, ReleaseSummary, RepoDoc, RepoIdentity, RepositoryInfo, TreeEntry } from '../types.js';
/** Construction options for the GitCode adapter. */
export interface GitCodeOptions {
    readonly token: string;
    readonly baseUrl?: string;
    readonly fetchImpl?: FetchLike;
    readonly timeoutMs?: number;
    readonly logger?: (level: 'debug' | 'warn', message: string) => void;
    readonly webBaseUrl?: string;
}
/** GitCode REST v5 implementation of {@link PullProvider}. */
export declare class GitCodeProvider implements PullProvider {
    #private;
    readonly id: "gitcode";
    readonly apiBase: string;
    /**
     * @param options - token and optional transport overrides.
     */
    constructor(options: GitCodeOptions);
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
    listTree(_repo: RepoIdentity, _signal: AbortSignal): Promise<readonly TreeEntry[]>;
    getFile(repo: RepoIdentity, path: string, ref: string, signal: AbortSignal): Promise<string | undefined>;
    listReleases(repo: RepoIdentity, signal: AbortSignal): Promise<readonly ReleaseSummary[]>;
    listMergedPulls(repo: RepoIdentity, limit: number, signal: AbortSignal): Promise<readonly PullSummary[]>;
    listOpenIssues(repo: RepoIdentity, limit: number, signal: AbortSignal): Promise<readonly IssueSummary[]>;
    listCommits(repo: RepoIdentity, limit: number, signal: AbortSignal): Promise<readonly CommitSummary[]>;
    searchRelated(_repo: RepoIdentity, _query: string, _signal: AbortSignal): Promise<readonly RelatedItem[]>;
}
