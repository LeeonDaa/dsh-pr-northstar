/** Shared fixtures for PR Northstar tests. */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const HEAD_SHA = 'a'.repeat(40)
export const NEW_SHA = 'b'.repeat(40)

export const samplePull = {
  number: 7,
  title: 'Add retry budget to the queue worker',
  body: 'This keeps a failing job from retrying forever. It also documents the new cap.',
  author: 'contributor',
  authorAssociation: 'CONTRIBUTOR',
  draft: false,
  labels: ['enhancement'],
  baseRef: 'main',
  baseSha: 'c'.repeat(40),
  headRef: 'retry-budget',
  headSha: HEAD_SHA,
  state: 'open',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-02T00:00:00Z',
  additions: 2,
  deletions: 0,
  changedFiles: 1,
  url: 'https://github.com/acme/widget/pull/7',
}

export const sampleFiles = [
  {
    filename: 'src/queue.ts',
    status: 'modified',
    additions: 2,
    deletions: 0,
    changes: 2,
    patch: '@@ -10,3 +10,5 @@ export function run(items: string[]) {\n const value = items[0]\n+if (!value) return\n+await retry(value, { maxAttempts: 3 })\n return value\n',
  },
]

export const sampleRepo = {
  owner: 'acme',
  repo: 'widget',
  fullName: 'acme/widget',
  description: 'A small event queue.',
  defaultBranch: 'main',
  stars: 42,
  forks: 3,
  openIssues: 4,
  topics: ['queue'],
  language: 'TypeScript',
  license: 'MIT',
  url: 'https://github.com/acme/widget',
  createdAt: '2024-01-01T00:00:00Z',
  pushedAt: '2026-11-02T00:00:00Z',
}

export const sampleReadme = {
  path: 'README.md',
  text: 'Widget is a small event queue.\n\nWe are moving toward a plugin-first architecture and do not accept new database dependencies.\n',
  url: 'https://github.com/acme/widget/blob/main/README.md',
}

export const sampleDossier = {
  repository: sampleRepo,
  readme: sampleReadme,
  docs: [
    {
      path: 'docs/ROADMAP.md',
      text: 'The next milestone is a pluggable storage layer. In-process retries are explicitly out of scope until v3.\n',
      url: 'https://github.com/acme/widget/blob/main/docs/ROADMAP.md',
    },
  ],
  releases: [
    { tag: 'v2.1.0', name: 'v2.1.0', publishedAt: '2026-10-01T00:00:00Z', body: 'Queue metrics.', url: 'https://github.com/acme/widget/releases/tag/v2.1.0' },
  ],
  mergedPulls: [
    { number: 3, title: 'Add metrics endpoint', author: 'maintainer', labels: ['enhancement'], state: 'closed', createdAt: '2026-09-01T00:00:00Z', mergedAt: '2026-09-02T00:00:00Z', url: 'https://github.com/acme/widget/pull/3' },
    { number: 5, title: 'Revert "Add infinite retries"', author: 'maintainer', labels: ['revert'], state: 'closed', createdAt: '2026-09-20T00:00:00Z', mergedAt: '2026-09-21T00:00:00Z', url: 'https://github.com/acme/widget/pull/5' },
  ],
  openIssues: [
    { number: 1, title: 'Storage plugin API', author: 'maintainer', labels: ['roadmap'], state: 'open', comments: 5, createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', url: 'https://github.com/acme/widget/issues/1' },
  ],
  commits: [
    { sha: HEAD_SHA, message: 'Add retry budget', author: 'contributor', date: '2026-11-02T00:00:00Z' },
  ],
  revertedPulls: [
    { number: 5, title: 'Revert "Add infinite retries"', author: 'maintainer', labels: ['revert'], state: 'closed', createdAt: '2026-09-20T00:00:00Z', mergedAt: '2026-09-21T00:00:00Z', url: 'https://github.com/acme/widget/pull/5' },
  ],
  fetchedAt: '2026-11-02T00:00:00Z',
  headSha: HEAD_SHA,
  truncated: false,
}

export const codeAnswer = {
  summary: 'The retry budget is a reasonable change, but the guard uses a potentially undefined value.',
  risk: 'medium',
  review_effort_minutes: 10,
  findings: [
    {
      severity: 'major',
      category: 'correctness',
      confidence: 0.9,
      path: 'src/queue.ts',
      line: 99,
      quote: 'await retry(value, { maxAttempts: 3 })',
      claim: 'The retry budget is applied after the early return, so the guard path never gets a retry policy.',
      impact: 'A falsy first item exits before the retry policy is configured, leaving the worker without the budget for later items.',
      suggestion: 'Configure the retry budget before the early return, or move the guard after retry setup.',
    },
    {
      severity: 'nit',
      category: 'maintainability',
      confidence: 0.4,
      path: 'src/queue.ts',
      line: 10,
      quote: 'const value = items[0]',
      claim: 'The variable could be named better.',
      impact: 'No runtime effect.',
      suggestion: 'Rename it.',
    },
    {
      severity: 'major',
      category: 'correctness',
      confidence: 0.9,
      path: 'src/queue.ts',
      line: 11,
      quote: 'text that is not in the diff',
      claim: 'Invented issue.',
      impact: 'None.',
      suggestion: 'None.',
    },
  ],
}

export const directionAnswer = {
  verdict: 'misaligned',
  summary: 'The change adds in-process retries, while the roadmap says retries are out of scope until v3.',
  maintenance_cost: 'medium',
  signals: [
    {
      kind: 'roadmap',
      claim: 'The roadmap defers in-process retries to v3.',
      quote: 'In-process retries are explicitly out of scope until v3.',
      source: 'docs/ROADMAP.md',
      url: 'https://github.com/acme/widget/blob/main/docs/ROADMAP.md',
    },
    {
      kind: 'history',
      claim: 'Infinite retries were previously reverted.',
      quote: 'Revert "Add infinite retries"',
      source: 'recent reverts',
      url: 'https://github.com/acme/widget/pull/5',
    },
    {
      kind: 'docs',
      claim: 'Invented roadmap claim.',
      quote: 'This quote does not exist in the dossier.',
      source: 'docs/ROADMAP.md',
    },
  ],
  questions: ['Is this budget intended to apply per job or per queue?'],
  brief: 'Widget is a small event queue moving toward a plugin-first storage layer. In-process retries are deferred to v3.',
}

/** Fake model service that answers based on which pass the prompt belongs to. */
export function fakeLlm(options = {}) {
  const calls = []
  const code = options.code ?? codeAnswer
  const direction = options.direction ?? directionAnswer
  const failOn = options.failOn
  return {
    calls,
    async *stream(request) {
      calls.push(request)
      const prompt = request.messages.map((message) => message.content.map((block) => block.text).join('')).join('\n')
      if (failOn !== undefined && prompt.includes(failOn)) throw new Error('simulated model failure')
      const payload = prompt.includes('Review the added lines for defects') ? code : direction
      const text = options.text ?? JSON.stringify(payload)
      yield { type: 'text-delta', index: 0, text: text.slice(0, 20) }
      yield { type: 'text-delta', index: 0, text: text.slice(20) }
      yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 50 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

/** In-memory provider with deterministic fixtures and call recording. */
export function fakeProvider(overrides = {}) {
  const comments = []
  let nextCommentId = 1
  const base = {
    id: 'github',
    apiBase: 'https://api.github.test',
    listOpenPulls: async () => [samplePull],
    getPull: async () => samplePull,
    listFiles: async () => sampleFiles,
    listComments: async () => [...comments],
    createComment: async (_ref, body) => {
      const created = { id: String(nextCommentId++), body, author: 'northstar-bot', url: 'https://github.com/acme/widget/pull/7#issuecomment-1' }
      comments.push(created)
      return { id: created.id, url: created.url }
    },
    updateComment: async (_ref, id, body) => {
      const index = comments.findIndex((comment) => comment.id === id)
      if (index < 0) {
        const error = new Error('comment not found')
        error.status = 404
        throw error
      }
      comments[index] = { ...comments[index], body }
      return { id, url: comments[index].url }
    },
    deleteComment: async (_ref, id) => {
      const index = comments.findIndex((comment) => comment.id === id)
      if (index >= 0) comments.splice(index, 1)
    },
    getViewer: async () => ({ login: 'northstar-bot' }),
    getRepository: async () => sampleRepo,
    getReadme: async () => sampleReadme,
    listTree: async () => [
      { path: 'README.md', type: 'blob', size: 200 },
      { path: 'docs/ROADMAP.md', type: 'blob', size: 200 },
    ],
    getFile: async (_repo, path) => path === 'docs/ROADMAP.md' ? sampleDossier.docs[0].text : undefined,
    listReleases: async () => sampleDossier.releases,
    listMergedPulls: async () => sampleDossier.mergedPulls,
    listOpenIssues: async () => sampleDossier.openIssues,
    listCommits: async () => sampleDossier.commits,
    searchRelated: async () => [],
  }
  return Object.assign(base, overrides, { _comments: comments })
}

/** Create a temporary state directory that the caller removes. */
export function tempStateDir(prefix = 'pr-northstar-test-') {
  const directory = mkdtempSync(join(tmpdir(), prefix))
  return {
    directory,
    cleanup: () => rmSync(directory, { recursive: true, force: true }),
  }
}

/** A minimal tool registry for definitions. */
export function fakeToolRegistry() {
  const definitions = new Map()
  return {
    definitions,
    register(definition) {
      if (definitions.has(definition.name)) throw new Error(`duplicate tool ${definition.name}`)
      definitions.set(definition.name, definition)
      return () => definitions.delete(definition.name)
    },
  }
}

/** Minimal plugin context used by Northstar and tools tests. */
export function fakeContext(llm, tools = fakeToolRegistry()) {
  return {
    llm,
    tools,
    effect(execute) {
      const cleanup = execute()
      return () => {
        if (typeof cleanup === 'function') cleanup()
      }
    },
    logger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
  }
}
