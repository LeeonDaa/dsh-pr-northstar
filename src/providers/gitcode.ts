/**
 * GitCode REST v5 adapter.
 *
 * GitCode's pull-request surface is GitLab-flavored: comments are flat notes
 * grouped by discussion, diffs live under `file.patch.diff`, pagination is
 * exposed through `total_page` headers, and reviews are approve-only. This
 * adapter maps those details into the same vocabulary as the GitHub adapter.
 */

import { HttpClient, totalPages, type FetchLike } from '../http.js'
import {
  firstString,
  isRecord,
  numberOr,
  recordAt,
  safeIsoDate,
  take,
} from '../util.js'
import type {
  CommentRef,
  CommitSummary,
  DiscussionComment,
  IssueSummary,
  PullFile,
  PullProvider,
  PullRef,
  PullRequest,
  PullSummary,
  RelatedItem,
  ReleaseSummary,
  RepoDoc,
  RepoIdentity,
  RepositoryInfo,
  TreeEntry,
} from '../types.js'

/** Construction options for the GitCode adapter. */
export interface GitCodeOptions {
  readonly token: string
  readonly baseUrl?: string
  readonly fetchImpl?: FetchLike
  readonly timeoutMs?: number
  readonly logger?: (level: 'debug' | 'warn', message: string) => void
  readonly webBaseUrl?: string
}

const DEFAULT_BASE = 'https://api.gitcode.com/api/v5'
const DEFAULT_WEB = 'https://gitcode.com'

function userLogin(value: unknown): string {
  if (isRecord(value) && typeof value.login === 'string') return value.login
  if (isRecord(value) && isRecord(value.user) && typeof value.user.login === 'string') return value.user.login
  return ''
}

function labelsOf(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value
    .map((entry) => (typeof entry === 'string' ? entry : isRecord(entry) && typeof entry.name === 'string' ? entry.name : ''))
    .filter((entry) => entry !== '')
}

function mapPull(raw: unknown): PullRequest {
  const value = isRecord(raw) ? raw : {}
  const head = recordAt(value, 'head') ?? {}
  const base = recordAt(value, 'base') ?? {}
  const diffRefs = recordAt(value, 'diff_refs') ?? {}
  return {
    number: numberOr(value.number, numberOr(value.iid, 0)),
    title: firstString(value.title),
    body: firstString(value.body, value.description),
    author: userLogin(value.user),
    draft: value.draft === true || value.work_in_progress === true,
    labels: labelsOf(value.labels),
    baseRef: firstString(base.ref, value.target_branch),
    baseSha: firstString(base.sha, diffRefs.base_sha),
    headRef: firstString(head.ref, value.source_branch),
    headSha: firstString(head.sha, diffRefs.head_sha),
    state: firstString(value.state),
    createdAt: safeIsoDate(value.created_at),
    updatedAt: safeIsoDate(value.updated_at),
    additions: numberOr(value.added_lines, 0),
    deletions: numberOr(value.removed_lines, 0),
    changedFiles: numberOr(value.changed_files, 0),
    url: firstString(value.html_url, value.web_url, value.url),
  }
}

function mapPullSummary(raw: unknown): PullSummary {
  const value = isRecord(raw) ? raw : {}
  const mergedAt = firstString(value.merged_at)
  return {
    number: numberOr(value.number, numberOr(value.iid, 0)),
    title: firstString(value.title),
    author: userLogin(value.user),
    labels: labelsOf(value.labels),
    state: firstString(value.state),
    createdAt: safeIsoDate(value.created_at),
    ...(mergedAt === '' ? {} : { mergedAt: safeIsoDate(mergedAt) }),
    url: firstString(value.html_url, value.web_url, value.url),
  }
}

function fileStatus(patch: Record<string, unknown>): string {
  if (patch.new_file === true) return 'added'
  if (patch.deleted_file === true) return 'removed'
  if (patch.renamed_file === true) return 'renamed'
  return 'modified'
}

function mapFile(raw: unknown): PullFile {
  const value = isRecord(raw) ? raw : {}
  const patchValue = recordAt(value, 'patch') ?? {}
  const diff = typeof patchValue.diff === 'string' && patchValue.diff !== ''
    ? patchValue.diff
    : typeof value.patch === 'string' && value.patch !== ''
      ? value.patch
      : undefined
  const previous = firstString(patchValue.old_path)
  const filename = firstString(value.filename, patchValue.new_path)
  return {
    filename,
    ...(previous !== '' && previous !== filename ? { previousFilename: previous } : {}),
    status: firstString(value.status, fileStatus(patchValue)),
    additions: numberOr(value.additions, numberOr(patchValue.added_lines, 0)),
    deletions: numberOr(value.deletions, numberOr(patchValue.removed_lines, 0)),
    changes: numberOr(value.additions, 0) + numberOr(value.deletions, 0),
    ...(diff === undefined ? {} : { patch: diff }),
  }
}

function mapComment(raw: unknown): DiscussionComment {
  const value = isRecord(raw) ? raw : {}
  return {
    id: String(value.id ?? ''),
    body: firstString(value.body, value.note),
    author: userLogin(value.user),
    createdAt: safeIsoDate(value.created_at),
    ...(typeof value.html_url === 'string' ? { url: value.html_url } : {}),
  }
}

function mapRepo(raw: unknown, repo: RepoIdentity): RepositoryInfo {
  const value = isRecord(raw) ? raw : {}
  const namespace = recordAt(value, 'namespace') ?? {}
  const license = isRecord(value.license)
    ? firstString(value.license.name, value.license.nickname, value.license.key)
    : firstString(value.license)
  return {
    owner: firstString(namespace.path, value.owner_login, repo.owner),
    repo: firstString(value.path, value.name, repo.repo),
    fullName: firstString(value.full_name, `${repo.owner}/${repo.repo}`),
    description: firstString(value.description),
    defaultBranch: firstString(value.default_branch, 'main'),
    stars: numberOr(value.stargazers_count, 0),
    forks: numberOr(value.forks_count, 0),
    openIssues: numberOr(value.open_issues_count, 0),
    topics: [],
    language: '',
    license,
    url: firstString(value.web_url, value.html_url, `${DEFAULT_WEB}/${repo.owner}/${repo.repo}`),
    createdAt: safeIsoDate(value.created_at),
    pushedAt: safeIsoDate(value.updated_at),
  }
}

function mapIssue(raw: unknown): IssueSummary {
  const value = isRecord(raw) ? raw : {}
  return {
    number: numberOr(value.number, 0),
    title: firstString(value.title),
    author: userLogin(value.user),
    labels: labelsOf(value.labels),
    state: firstString(value.state, 'open'),
    comments: numberOr(value.comments, 0),
    createdAt: safeIsoDate(value.created_at),
    updatedAt: safeIsoDate(value.updated_at),
    url: firstString(value.html_url, value.web_url, value.url),
  }
}

function mapCommit(raw: unknown): CommitSummary {
  const value = isRecord(raw) ? raw : {}
  const commit = recordAt(value, 'commit') ?? {}
  const author = recordAt(commit, 'author') ?? {}
  return {
    sha: firstString(value.sha),
    message: firstString(commit.message),
    author: firstString(author.name, userLogin(value.author)),
    date: safeIsoDate(author.date),
  }
}

function mapRelease(raw: unknown): ReleaseSummary {
  const value = isRecord(raw) ? raw : {}
  return {
    tag: firstString(value.tag_name, value.tag),
    name: firstString(value.name, value.tag_name),
    publishedAt: safeIsoDate(value.created_at, safeIsoDate(value.published_at)),
    body: firstString(value.body),
    url: firstString(value.html_url, value.web_url, value.url),
  }
}

/** GitCode REST v5 implementation of {@link PullProvider}. */
export class GitCodeProvider implements PullProvider {
  readonly id = 'gitcode' as const
  readonly apiBase: string
  readonly #http: HttpClient
  readonly #webBase: string

  /**
   * @param options - token and optional transport overrides.
   */
  constructor(options: GitCodeOptions) {
    this.apiBase = (options.baseUrl ?? DEFAULT_BASE).replace(/\/+$/, '')
    this.#webBase = (options.webBaseUrl ?? DEFAULT_WEB).replace(/\/+$/, '')
    this.#http = new HttpClient({
      baseUrl: this.apiBase,
      token: options.token,
      ...(options.fetchImpl === undefined ? {} : { fetchImpl: options.fetchImpl }),
      ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
      ...(options.logger === undefined ? {} : { logger: options.logger }),
    })
  }

  #repoPath(repo: RepoIdentity): string {
    // GitCode namespaces can contain a slash; the API expects the owner as one
    // encoded path segment (e.g. gh_mirrors%2Fco).
    return `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}`
  }

  #pullUrl(ref: PullRef): string {
    return `${this.#webBase}/${ref.owner}/${ref.repo}/merge_requests/${ref.number}`
  }

  async #pages<T>(
    path: string,
    signal: AbortSignal,
    map: (value: unknown) => T,
    maxPages = 5,
  ): Promise<T[]> {
    const result: T[] = []
    for (let page = 1; page <= maxPages; page += 1) {
      const response = await this.#http.json<unknown>(path, {
        query: { page, per_page: 100 },
        signal,
      })
      if (!Array.isArray(response.data)) {
        throw new Error(`expected an array from ${path}`)
      }
      result.push(...response.data.map(map))
      if (response.data.length === 0 || page >= totalPages(response.headers)) break
    }
    return result
  }

  async listOpenPulls(repo: RepoIdentity, signal: AbortSignal): Promise<PullRequest[]> {
    const path = `${this.#repoPath(repo)}/pulls?state=open&sort=updated&direction=desc`
    const pulls = await this.#pages(path, signal, mapPull)
    return pulls.filter((pull) => pull.number > 0 && pull.state === 'open')
  }

  async getPull(ref: PullRef, signal: AbortSignal): Promise<PullRequest> {
    const response = await this.#http.json<unknown>(
      `${this.#repoPath(ref)}/pulls/${ref.number}`,
      { signal },
    )
    return mapPull(response.data)
  }

  async listFiles(ref: PullRef, signal: AbortSignal): Promise<PullFile[]> {
    const response = await this.#http.json<unknown>(
      `${this.#repoPath(ref)}/pulls/${ref.number}/files`,
      { signal },
    )
    if (!Array.isArray(response.data)) return []
    return response.data.map(mapFile)
  }

  async listComments(ref: PullRef, signal: AbortSignal): Promise<DiscussionComment[]> {
    return this.#pages(
      `${this.#repoPath(ref)}/pulls/${ref.number}/comments?comment_type=pr_comment`,
      signal,
      mapComment,
    )
  }

  async createComment(ref: PullRef, body: string, signal: AbortSignal): Promise<CommentRef> {
    const response = await this.#http.json<unknown>(
      `${this.#repoPath(ref)}/pulls/${ref.number}/comments`,
      { method: 'POST', body: { body }, signal },
    )
    const value = isRecord(response.data) ? response.data : {}
    const id = String(value.id ?? value.note_id ?? '')
    return {
      id,
      url: id === '' ? this.#pullUrl(ref) : `${this.#pullUrl(ref)}#note_${encodeURIComponent(id)}`,
    }
  }

  async updateComment(ref: PullRef, commentId: string, body: string, signal: AbortSignal): Promise<CommentRef> {
    await this.#http.json<unknown>(
      `${this.#repoPath(ref)}/pulls/comments/${encodeURIComponent(commentId)}`,
      { method: 'PATCH', body: { body }, signal },
    )
    return { id: commentId, url: `${this.#pullUrl(ref)}#note_${encodeURIComponent(commentId)}` }
  }

  async deleteComment(ref: PullRef, commentId: string, signal: AbortSignal): Promise<void> {
    await this.#http.json<unknown>(
      `${this.#repoPath(ref)}/pulls/comments/${encodeURIComponent(commentId)}`,
      { method: 'DELETE', signal, allowNotFound: true },
    )
  }

  async getViewer(signal: AbortSignal): Promise<{ readonly login: string }> {
    try {
      const response = await this.#http.json<unknown>('/user', { signal, allowNotFound: true })
      return { login: userLogin(response.data) }
    } catch (error) {
      if (signal.aborted) throw error
      // GitCode does not document a viewer endpoint; the sticky comment can
      // still be recovered from saved state.
      return { login: '' }
    }
  }

  async getRepository(repo: RepoIdentity, signal: AbortSignal): Promise<RepositoryInfo> {
    const response = await this.#http.json<unknown>(this.#repoPath(repo), { signal })
    const info = mapRepo(response.data, repo)
    let language = ''
    try {
      const languages = await this.#http.json<unknown>(`${this.#repoPath(repo)}/languages`, { signal })
      if (isRecord(languages.data)) {
        const entries = Object.entries(languages.data)
          .filter((entry): entry is [string, number] => typeof entry[1] === 'number')
          .sort((a, b) => b[1] - a[1])
        language = entries[0]?.[0] ?? ''
      }
    } catch {
      // The language summary is optional context, not a reason to fail a review.
    }
    return { ...info, language }
  }

  async getReadme(repo: RepoIdentity, signal: AbortSignal): Promise<RepoDoc | undefined> {
    for (const path of ['README.md', 'README.zh.md', 'README.rst', 'README']) {
      const text = await this.getFile(repo, path, '', signal)
      if (text !== undefined && text.trim() !== '') {
        return { path, text, url: `${this.#webBase}/${repo.owner}/${repo.repo}` }
      }
    }
    return undefined
  }

  async listTree(_repo: RepoIdentity, _signal: AbortSignal): Promise<readonly TreeEntry[]> {
    // GitCode's tree endpoint is not part of the documented PR surface. The
    // dossier fetches a bounded set of likely documentation paths instead.
    return []
  }

  async getFile(repo: RepoIdentity, path: string, ref: string, signal: AbortSignal): Promise<string | undefined> {
    const encodedPath = path.split('/').map((part) => encodeURIComponent(part)).join('/')
    const request = async (withRef: boolean): Promise<string | undefined> => {
      const response = await this.#http.json<unknown>(
        `${this.#repoPath(repo)}/contents/${encodedPath}`,
        {
          ...(withRef && ref !== '' ? { query: { ref } } : {}),
          signal,
          allowNotFound: true,
        },
      )
      if (response.status === 404 || !isRecord(response.data)) return undefined
      const value = response.data
      if (typeof value.content !== 'string' || value.encoding !== 'base64') return undefined
      return Buffer.from(value.content.replace(/\n/g, ''), 'base64').toString('utf8')
    }
    const withRef = ref === '' ? undefined : await request(true)
    return withRef ?? request(false)
  }

  async listReleases(repo: RepoIdentity, signal: AbortSignal): Promise<readonly ReleaseSummary[]> {
    const response = await this.#http.json<unknown>(
      `${this.#repoPath(repo)}/releases`,
      { query: { per_page: 5 }, signal, allowNotFound: true },
    )
    if (response.status === 404 || !Array.isArray(response.data)) return []
    return response.data.map(mapRelease)
  }

  async listMergedPulls(repo: RepoIdentity, limit: number, signal: AbortSignal): Promise<readonly PullSummary[]> {
    const response = await this.#http.json<unknown>(
      `${this.#repoPath(repo)}/pulls`,
      { query: { state: 'merged', sort: 'updated', direction: 'desc', per_page: Math.min(100, Math.max(1, limit)) }, signal },
    )
    if (!Array.isArray(response.data)) return []
    return response.data.map(mapPullSummary).slice(0, limit)
  }

  async listOpenIssues(repo: RepoIdentity, limit: number, signal: AbortSignal): Promise<readonly IssueSummary[]> {
    const response = await this.#http.json<unknown>(
      `${this.#repoPath(repo)}/issues`,
      { query: { state: 'open', per_page: Math.min(100, Math.max(1, limit)) }, signal },
    )
    if (!Array.isArray(response.data)) return []
    return take(response.data.map(mapIssue), limit)
  }

  async listCommits(repo: RepoIdentity, limit: number, signal: AbortSignal): Promise<readonly CommitSummary[]> {
    const response = await this.#http.json<unknown>(
      `${this.#repoPath(repo)}/commits`,
      { query: { per_page: Math.min(100, Math.max(1, limit)) }, signal },
    )
    if (!Array.isArray(response.data)) return []
    return take(response.data.map(mapCommit), limit)
  }

  async searchRelated(_repo: RepoIdentity, _query: string, _signal: AbortSignal): Promise<readonly RelatedItem[]> {
    return []
  }
}
