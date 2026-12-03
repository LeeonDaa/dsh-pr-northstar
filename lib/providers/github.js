/**
 * GitHub REST adapter.
 *
 * The adapter maps GitHub's JSON into the provider-neutral vocabulary used by
 * the review pipeline. It follows Link-header pagination and never assumes
 * that optional fields (patches, additions, labels) are present.
 */
import { HttpClient, nextLink } from '../http.js';
import { firstString, isRecord, numberOr, recordAt, safeIsoDate, take, } from '../util.js';
const DEFAULT_BASE = 'https://api.github.com';
function userLogin(value) {
    if (isRecord(value) && typeof value.login === 'string')
        return value.login;
    return '';
}
function labelsOf(value) {
    if (!Array.isArray(value))
        return [];
    return value
        .map((entry) => (typeof entry === 'string' ? entry : isRecord(entry) && typeof entry.name === 'string' ? entry.name : ''))
        .filter((entry) => entry !== '');
}
function mapPull(raw) {
    const value = isRecord(raw) ? raw : {};
    const head = recordAt(value, 'head') ?? {};
    const base = recordAt(value, 'base') ?? {};
    return {
        number: numberOr(value.number, 0),
        title: firstString(value.title),
        body: firstString(value.body),
        author: userLogin(value.user),
        authorAssociation: firstString(value.author_association) || undefined,
        draft: value.draft === true,
        labels: labelsOf(value.labels),
        baseRef: firstString(base.ref),
        baseSha: firstString(base.sha),
        headRef: firstString(head.ref),
        headSha: firstString(head.sha),
        state: firstString(value.state),
        createdAt: safeIsoDate(value.created_at),
        updatedAt: safeIsoDate(value.updated_at),
        additions: numberOr(value.additions, 0),
        deletions: numberOr(value.deletions, 0),
        changedFiles: numberOr(value.changed_files, 0),
        url: firstString(value.html_url, value.url),
    };
}
function mapPullSummary(raw) {
    const value = isRecord(raw) ? raw : {};
    const mergedAt = firstString(value.merged_at);
    return {
        number: numberOr(value.number, 0),
        title: firstString(value.title),
        author: userLogin(value.user),
        labels: labelsOf(value.labels),
        state: firstString(value.state),
        createdAt: safeIsoDate(value.created_at),
        ...(mergedAt === '' ? {} : { mergedAt: safeIsoDate(mergedAt) }),
        url: firstString(value.html_url, value.url),
    };
}
function mapFile(raw) {
    const value = isRecord(raw) ? raw : {};
    const patch = typeof value.patch === 'string' && value.patch !== '' ? value.patch : undefined;
    return {
        filename: firstString(value.filename),
        ...(typeof value.previous_filename === 'string' ? { previousFilename: value.previous_filename } : {}),
        status: firstString(value.status),
        additions: numberOr(value.additions, 0),
        deletions: numberOr(value.deletions, 0),
        changes: numberOr(value.changes, 0),
        ...(patch === undefined ? {} : { patch }),
    };
}
function mapComment(raw) {
    const value = isRecord(raw) ? raw : {};
    return {
        id: String(value.id ?? ''),
        body: firstString(value.body),
        author: userLogin(value.user),
        createdAt: safeIsoDate(value.created_at),
        ...(typeof value.html_url === 'string' ? { url: value.html_url } : {}),
    };
}
function mapRepo(raw) {
    const value = isRecord(raw) ? raw : {};
    const license = isRecord(value.license) ? firstString(value.license.name, value.license.spdx_id) : firstString(value.license);
    const owner = recordAt(value, 'owner') ?? {};
    return {
        owner: firstString(owner.login),
        repo: firstString(value.name),
        fullName: firstString(value.full_name, `${firstString(owner.login)}/${firstString(value.name)}`),
        description: firstString(value.description),
        defaultBranch: firstString(value.default_branch, 'main'),
        stars: numberOr(value.stargazers_count, 0),
        forks: numberOr(value.forks_count, 0),
        openIssues: numberOr(value.open_issues_count, 0),
        topics: Array.isArray(value.topics) ? value.topics.filter((topic) => typeof topic === 'string') : [],
        language: firstString(value.language),
        license,
        url: firstString(value.html_url),
        createdAt: safeIsoDate(value.created_at),
        pushedAt: safeIsoDate(value.pushed_at, safeIsoDate(value.updated_at)),
    };
}
function mapIssue(raw) {
    const value = isRecord(raw) ? raw : {};
    return {
        number: numberOr(value.number, 0),
        title: firstString(value.title),
        author: userLogin(value.user),
        labels: labelsOf(value.labels),
        state: firstString(value.state),
        comments: numberOr(value.comments, 0),
        createdAt: safeIsoDate(value.created_at),
        updatedAt: safeIsoDate(value.updated_at),
        url: firstString(value.html_url, value.url),
    };
}
function mapCommit(raw) {
    const value = isRecord(raw) ? raw : {};
    const commit = recordAt(value, 'commit') ?? {};
    const author = recordAt(commit, 'author') ?? {};
    return {
        sha: firstString(value.sha),
        message: firstString(commit.message),
        author: firstString(author.name, userLogin(value.author)),
        date: safeIsoDate(author.date),
    };
}
function mapRelease(raw) {
    const value = isRecord(raw) ? raw : {};
    return {
        tag: firstString(value.tag_name),
        name: firstString(value.name, value.tag_name),
        publishedAt: safeIsoDate(value.published_at, safeIsoDate(value.created_at)),
        body: firstString(value.body),
        url: firstString(value.html_url, value.url),
    };
}
/** GitHub REST implementation of {@link PullProvider}. */
export class GitHubProvider {
    id = 'github';
    apiBase;
    #http;
    #defaultBranches = new Map();
    /**
     * @param options - token and optional transport overrides.
     */
    constructor(options) {
        this.apiBase = (options.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '');
        this.#http = new HttpClient({
            baseUrl: this.apiBase,
            token: options.token,
            ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
            ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
            ...(options.logger === undefined ? {} : { logger: options.logger }),
        });
    }
    #headers(accept) {
        return {
            Accept: accept ?? 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
        };
    }
    #repoPath(repo) {
        return `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`;
    }
    async #collectPages(path, maxPages, signal, map) {
        const result = [];
        let next = path;
        let page = 0;
        while (next !== undefined && page < maxPages) {
            const response = await this.#http.json(next, { headers: this.#headers(), signal });
            if (!Array.isArray(response.data)) {
                throw new Error(`expected an array from ${path}`);
            }
            result.push(...response.data.map(map));
            next = nextLink(response.headers);
            page += 1;
        }
        return result;
    }
    async listOpenPulls(repo, signal) {
        const path = `${this.#repoPath(repo)}/pulls?state=open&sort=updated&direction=desc&per_page=100`;
        return (await this.#collectPages(path, 5, signal, mapPull))
            .filter((pull) => pull.number > 0);
    }
    async getPull(ref, signal) {
        const response = await this.#http.json(`${this.#repoPath(ref)}/pulls/${ref.number}`, { headers: this.#headers(), signal });
        return mapPull(response.data);
    }
    async listFiles(ref, signal) {
        const path = `${this.#repoPath(ref)}/pulls/${ref.number}/files?per_page=100`;
        return this.#collectPages(path, 10, signal, mapFile);
    }
    async listComments(ref, signal) {
        const path = `${this.#repoPath(ref)}/issues/${ref.number}/comments?per_page=100`;
        return this.#collectPages(path, 5, signal, mapComment);
    }
    async createComment(ref, body, signal) {
        const response = await this.#http.json(`${this.#repoPath(ref)}/issues/${ref.number}/comments`, { method: 'POST', body: { body }, headers: this.#headers(), signal });
        const value = isRecord(response.data) ? response.data : {};
        return { id: String(value.id ?? ''), url: firstString(value.html_url, value.url) };
    }
    async updateComment(ref, commentId, body, signal) {
        const response = await this.#http.json(`${this.#repoPath(ref)}/issues/comments/${encodeURIComponent(commentId)}`, { method: 'PATCH', body: { body }, headers: this.#headers(), signal });
        const value = isRecord(response.data) ? response.data : {};
        return { id: String(value.id ?? commentId), url: firstString(value.html_url, value.url) };
    }
    async deleteComment(ref, commentId, signal) {
        await this.#http.json(`${this.#repoPath(ref)}/issues/comments/${encodeURIComponent(commentId)}`, { method: 'DELETE', headers: this.#headers(), signal, allowNotFound: true });
    }
    async getViewer(signal) {
        const response = await this.#http.json('/user', { headers: this.#headers(), signal });
        return { login: userLogin(response.data) };
    }
    async getRepository(repo, signal) {
        const response = await this.#http.json(this.#repoPath(repo), { headers: this.#headers(), signal });
        const info = mapRepo(response.data);
        this.#defaultBranches.set(`${repo.provider}:${repo.owner}/${repo.repo}`, info.defaultBranch);
        return info;
    }
    async getReadme(repo, signal) {
        const response = await this.#http.json(`${this.#repoPath(repo)}/readme`, { headers: this.#headers(), signal, allowNotFound: true });
        if (response.status === 404 || !isRecord(response.data))
            return undefined;
        const value = response.data;
        let text = '';
        if (typeof value.content === 'string') {
            text = value.encoding === 'base64'
                ? Buffer.from(value.content.replace(/\n/g, ''), 'base64').toString('utf8')
                : value.content;
        }
        if (text === '')
            return undefined;
        return {
            path: firstString(value.path, 'README.md'),
            text,
            url: firstString(value.html_url, value.url),
        };
    }
    async listTree(repo, signal) {
        const key = `${repo.provider}:${repo.owner}/${repo.repo}`;
        let branch = this.#defaultBranches.get(key);
        if (branch === undefined) {
            const info = await this.getRepository(repo, signal);
            branch = info.defaultBranch;
        }
        const response = await this.#http.json(`${this.#repoPath(repo)}/git/trees/${encodeURIComponent(branch)}?recursive=1`, { headers: this.#headers(), signal, allowNotFound: true });
        if (response.status === 404 || !isRecord(response.data))
            return [];
        const tree = Array.isArray(response.data.tree) ? response.data.tree : [];
        return tree.slice(0, 20_000).map((entry) => {
            const value = isRecord(entry) ? entry : {};
            return {
                path: firstString(value.path),
                type: firstString(value.type),
                ...(typeof value.size === 'number' ? { size: value.size } : {}),
            };
        });
    }
    async getFile(repo, path, ref, signal) {
        const encodedPath = path.split('/').map((part) => encodeURIComponent(part)).join('/');
        const response = await this.#http.json(`${this.#repoPath(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(ref)}`, { headers: this.#headers(), signal, allowNotFound: true });
        if (response.status === 404 || !isRecord(response.data))
            return undefined;
        const value = response.data;
        if (value.type !== 'file' || typeof value.content !== 'string')
            return undefined;
        return value.encoding === 'base64'
            ? Buffer.from(value.content.replace(/\n/g, ''), 'base64').toString('utf8')
            : value.content;
    }
    async listReleases(repo, signal) {
        const response = await this.#http.json(`${this.#repoPath(repo)}/releases?per_page=5`, { headers: this.#headers(), signal, allowNotFound: true });
        if (response.status === 404 || !Array.isArray(response.data))
            return [];
        return response.data.map(mapRelease);
    }
    async listMergedPulls(repo, limit, signal) {
        const response = await this.#http.json(`${this.#repoPath(repo)}/pulls?state=closed&sort=updated&direction=desc&per_page=50`, { headers: this.#headers(), signal });
        if (!Array.isArray(response.data))
            return [];
        return response.data.map(mapPullSummary).filter((pull) => pull.mergedAt !== undefined).slice(0, limit);
    }
    async listOpenIssues(repo, limit, signal) {
        const response = await this.#http.json(`${this.#repoPath(repo)}/issues?state=open&sort=updated&direction=desc&per_page=${Math.min(100, Math.max(1, limit))}`, { headers: this.#headers(), signal });
        if (!Array.isArray(response.data))
            return [];
        return response.data
            .filter((entry) => !isRecord(entry) || entry.pull_request === undefined)
            .map(mapIssue)
            .slice(0, limit);
    }
    async listCommits(repo, limit, signal) {
        const response = await this.#http.json(`${this.#repoPath(repo)}/commits?per_page=${Math.min(100, Math.max(1, limit))}`, { headers: this.#headers(), signal });
        if (!Array.isArray(response.data))
            return [];
        return take(response.data.map(mapCommit), limit);
    }
    async searchRelated(repo, query, signal) {
        const terms = query
            .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
            .split(/\s+/)
            .filter((term) => term.length >= 3)
            .slice(0, 6)
            .join(' ');
        if (terms === '')
            return [];
        const search = `/search/issues?q=${encodeURIComponent(`repo:${repo.owner}/${repo.repo} ${terms}`)}&per_page=8`;
        const response = await this.#http.json(search, { headers: this.#headers(), signal, allowNotFound: true });
        if (response.status === 404 || !isRecord(response.data) || !Array.isArray(response.data.items))
            return [];
        return response.data.items.map((entry) => {
            const value = isRecord(entry) ? entry : {};
            const kind = isRecord(value.pull_request) ? 'pull' : 'issue';
            return {
                kind,
                number: numberOr(value.number, 0),
                title: firstString(value.title),
                state: firstString(value.state),
                url: firstString(value.html_url, value.url),
            };
        }).filter((entry) => entry.number > 0);
    }
}
