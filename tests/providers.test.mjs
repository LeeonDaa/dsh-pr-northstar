import test from 'node:test'
import assert from 'node:assert/strict'
import { GitHubProvider } from '../lib/providers/github.js'
import { GitCodeProvider } from '../lib/providers/gitcode.js'
import { HttpError } from '../lib/http.js'

function jsonResponse(body, options = {}) {
  return new Response(JSON.stringify(body), {
    status: options.status ?? 200,
    headers: {
      'content-type': 'application/json',
      ...(options.headers ?? {}),
    },
  })
}

const githubPull = {
  number: 9,
  title: 'Add cache',
  body: 'Caches lookups.',
  user: { login: 'author' },
  author_association: 'MEMBER',
  draft: false,
  labels: [{ name: 'performance' }],
  base: { ref: 'main', sha: 'base-sha' },
  head: { ref: 'cache', sha: 'head-sha' },
  state: 'open',
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-02T00:00:00Z',
  additions: 12,
  deletions: 3,
  changed_files: 2,
  html_url: 'https://github.com/acme/widget/pull/9',
}

test('GitHub listOpenPulls follows Link pagination and maps fields', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    if (String(url).includes('page=2')) {
      return jsonResponse([{ ...githubPull, number: 10, title: 'Second page' }])
    }
    return jsonResponse([githubPull], {
      headers: { link: '<https://api.github.com/repos/acme/widget/pulls?page=2>; rel="next"' },
    })
  }
  const provider = new GitHubProvider({ token: 'secret-token', fetchImpl })
  const pulls = await provider.listOpenPulls({ provider: 'github', owner: 'acme', repo: 'widget' }, new AbortController().signal)
  assert.equal(pulls.length, 2)
  assert.equal(pulls[0].number, 9)
  assert.equal(pulls[0].authorAssociation, 'MEMBER')
  assert.deepEqual(pulls[0].labels, ['performance'])
  assert.equal(pulls[1].number, 10)
  assert.equal(calls.length, 2)
})

test('GitHub maps files, repository metadata, and comments', async () => {
  const fetchImpl = async (url) => {
    const path = new URL(String(url)).pathname
    if (path.endsWith('/files')) {
      return jsonResponse([{
        filename: 'src/cache.ts',
        status: 'modified',
        additions: 2,
        deletions: 1,
        changes: 3,
        patch: '@@ -1 +1 @@\n-old\n+new',
      }])
    }
    if (path.endsWith('/readme')) {
      return jsonResponse({ path: 'README.md', content: Buffer.from('# Widget').toString('base64'), encoding: 'base64', html_url: 'https://github.com/acme/widget#readme' })
    }
    if (path.endsWith('/repos/acme/widget')) {
      return jsonResponse({
        owner: { login: 'acme' }, name: 'widget', full_name: 'acme/widget', description: 'Queue',
        default_branch: 'main', stargazers_count: 5, forks_count: 1, open_issues_count: 2,
        topics: ['queue'], language: 'TypeScript', license: { name: 'MIT' }, html_url: 'https://github.com/acme/widget',
        created_at: '2024-01-01T00:00:00Z', pushed_at: '2026-01-01T00:00:00Z',
      })
    }
    if (path.endsWith('/issues/9/comments')) {
      return jsonResponse([{ id: 12, body: 'hello', user: { login: 'reviewer' }, created_at: '2026-11-01T00:00:00Z', html_url: 'https://github.com/acme/widget/pull/9#issuecomment-12' }])
    }
    return jsonResponse({})
  }
  const provider = new GitHubProvider({ token: 't', fetchImpl })
  const repo = { provider: 'github', owner: 'acme', repo: 'widget' }
  const ref = { ...repo, number: 9 }
  const files = await provider.listFiles(ref, new AbortController().signal)
  assert.equal(files[0].patch, '@@ -1 +1 @@\n-old\n+new')
  const info = await provider.getRepository(repo, new AbortController().signal)
  assert.equal(info.fullName, 'acme/widget')
  assert.equal(info.topics[0], 'queue')
  assert.equal(info.license, 'MIT')
  const readme = await provider.getReadme(repo, new AbortController().signal)
  assert.equal(readme.text, '# Widget')
  const comments = await provider.listComments(ref, new AbortController().signal)
  assert.equal(comments[0].author, 'reviewer')
})

test('GitHub createComment sends the body and does not leak the token in errors', async () => {
  const requests = []
  const provider = new GitHubProvider({
    token: 'super-secret-token',
    fetchImpl: async (url, init) => {
      requests.push({ url, init })
      if (init.method === 'POST') {
        return jsonResponse({ id: 44, html_url: 'https://github.com/acme/widget/pull/9#issuecomment-44' })
      }
      return jsonResponse({ message: 'bad credentials' }, { status: 401 })
    },
  })
  const ref = { provider: 'github', owner: 'acme', repo: 'widget', number: 9 }
  const created = await provider.createComment(ref, 'body', new AbortController().signal)
  assert.equal(created.id, '44')
  const init = requests[0].init
  assert.equal(init.headers.Authorization, 'Bearer super-secret-token')
  assert.equal(JSON.parse(init.body).body, 'body')
  const failing = new GitHubProvider({
    token: 'super-secret-token',
    fetchImpl: async () => jsonResponse({ message: 'bad credentials' }, { status: 401 }),
  })
  await assert.rejects(
    () => failing.listOpenPulls({ provider: 'github', owner: 'acme', repo: 'widget' }, new AbortController().signal),
    (error) => error instanceof HttpError && !error.message.includes('super-secret-token'),
  )
})

const gitcodePull = {
  number: 4,
  iid: 4,
  state: 'open',
  title: 'Add plugin hook',
  body: 'Adds a hook.',
  created_at: '2026-11-01T00:00:00+08:00',
  updated_at: '2026-11-02T00:00:00+08:00',
  draft: false,
  merged_at: null,
  user: { login: 'author' },
  labels: [{ name: 'feature' }],
  head: { ref: 'hook', sha: 'head-sha', label: 'hook' },
  base: { ref: 'main', sha: 'base-sha', label: 'main' },
  source_branch: 'hook',
  target_branch: 'main',
  added_lines: 4,
  removed_lines: 1,
  html_url: 'https://gitcode.com/group/sub/project/merge_requests/4',
}

test('GitCode maps pulls, files, and namespace-encoded paths', async () => {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    const path = new URL(String(url)).pathname
    if (path.endsWith('/pulls')) {
      return jsonResponse([gitcodePull], { headers: { total_page: '1', total_count: '1' } })
    }
    if (path.endsWith('/pulls/4/files')) {
      return jsonResponse([{
        filename: 'src/hook.ts',
        additions: 4,
        deletions: 1,
        patch: { diff: '@@ -1 +1 @@\n-old\n+new', new_file: false, renamed_file: false, deleted_file: false, added_lines: 4, removed_lines: 1 },
      }])
    }
    if (path.endsWith('/pulls/4/comments')) {
      return jsonResponse([{ id: 8, body: 'note', comment_type: 'pr_comment', user: { login: 'reviewer' }, created_at: '2026-11-01T00:00:00+08:00' }], { headers: { total_page: '1' } })
    }
    return jsonResponse({})
  }
  const provider = new GitCodeProvider({ token: 'gitcode-token', fetchImpl })
  const repo = { provider: 'gitcode', owner: 'group/sub', repo: 'project' }
  const pulls = await provider.listOpenPulls(repo, new AbortController().signal)
  assert.equal(pulls[0].number, 4)
  assert.equal(pulls[0].baseSha, 'base-sha')
  assert.equal(pulls[0].author, 'author')
  assert.ok(calls[0].includes('group%2Fsub'))
  const ref = { ...repo, number: 4 }
  const files = await provider.listFiles(ref, new AbortController().signal)
  assert.match(files[0].patch, /\+new/)
  assert.equal(files[0].status, 'modified')
  const comments = await provider.listComments(ref, new AbortController().signal)
  assert.equal(comments[0].id, '8')
})

test('GitCode create and update comments use the documented paths', async () => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ url: String(url), init })
    return jsonResponse({ id: 'abc123', body: 'ok' })
  }
  const provider = new GitCodeProvider({ token: 'gitcode-token', fetchImpl })
  const ref = { provider: 'gitcode', owner: 'acme', repo: 'widget', number: 4 }
  const created = await provider.createComment(ref, 'review body', new AbortController().signal)
  assert.equal(created.id, 'abc123')
  assert.match(created.url, /merge_requests\/4#note_abc123/)
  await provider.updateComment(ref, 'abc123', 'updated', new AbortController().signal)
  assert.equal(requests[0].init.method, 'POST')
  assert.equal(requests[1].init.method, 'PATCH')
  assert.ok(requests[1].url.endsWith('/pulls/comments/abc123'))
})
