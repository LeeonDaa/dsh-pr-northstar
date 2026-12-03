import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig, ConfigError, parseRepoPolicy, applyRepoPolicy } from '../lib/config.js'

const base = {
  model: { provider: 'deepseek-official', model: 'deepseek-flash' },
  repositories: [
    { provider: 'github', owner: 'acme', repo: 'widget', tokenEnv: 'TEST_TOKEN' },
  ],
}

test('resolveConfig applies defaults and preserves per-repository settings', () => {
  const config = resolveConfig(base)
  assert.equal(config.model.temperature, 0.2)
  assert.equal(config.review.maxFindings, 6)
  assert.equal(config.review.minimumSeverity, 'minor')
  assert.equal(config.autoReview.enabled, false)
  assert.equal(config.autoReview.dryRun, true)
  assert.equal(config.repositories.length, 1)
  assert.equal(config.repositories[0].id, 'github:acme/widget')
  assert.equal(config.repositories[0].tokenEnv, 'TEST_TOKEN')
  assert.equal(config.repositories[0].features.direction, true)
})

test('resolveConfig merges global feature and review settings into each repository', () => {
  const config = resolveConfig({
    ...base,
    features: { direction: false },
    review: { maxFindings: 3, minConfidence: 0.8 },
    repositories: [
      { ...base.repositories[0], features: { code: false }, review: { maxFiles: 5 } },
    ],
  })
  assert.equal(config.repositories[0].features.direction, false)
  assert.equal(config.repositories[0].features.code, false)
  assert.equal(config.repositories[0].review.maxFindings, 3)
  assert.equal(config.repositories[0].review.minConfidence, 0.8)
  assert.equal(config.repositories[0].review.maxFiles, 5)
})

test('resolveConfig rejects unknown keys with their path', () => {
  assert.throws(
    () => resolveConfig({ ...base, unknown: true }),
    (error) => error instanceof ConfigError && error.message.includes('config.unknown'),
  )
  assert.throws(
    () => resolveConfig({ ...base, repositories: [{ ...base.repositories[0], nope: 1 }] }),
    (error) => error instanceof ConfigError && error.message.includes('repositories[0].nope'),
  )
})

test('resolveConfig rejects an invalid token environment override', () => {
  assert.throws(
    () => resolveConfig({ ...base, repositories: [{ ...base.repositories[0], tokenEnv: '' }] }),
    (error) => error instanceof ConfigError && error.message.includes('tokenEnv'),
  )
})

test('GitCode namespaces accept up to three path segments while GitHub does not', () => {
  const gitcode = resolveConfig({
    ...base,
    repositories: [{ provider: 'gitcode', owner: 'group/sub/team', repo: 'project', tokenEnv: 'GITCODE_TOKEN' }],
  })
  assert.equal(gitcode.repositories[0].owner, 'group/sub/team')
  assert.throws(
    () => resolveConfig({ ...base, repositories: [{ provider: 'github', owner: 'group/team', repo: 'project' }] }),
    (error) => error instanceof ConfigError && error.message.includes('must not contain'),
  )
})

test('duplicate repository ids are rejected', () => {
  assert.throws(
    () => resolveConfig({
      ...base,
      repositories: [base.repositories[0], { ...base.repositories[0], owner: 'acme', repo: 'widget' }],
    }),
    (error) => error instanceof ConfigError && error.message.includes('duplicate repository id'),
  )
})

test('repository policy can only tighten settings', () => {
  const config = resolveConfig(base)
  const repository = config.repositories[0]
  const policy = parseRepoPolicy(JSON.stringify({
    features: { direction: false },
    maxFindings: 10,
    minConfidence: 0.9,
    minimumSeverity: 'major',
    ignorePaths: ['generated/**'],
    skipLabels: ['draft'],
  }), 'policy')
  const tightened = applyRepoPolicy(repository, policy)
  assert.equal(tightened.review.maxFindings, 6, 'a larger finding cap is ignored')
  assert.equal(tightened.review.minConfidence, 0.9, 'higher confidence floor applies')
  assert.equal(tightened.review.minimumSeverity, 'major', 'stricter severity floor applies')
  assert.equal(tightened.features.direction, false)
  assert.ok(tightened.review.ignorePaths.includes('generated/**'))
  assert.ok(tightened.autoReview.skipLabels.includes('draft'))
})

test('repository policy rejects malformed JSON and unknown fields', () => {
  assert.throws(() => parseRepoPolicy('{ not json', 'policy'), /invalid JSON/)
  assert.throws(() => parseRepoPolicy('{"autoApprove": true}', 'policy'), /unknown repository policy field/)
})
