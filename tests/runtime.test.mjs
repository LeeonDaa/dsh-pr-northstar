import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveToken } from '../lib/credentials.js'
import { StateStore } from '../lib/state.js'
import { HttpClient } from '../lib/http.js'
import { ReviewEngine } from '../lib/engine.js'
import { resolveConfig } from '../lib/config.js'
import {
  fakeProvider,
  sampleDossier,
  sampleFiles,
  samplePull,
  tempStateDir,
} from './helpers.mjs'

process.env.TEST_TOKEN = 'test-token'

function repoConfig(tokenEnv = 'TEST_TOKEN') {
  return resolveConfig({
    repositories: [{ provider: 'github', owner: 'acme', repo: 'widget', tokenEnv }],
  }).repositories[0]
}

test('token resolution prefers a token file and reports its source', () => {
  const directory = mkdtempSync(join(tmpdir(), 'northstar-token-'))
  try {
    const file = join(directory, 'token')
    writeFileSync(file, 'file-token\n', { mode: 0o600 })
    const resolved = resolveToken({ ...repoConfig(), tokenFile: file }, { env: { TEST_TOKEN: 'env-token' } })
    assert.equal(resolved.token, 'file-token')
    assert.match(resolved.source, /^file:/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('token resolution fails with an actionable code when no source is configured', () => {
  assert.throws(
    () => resolveToken(repoConfig(), { env: {} }),
    (error) => error.code === 'TOKEN_MISSING' && error.message.includes('TEST_TOKEN'),
  )
})

test('state persists reviews, budgets, and survives a corrupt file', () => {
  const temp = tempStateDir()
  try {
    const store = new StateStore(temp.directory)
    store.recordBaseline('github:acme/widget', [{ number: 1, headSha: 'a'.repeat(40) }])
    assert.equal(store.consumeBudget('github:acme/widget', 1), true)
    assert.equal(store.consumeBudget('github:acme/widget', 1), false)
    store.recordReview('github:acme/widget', 1, {
      headSha: 'b'.repeat(40),
      verdict: 'needs_review',
      summary: 'summary',
      findings: [{ fingerprint: 'f', claim: 'claim' }],
      commentId: '10',
      commentUrl: 'https://example.test/10',
    })
    const reloaded = new StateStore(temp.directory)
    assert.equal(reloaded.pull('github:acme/widget', 1).commentId, '10')
    assert.equal(reloaded.repository('github:acme/widget').prs['1'].reviewCount, 1)
    writeFileSync(join(temp.directory, 'state.json'), '{ broken')
    const recovered = new StateStore(temp.directory)
    assert.deepEqual(recovered.repository('github:acme/widget').prs, {})
    recovered.touchScan('github:acme/widget')
    const files = readFileSync(join(temp.directory, 'state.json'), 'utf8')
    assert.match(files, /"version": 1/)
  } finally {
    temp.cleanup()
  }
})

test('HttpClient retries a 429 response and succeeds', async () => {
  let calls = 0
  const client = new HttpClient({
    baseUrl: 'https://api.example.test',
    token: 'secret',
    maxRetries: 2,
    fetchImpl: async () => {
      calls += 1
      if (calls === 1) {
        return new Response(JSON.stringify({ message: 'slow down' }), {
          status: 429,
          headers: { 'retry-after': '0.01' },
        })
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 })
    },
  })
  const response = await client.json('/thing')
  assert.deepEqual(response.data, { ok: true })
  assert.equal(calls, 2)
})

test('engine repairs one invalid JSON answer before failing', async () => {
  const config = resolveConfig({
    model: { provider: 'test', model: 'fake' },
    features: { direction: false },
    repositories: [{ provider: 'github', owner: 'acme', repo: 'widget', tokenEnv: 'TEST_TOKEN' }],
  })
  let calls = 0
  const llm = {
    async *stream() {
      calls += 1
      const payload = calls === 1
        ? 'this is not json'
        : JSON.stringify({
            summary: 'Recovered.',
            risk: 'low',
            findings: [],
          })
      yield { type: 'text-delta', index: 0, text: payload }
      yield { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const engine = new ReviewEngine({ llm, config })
  const outcome = await engine.review({
    repositoryConfig: config.repositories[0],
    pull: samplePull,
    files: sampleFiles,
    dossier: sampleDossier,
    signal: new AbortController().signal,
    trigger: 'manual',
    dryRun: true,
  })
  assert.equal(calls, 2)
  assert.equal(outcome.verdict, 'no_concerns')
})

test('engine fails loudly when both passes fail', async () => {
  const config = resolveConfig({
    model: { provider: 'test', model: 'fake' },
    repositories: [{ provider: 'github', owner: 'acme', repo: 'widget', tokenEnv: 'TEST_TOKEN' }],
  })
  const llm = {
    async *stream() {
      yield { type: 'finish', reason: { kind: 'error', failure: { message: 'provider down', code: 'PROVIDER_DOWN' } } }
    },
  }
  const engine = new ReviewEngine({ llm, config })
  await assert.rejects(
    () => engine.review({
      repositoryConfig: config.repositories[0],
      pull: samplePull,
      files: sampleFiles,
      dossier: sampleDossier,
      signal: new AbortController().signal,
      trigger: 'manual',
      dryRun: true,
    }),
    (error) => error.code === 'REVIEW_PASSES_FAILED',
  )
})

test('an existing sticky comment is recovered when state has no comment id', async () => {
  const temp = tempStateDir()
  try {
    const provider = fakeProvider()
    provider._comments.push({
      id: '99',
      body: '<!-- pr-northstar:sticky -->\nold review',
      author: 'northstar-bot',
      url: 'https://github.com/acme/widget/pull/7#issuecomment-99',
    })
    const config = resolveConfig({
      model: { provider: 'test', model: 'fake' },
      stateDir: temp.directory,
      repositories: [{ provider: 'github', owner: 'acme', repo: 'widget', tokenEnv: 'TEST_TOKEN' }],
    })
    const { Northstar } = await import('../lib/northstar.js')
    const { fakeContext, fakeLlm } = await import('./helpers.mjs')
    const northstar = new Northstar({
      ctx: fakeContext(fakeLlm()),
      config,
      providerFactory: () => provider,
    })
    const outcome = await northstar.review(
      { provider: 'github', owner: 'acme', repo: 'widget', number: 7 },
      { signal: new AbortController().signal, trigger: 'manual', post: true, force: false },
    )
    assert.equal(outcome.posted.id, '99')
    assert.equal(provider._comments.length, 1)
    assert.match(provider._comments[0].body, /PR Northstar review/)
  } finally {
    temp.cleanup()
  }
})

test('missing state disables posting but not a manual dry run', async () => {
  const config = resolveConfig({
    model: { provider: 'test', model: 'fake' },
    stateDir: '/dev/null/northstar-cannot-exist',
    repositories: [{ provider: 'github', owner: 'acme', repo: 'widget', tokenEnv: 'TEST_TOKEN' }],
  })
  const { Northstar } = await import('../lib/northstar.js')
  const { fakeContext, fakeLlm, fakeProvider: makeProvider } = await import('./helpers.mjs')
  const northstar = new Northstar({
    ctx: fakeContext(fakeLlm()),
    config,
    providerFactory: () => makeProvider(),
  })
  const target = { provider: 'github', owner: 'acme', repo: 'widget', number: 7 }
  const dry = await northstar.review(target, {
    signal: new AbortController().signal,
    trigger: 'manual',
    post: false,
    force: false,
  })
  assert.equal(dry.dryRun, true)
  await assert.rejects(
    () => northstar.review(target, {
      signal: new AbortController().signal,
      trigger: 'manual',
      post: true,
      force: false,
    }),
    (error) => error.code === 'STATE_UNAVAILABLE',
  )
})
