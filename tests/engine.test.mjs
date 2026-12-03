import test from 'node:test'
import assert from 'node:assert/strict'
import { ReviewEngine, deriveVerdict, resolveLanguage } from '../lib/engine.js'
import { resolveConfig } from '../lib/config.js'
import { fakeLlm, sampleDossier, sampleFiles, samplePull, sampleRepo } from './helpers.mjs'

function setup(overrides = {}) {
  const config = resolveConfig({
    model: { provider: 'test', model: 'fake' },
    repositories: [{
      provider: 'github',
      owner: 'acme',
      repo: 'widget',
      tokenEnv: 'TEST_TOKEN',
      review: { minimumSeverity: 'minor', maxFindings: 5 },
      ...overrides.repo,
    }],
    review: { minimumSeverity: 'minor', maxFindings: 5, ...overrides.review },
    features: overrides.features,
  })
  const llm = overrides.llm ?? fakeLlm()
  const engine = new ReviewEngine({ llm, config })
  return { config, repository: config.repositories[0], engine, llm }
}

test('engine verifies findings against added diff lines and caps them', async () => {
  const { repository, engine, llm } = setup()
  const outcome = await engine.review({
    repositoryConfig: repository,
    pull: samplePull,
    files: sampleFiles,
    dossier: sampleDossier,
    signal: new AbortController().signal,
    trigger: 'auto-open',
    dryRun: true,
  })
  assert.equal(llm.calls.length, 2, 'both passes run')
  assert.equal(outcome.findings.length, 1)
  assert.equal(outcome.findings[0].line, 12)
  assert.equal(outcome.findings[0].severity, 'major')
  assert.equal(outcome.verdict, 'changes_required')
  assert.equal(outcome.risk, 'medium')
  assert.equal(outcome.direction.verdict, 'misaligned')
  assert.equal(outcome.direction.signals.length, 2, 'the unsupported direction signal is dropped')
  assert.match(outcome.markdown, /await retry\(value, \{ maxAttempts: 3 \}\)/)
  assert.doesNotMatch(outcome.markdown, /This quote does not exist/)
  assert.match(outcome.markdown, /Where this fits/)
  assert.match(outcome.markdown, /Is this budget intended/)
  assert.ok(outcome.suppressed.some((entry) => entry.reason.includes('quote not found')))
  assert.ok(outcome.suppressed.some((entry) => entry.reason.includes('severity floor')))
  assert.equal(outcome.dryRun, true)
})

test('engine writes Chinese headings when the pull request is Chinese', async () => {
  const { repository, engine } = setup()
  const pull = {
    ...samplePull,
    title: '为队列工作器增加重试预算',
    body: '这是一个中文描述，解释本次变更的动机和边界。',
  }
  const outcome = await engine.review({
    repositoryConfig: repository,
    pull,
    files: sampleFiles,
    dossier: sampleDossier,
    signal: new AbortController().signal,
    trigger: 'manual',
    dryRun: true,
  })
  assert.equal(resolveLanguage('auto', pull), 'zh')
  assert.match(outcome.markdown, /PR Northstar 检视/)
  assert.match(outcome.markdown, /给作者的问题/)
})

test('engine returns insufficient_context when the diff is truncated with no findings', async () => {
  const { repository, engine } = setup({
    repo: { review: { maxFiles: 1 } },
    llm: fakeLlm({
      code: {
        summary: 'No findings in the reviewed portion.',
        risk: 'low',
        findings: [],
      },
      direction: {
        verdict: 'neutral',
        summary: 'No clear direction signal.',
        maintenance_cost: 'low',
        signals: [],
        questions: [],
      },
    }),
  })
  const files = [
    ...sampleFiles,
    { filename: 'src/other.ts', status: 'added', additions: 1, deletions: 0, changes: 1, patch: '@@ -0,0 +1 @@\n+export const x = 1' },
  ]
  const outcome = await engine.review({
    repositoryConfig: repository,
    pull: samplePull,
    files,
    dossier: sampleDossier,
    signal: new AbortController().signal,
    trigger: 'auto-open',
    dryRun: true,
  })
  assert.equal(outcome.verdict, 'insufficient_context')
  assert.equal(outcome.findings.length, 0)
  assert.match(outcome.markdown, /Coverage/)
})

test('deriveVerdict never claims no concerns for an empty diff', () => {
  assert.equal(deriveVerdict({
    findings: [],
    featureSettings: { code: true, direction: false, memory: false, security: true, tests: true, coverage: true },
    codeAssessed: true,
    truncated: false,
    codeFailed: false,
    filesReviewed: 0,
  }), 'insufficient_context')
})

test('a disabled code pass never produces a no-concerns claim', async () => {
  const { repository, engine } = setup({
    features: { code: false },
    llm: fakeLlm({
      code: { summary: 'unused', risk: 'low', findings: [] },
      direction: {
        verdict: 'aligned',
        summary: 'Aligned with the plugin-first direction.',
        maintenance_cost: 'low',
        signals: [{ kind: 'docs', claim: 'Aligned.', quote: 'We are moving toward a plugin-first architecture', source: 'README.md' }],
        questions: [],
      },
    }),
  })
  const outcome = await engine.review({
    repositoryConfig: repository,
    pull: samplePull,
    files: sampleFiles,
    dossier: sampleDossier,
    signal: new AbortController().signal,
    trigger: 'manual',
    dryRun: true,
  })
  assert.equal(outcome.verdict, 'needs_review')
  assert.equal(outcome.findings.length, 0)
})

test('engine accepts a model answer wrapped in a markdown fence', async () => {
  const { repository, engine } = setup({
    llm: fakeLlm({ text: '```json\n' + JSON.stringify({
      summary: 'Clean.',
      risk: 'low',
      findings: [],
    }) + '\n```' }),
  })
  // The direction pass also receives the fenced answer, which is still valid JSON.
  const outcome = await engine.review({
    repositoryConfig: repository,
    pull: samplePull,
    files: sampleFiles,
    dossier: sampleDossier,
    signal: new AbortController().signal,
    trigger: 'manual',
    dryRun: true,
  })
  assert.equal(outcome.verdict, 'no_concerns')
  assert.equal(outcome.direction.verdict, 'insufficient_context')
})

test('engine redacts token-like strings from generated output', async () => {
  const { repository, engine } = setup({
    llm: fakeLlm({
      code: {
        summary: 'Found ghp_abcdefghijklmnopqrstuvwxyz0123456789 in the diff.',
        risk: 'low',
        findings: [],
      },
      direction: {
        verdict: 'neutral',
        summary: 'No direction concern.',
        maintenance_cost: 'low',
        signals: [],
        questions: [],
      },
    }),
  })
  const outcome = await engine.review({
    repositoryConfig: repository,
    pull: samplePull,
    files: sampleFiles,
    dossier: sampleDossier,
    signal: new AbortController().signal,
    trigger: 'manual',
    dryRun: true,
  })
  assert.doesNotMatch(outcome.markdown, /ghp_abcdefghijklmnopqrstuvwxyz0123456789/)
  assert.match(outcome.markdown, /\[REDACTED\]/)
})
