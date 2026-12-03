import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildDiffBundle,
  globToRegExp,
  isIgnored,
  locateQuote,
  renderDossier,
  renderFileList,
} from '../lib/context.js'
import { resolveConfig } from '../lib/config.js'
import { sampleDossier, sampleFiles } from './helpers.mjs'

test('glob patterns match nested paths and remain anchored', () => {
  assert.equal(globToRegExp('**/node_modules/**').test('node_modules/pkg/index.js'), true)
  assert.equal(globToRegExp('**/node_modules/**').test('packages/a/node_modules/b.js'), true)
  assert.equal(globToRegExp('**/*.min.js').test('dist/app.min.js'), true)
  assert.equal(globToRegExp('docs/**').test('docs/guide.md'), true)
  assert.equal(globToRegExp('docs/**').test('src/docs/guide.md'), false)
  assert.equal(isIgnored('pnpm-lock.yaml', ['**/pnpm-lock.yaml']), true)
  assert.equal(isIgnored('src/index.ts', ['**/*.min.js']), false)
})

test('locateQuote returns the new-file line of an added line', () => {
  const patch = '@@ -10,3 +10,5 @@ export function run(items: string[]) {\n const value = items[0]\n+if (!value) return\n+await retry(value, { maxAttempts: 3 })\n return value\n'
  assert.equal(locateQuote(patch, 'await retry(value, { maxAttempts: 3 })'), 12)
  assert.equal(locateQuote(patch, 'const value = items[0]'), undefined, 'context lines are not added lines')
  assert.equal(locateQuote(patch, 'not in the patch'), undefined)
  assert.equal(locateQuote(patch, 'value'), undefined, 'short quotes are rejected')
})

test('buildDiffBundle budgets files and records omissions', () => {
  const config = resolveConfig({
    repositories: [{ provider: 'github', owner: 'a', repo: 'b', tokenEnv: 'TOKEN' }],
    review: { maxFiles: 1, maxDiffChars: 1000, maxFilePatchChars: 500 },
  })
  const files = [
    ...sampleFiles,
    { filename: 'pnpm-lock.yaml', status: 'modified', additions: 1, deletions: 1, changes: 2, patch: '+lock' },
    { filename: 'logo.png', status: 'added', additions: 0, deletions: 0, changes: 0 },
    { filename: 'src/other.ts', status: 'added', additions: 1, deletions: 0, changes: 1, patch: '@@ -0,0 +1 @@\n+export const other = true' },
  ]
  const bundle = buildDiffBundle(files, config.review)
  assert.equal(bundle.included.length, 1)
  assert.equal(bundle.totalFiles, 4)
  assert.equal(bundle.truncated, true)
  assert.ok(bundle.skipped.some((entry) => entry.path === 'pnpm-lock.yaml' && entry.reason.includes('ignored')))
  assert.ok(bundle.skipped.some((entry) => entry.path === 'logo.png' && entry.reason.includes('binary')))
  const list = renderFileList(bundle)
  assert.match(list, /pnpm-lock\.yaml/)
  assert.match(list, /diff excluded/)
})

test('renderDossier labels sources and stays within its limit', () => {
  const text = renderDossier(sampleDossier, 5_000)
  assert.match(text, /acme\/widget/)
  assert.match(text, /docs\/ROADMAP\.md/)
  assert.match(text, /Revert "Add infinite retries"/)
  assert.ok(text.length <= 5_000 + 100)
})
