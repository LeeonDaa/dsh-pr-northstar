import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Northstar } from '../lib/northstar.js'
import { StateStore } from '../lib/state.js'
import { resolveConfig } from '../lib/config.js'
import {
  codeAnswer,
  directionAnswer,
  fakeContext,
  fakeLlm,
  fakeProvider,
  fakeToolRegistry,
  HEAD_SHA,
  NEW_SHA,
  samplePull,
  tempStateDir,
} from './helpers.mjs'

process.env.TEST_TOKEN = 'test-token'

function makeConfig(stateDir, repositoryOverrides = {}, configOverrides = {}) {
  return resolveConfig({
    model: { provider: 'test', model: 'fake' },
    stateDir,
    repositories: [{
      provider: 'github',
      owner: 'acme',
      repo: 'widget',
      tokenEnv: 'TEST_TOKEN',
      autoReview: { enabled: true, dryRun: true, intervalSeconds: 30, perDayLimit: 10 },
      ...repositoryOverrides,
    }],
    ...configOverrides,
  })
}

function makeNorthstar(config, provider, llm = fakeLlm()) {
  const tools = fakeToolRegistry()
  const ctx = fakeContext(llm, tools)
  const northstar = new Northstar({
    ctx,
    config,
    providerFactory: () => provider,
  })
  return { northstar, tools, ctx }
}

test('first scan records a baseline instead of commenting on existing pull requests', async () => {
  const temp = tempStateDir()
  try {
    const config = makeConfig(temp.directory)
    const provider = fakeProvider()
    const { northstar } = makeNorthstar(config, provider)
    const first = await northstar.scan(new AbortController().signal)
    assert.equal(first.reviewed.length, 0)
    assert.equal(first.skipped, 1)
    const state = northstar.status()
    assert.ok(state.repositories[0].baselineAt)
    const second = await northstar.scan(new AbortController().signal)
    assert.equal(second.reviewed.length, 0)
    assert.equal(provider._comments.length, 0)
  } finally {
    temp.cleanup()
  }
})

test('a new head after baseline is reviewed, recorded, and skipped on the next scan', async () => {
  const temp = tempStateDir()
  try {
    let current = samplePull
    const provider = fakeProvider({
      listOpenPulls: async () => [current],
      getPull: async () => current,
    })
    const config = makeConfig(temp.directory)
    const { northstar } = makeNorthstar(config, provider)
    await northstar.scan(new AbortController().signal)
    current = { ...samplePull, headSha: NEW_SHA, updatedAt: '2026-11-03T00:00:00Z' }
    const second = await northstar.scan(new AbortController().signal)
    assert.equal(second.reviewed.length, 1)
    assert.equal(second.reviewed[0].verdict, 'changes_required')
    assert.equal(provider._comments.length, 0, 'dry-run does not comment')
    const status = northstar.status()
    assert.equal(status.repositories[0].reviewedPullRequests, 1)
    const third = await northstar.scan(new AbortController().signal)
    assert.equal(third.reviewed.length, 0)
    const stateFile = join(temp.directory, 'state.json')
    assert.ok(existsSync(stateFile))
    const persisted = JSON.parse(readFileSync(stateFile, 'utf8'))
    assert.ok(persisted.repos['github:acme/widget'].prs['7'])
  } finally {
    temp.cleanup()
  }
})

test('live auto review posts one sticky comment and updates it on the next head', async () => {
  const temp = tempStateDir()
  try {
    let current = { ...samplePull, headSha: NEW_SHA }
    const provider = fakeProvider({
      listOpenPulls: async () => [current],
      getPull: async () => current,
    })
    const config = makeConfig(temp.directory, {
      autoReview: { enabled: true, dryRun: false, comment: true, reviewExistingOnStart: true, intervalSeconds: 30, perDayLimit: 10 },
    })
    const { northstar } = makeNorthstar(config, provider)
    await northstar.scan(new AbortController().signal)
    assert.equal(provider._comments.length, 1)
    assert.match(provider._comments[0].body, /PR Northstar review/)
    const afterFirst = JSON.parse(readFileSync(join(temp.directory, 'state.json'), 'utf8'))
    assert.equal(afterFirst.repos['github:acme/widget'].prs['7'].commentId, '1')
    current = { ...current, headSha: 'd'.repeat(40) }
    await northstar.scan(new AbortController().signal)
    assert.equal(provider._comments.length, 1, 'the sticky comment is updated, not duplicated')
    assert.match(provider._comments[0].body, /PR Northstar review/)
    const afterSecond = JSON.parse(readFileSync(join(temp.directory, 'state.json'), 'utf8'))
    assert.equal(afterSecond.repos['github:acme/widget'].prs['7'].reviewCount, 2)
  } finally {
    temp.cleanup()
  }
})

test('manual review defaults to a dry run and force can re-review the same head', async () => {
  const temp = tempStateDir()
  try {
    const provider = fakeProvider()
    const config = makeConfig(temp.directory, { autoReview: { enabled: false, dryRun: true } })
    const { northstar } = makeNorthstar(config, provider)
    const target = { provider: 'github', owner: 'acme', repo: 'widget', number: 7 }
    const first = await northstar.review(target, {
      signal: new AbortController().signal,
      trigger: 'manual',
      post: false,
      force: false,
    })
    assert.equal(first.dryRun, true)
    assert.equal(provider._comments.length, 0)
    const posted = await northstar.review(target, {
      signal: new AbortController().signal,
      trigger: 'manual',
      post: true,
      force: true,
    })
    assert.equal(posted.dryRun, false)
    assert.equal(provider._comments.length, 1)
    await assert.rejects(
      () => northstar.review(target, {
        signal: new AbortController().signal,
        trigger: 'manual',
        post: false,
        force: false,
      }),
      (error) => error.code === 'ALREADY_REVIEWED',
    )
  } finally {
    temp.cleanup()
  }
})

test('the daily budget stops automatic reviews', async () => {
  const temp = tempStateDir()
  try {
    const provider = fakeProvider({
      listOpenPulls: async () => [samplePull, { ...samplePull, number: 8, headSha: 'e'.repeat(40) }],
    })
    const config = makeConfig(temp.directory, {
      autoReview: { enabled: true, dryRun: true, perDayLimit: 1, reviewExistingOnStart: true, intervalSeconds: 30 },
    })
    const { northstar } = makeNorthstar(config, provider)
    const scan = await northstar.scan(new AbortController().signal)
    assert.equal(scan.reviewed.length, 1)
    const status = northstar.status()
    assert.equal(status.repositories[0].budget.count, 1)
  } finally {
    temp.cleanup()
  }
})

test('state persists across instances and suppresses duplicate reviews', async () => {
  const temp = tempStateDir()
  try {
    const provider = fakeProvider()
    const config = makeConfig(temp.directory)
    const first = makeNorthstar(config, provider)
    await first.northstar.review(
      { provider: 'github', owner: 'acme', repo: 'widget', number: 7 },
      { signal: new AbortController().signal, trigger: 'auto-open', post: false, force: false },
    )
    const second = makeNorthstar(config, provider)
    const scan = await second.northstar.scan(new AbortController().signal)
    assert.equal(scan.reviewed.length, 0)
    assert.equal(second.northstar.status().repositories[0].reviewedPullRequests, 1)
  } finally {
    temp.cleanup()
  }
})

test('registered tools expose review and status definitions', async () => {
  const temp = tempStateDir()
  try {
    const provider = fakeProvider()
    const config = makeConfig(temp.directory, { autoReview: { enabled: false } })
    const llm = fakeLlm()
    const tools = fakeToolRegistry()
    const ctx = fakeContext(llm, tools)
    const northstar = new Northstar({ ctx, config, providerFactory: () => provider })
    const cleanup = northstar.start()
    assert.deepEqual([...tools.definitions.keys()].sort(), ['pr_northstar_review', 'pr_northstar_status'])
    const reviewTool = tools.definitions.get('pr_northstar_review')
    const result = await reviewTool.execute(
      { provider: 'github', owner: 'acme', repo: 'widget', number: 7, post: false },
      { signal: new AbortController().signal },
    )
    assert.equal(result.verdict, 'changes_required')
    assert.equal(result.posted, false)
    assert.match(result.markdown, /PR Northstar review/)
    const statusTool = tools.definitions.get('pr_northstar_status')
    const status = await statusTool.execute({}, { signal: new AbortController().signal })
    assert.equal(status.repositories.length, 1)
    assert.equal(status.plugin.version, '0.1.0')
    await cleanup()
    assert.equal(tools.definitions.size, 0)
  } finally {
    temp.cleanup()
  }
})

test('invalid repository policy fails loudly and records an error', async () => {
  const temp = tempStateDir()
  try {
    const provider = fakeProvider({
      getFile: async (_repo, path) => path === '.github/pr-northstar.json' ? '{ nope' : undefined,
    })
    const config = makeConfig(temp.directory, {
      autoReview: { enabled: true, dryRun: true, intervalSeconds: 30 },
    })
    const { northstar } = makeNorthstar(config, provider)
    const scan = await northstar.scan(new AbortController().signal)
    assert.equal(scan.reviewed.length, 0)
    assert.equal(scan.errors.length, 1)
    assert.match(scan.errors[0].message, /repository policy/i)
    assert.match(northstar.status().repositories[0].lastError, /repository policy/i)
  } finally {
    temp.cleanup()
  }
})

test('every registered tool has a valid output schema and renderer', () => {
  const temp = tempStateDir()
  try {
    const config = makeConfig(temp.directory)
    const tools = fakeToolRegistry()
    const northstar = new Northstar({
      ctx: fakeContext(fakeLlm(), tools),
      config,
      providerFactory: () => fakeProvider(),
    })
    const cleanup = northstar.start()
    for (const definition of tools.definitions.values()) {
      assert.equal(typeof definition.description, 'string')
      assert.equal(definition.output.schema.type, 'object')
      const rendered = definition.output.render({}, { ok: true })
      assert.equal(rendered[0].type, 'text')
    }
    cleanup()
  } finally {
    temp.cleanup()
  }
})
