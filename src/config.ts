/**
 * Configuration resolution and validation for PR Northstar.
 *
 * The plugin receives a loose object from the Cordis loader. This module turns
 * it into a fully resolved, immutable configuration, rejects unknown or
 * ill-typed fields with a path-specific error, and applies defaults in exactly
 * one place. Repository-level policy files may tighten review settings, never
 * loosen credentials, auto-review, or commenting safety.
 */

import { homedir } from 'node:os'
import { isAbsolute, join, normalize, resolve } from 'node:path'
import type {
  AutoReviewSettings,
  FeatureSettings,
  LanguageSetting,
  LogLevel,
  NorthstarConfig,
  ProviderId,
  RepositoryConfig,
  ReviewSettings,
  Severity,
} from './types.js'

/** Raised when plugin configuration is structurally invalid. */
export class ConfigError extends Error {
  readonly path: string

  /**
   * @param path - dotted location of the invalid value.
   * @param message - actionable explanation.
   */
  constructor(path: string, message: string) {
    super(`${path}: ${message}`)
    this.name = 'ConfigError'
    this.path = path
  }
}

const SEVERITY_ORDER: Record<Severity, number> = {
  blocker: 0,
  major: 1,
  minor: 2,
  nit: 3,
}

const DEFAULT_FEATURES: FeatureSettings = {
  code: true,
  direction: true,
  memory: true,
  security: true,
  tests: true,
  coverage: true,
}

const DEFAULT_REVIEW: ReviewSettings = {
  maxFindings: 6,
  minConfidence: 0.6,
  minimumSeverity: 'minor',
  maxFiles: 30,
  maxDiffChars: 120_000,
  maxFilePatchChars: 14_000,
  maxDossierChars: 60_000,
  ignorePaths: [
    '**/package-lock.json',
    '**/pnpm-lock.yaml',
    '**/yarn.lock',
    '**/Cargo.lock',
    '**/go.sum',
    '**/*.min.js',
    '**/*.min.css',
    '**/*.map',
    '**/dist/**',
    '**/node_modules/**',
    '**/vendor/**',
    '**/__snapshots__/**',
  ],
  quietWhenClean: false,
  timeoutSeconds: 240,
  retryInvalidJson: true,
}

const DEFAULT_AUTO_REVIEW: AutoReviewSettings = {
  enabled: false,
  intervalSeconds: 300,
  reviewExistingOnStart: false,
  comment: true,
  dryRun: true,
  perPrLimit: 6,
  perDayLimit: 20,
  skipDrafts: true,
  skipLabels: ['wip', 'dependencies', 'no-ai-review', 'skip-review'],
  requireLabels: [],
}

const DEFAULT_LANGUAGE: LanguageSetting = 'auto'

const PROVIDER_ENV: Record<ProviderId, string> = {
  github: 'GITHUB_TOKEN',
  gitcode: 'GITCODE_TOKEN',
}

const GLOBAL_KEYS = ['model', 'language', 'autoReview', 'features', 'review', 'stateDir', 'logLevel', 'repositories'] as const
const REPOSITORY_KEYS = [
  'id', 'provider', 'owner', 'repo', 'tokenEnv', 'tokenFile', 'baseUrl', 'enabled', 'language',
  'autoReview', 'features', 'review', 'repoConfigPath',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fail(path: string, message: string): never {
  throw new ConfigError(path, message)
}

function assertKnownKeys(value: Record<string, unknown>, path: string, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      fail(path === '' ? key : `${path}.${key}`, `unknown field (allowed: ${allowed.join(', ')})`)
    }
  }
}

function readObject(value: unknown, path: string): Record<string, unknown> {
  if (value === undefined) return {}
  if (!isRecord(value)) fail(path, 'must be an object')
  return value
}

function readArray(value: unknown, path: string): unknown[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) fail(path, 'must be an array')
  return value
}

function readString(value: unknown, path: string, fallback?: string): string {
  if (value === undefined) {
    if (fallback !== undefined) return fallback
    fail(path, 'is required')
  }
  if (typeof value !== 'string') fail(path, 'must be a string')
  const trimmed = value.trim()
  if (trimmed === '') fail(path, 'must not be empty')
  return trimmed
}

function readOptionalString(value: unknown, path: string): string | undefined {
  if (value === undefined) return undefined
  return readString(value, path)
}

function readBoolean(value: unknown, path: string, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') fail(path, 'must be a boolean')
  return value
}

function readNumber(
  value: unknown,
  path: string,
  fallback: number,
  options: { min?: number; max?: number; integer?: boolean } = {},
): number {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'must be a finite number')
  if (options.integer === true && !Number.isInteger(value)) fail(path, 'must be an integer')
  if (options.min !== undefined && value < options.min) fail(path, `must be at least ${options.min}`)
  if (options.max !== undefined && value > options.max) fail(path, `must be at most ${options.max}`)
  return value
}

function readStringArray(value: unknown, path: string): readonly string[] {
  const entries = readArray(value, path)
  return entries.map((entry, index) => readString(entry, `${path}[${index}]`))
}

function readEnum<T extends string>(value: unknown, path: string, allowed: readonly T[], fallback: T): T {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    fail(path, `must be one of ${allowed.join(', ')}`)
  }
  return value as T
}

function readLanguage(value: unknown, path: string): LanguageSetting {
  return readEnum(value, path, ['auto', 'en', 'zh'] as const, DEFAULT_LANGUAGE)
}

function readSeverity(value: unknown, path: string): Severity {
  return readEnum(value, path, ['blocker', 'major', 'minor', 'nit'] as const, DEFAULT_REVIEW.minimumSeverity)
}

function readLogLevel(value: unknown, path: string): LogLevel {
  return readEnum(value, path, ['silent', 'error', 'warn', 'info', 'debug'] as const, 'info')
}

function resolveFeatures(raw: unknown, path: string, base: FeatureSettings = DEFAULT_FEATURES): FeatureSettings {
  const value = readObject(raw, path)
  assertKnownKeys(value, path, ['code', 'direction', 'memory', 'security', 'tests', 'coverage'])
  return {
    code: readBoolean(value.code, `${path}.code`, base.code),
    direction: readBoolean(value.direction, `${path}.direction`, base.direction),
    memory: readBoolean(value.memory, `${path}.memory`, base.memory),
    security: readBoolean(value.security, `${path}.security`, base.security),
    tests: readBoolean(value.tests, `${path}.tests`, base.tests),
    coverage: readBoolean(value.coverage, `${path}.coverage`, base.coverage),
  }
}

function resolveReview(raw: unknown, path: string, base: ReviewSettings = DEFAULT_REVIEW): ReviewSettings {
  const value = readObject(raw, path)
  assertKnownKeys(value, path, [
    'maxFindings', 'minConfidence', 'minimumSeverity', 'maxFiles', 'maxDiffChars', 'maxFilePatchChars',
    'maxDossierChars', 'ignorePaths', 'quietWhenClean', 'timeoutSeconds', 'retryInvalidJson',
  ])
  return {
    maxFindings: readNumber(value.maxFindings, `${path}.maxFindings`, base.maxFindings, { min: 0, max: 20, integer: true }),
    minConfidence: readNumber(value.minConfidence, `${path}.minConfidence`, base.minConfidence, { min: 0, max: 1 }),
    minimumSeverity: value.minimumSeverity === undefined
      ? base.minimumSeverity
      : readSeverity(value.minimumSeverity, `${path}.minimumSeverity`),
    maxFiles: readNumber(value.maxFiles, `${path}.maxFiles`, base.maxFiles, { min: 1, max: 200, integer: true }),
    maxDiffChars: readNumber(value.maxDiffChars, `${path}.maxDiffChars`, base.maxDiffChars, { min: 1_000, max: 1_000_000, integer: true }),
    maxFilePatchChars: readNumber(value.maxFilePatchChars, `${path}.maxFilePatchChars`, base.maxFilePatchChars, { min: 500, max: 100_000, integer: true }),
    maxDossierChars: readNumber(value.maxDossierChars, `${path}.maxDossierChars`, base.maxDossierChars, { min: 2_000, max: 500_000, integer: true }),
    ignorePaths: value.ignorePaths === undefined
      ? base.ignorePaths
      : [...base.ignorePaths, ...readStringArray(value.ignorePaths, `${path}.ignorePaths`)],
    quietWhenClean: readBoolean(value.quietWhenClean, `${path}.quietWhenClean`, base.quietWhenClean),
    timeoutSeconds: readNumber(value.timeoutSeconds, `${path}.timeoutSeconds`, base.timeoutSeconds, { min: 30, max: 900, integer: true }),
    retryInvalidJson: readBoolean(value.retryInvalidJson, `${path}.retryInvalidJson`, base.retryInvalidJson),
  }
}

function resolveAutoReview(raw: unknown, path: string, base: AutoReviewSettings = DEFAULT_AUTO_REVIEW): AutoReviewSettings {
  const value = readObject(raw, path)
  assertKnownKeys(value, path, [
    'enabled', 'intervalSeconds', 'reviewExistingOnStart', 'comment', 'dryRun', 'perPrLimit', 'perDayLimit',
    'skipDrafts', 'skipLabels', 'requireLabels',
  ])
  return {
    enabled: readBoolean(value.enabled, `${path}.enabled`, base.enabled),
    intervalSeconds: readNumber(value.intervalSeconds, `${path}.intervalSeconds`, base.intervalSeconds, { min: 30, max: 86_400, integer: true }),
    reviewExistingOnStart: readBoolean(value.reviewExistingOnStart, `${path}.reviewExistingOnStart`, base.reviewExistingOnStart),
    comment: readBoolean(value.comment, `${path}.comment`, base.comment),
    dryRun: readBoolean(value.dryRun, `${path}.dryRun`, base.dryRun),
    perPrLimit: readNumber(value.perPrLimit, `${path}.perPrLimit`, base.perPrLimit, { min: 0, max: 100, integer: true }),
    perDayLimit: readNumber(value.perDayLimit, `${path}.perDayLimit`, base.perDayLimit, { min: 0, max: 1_000, integer: true }),
    skipDrafts: readBoolean(value.skipDrafts, `${path}.skipDrafts`, base.skipDrafts),
    skipLabels: value.skipLabels === undefined ? base.skipLabels : readStringArray(value.skipLabels, `${path}.skipLabels`),
    requireLabels: value.requireLabels === undefined ? base.requireLabels : readStringArray(value.requireLabels, `${path}.requireLabels`),
  }
}

function resolveStateDir(value: unknown): string {
  const raw = readOptionalString(value, 'stateDir')
  const fallback = join(process.env.DSH_HOME ?? join(homedir(), '.dsh'), 'pr-northstar')
  if (raw === undefined) return fallback
  const expanded = raw === '~' ? homedir() : raw.startsWith('~/') ? join(homedir(), raw.slice(2)) : raw
  return isAbsolute(expanded) ? normalize(expanded) : resolve(process.cwd(), expanded)
}

function validateRepoCoordinate(value: string, path: string, provider: ProviderId, kind: 'owner' | 'repo'): string {
  const segments = value.split('/')
  const maxSegments = provider === 'gitcode' && kind === 'owner' ? 3 : 1
  if (segments.length > maxSegments) {
    fail(path, provider === 'gitcode' && kind === 'owner'
      ? 'may contain at most three namespace segments separated by "/"'
      : 'must not contain "/"')
  }
  for (const segment of segments) {
    if (!/^[A-Za-z0-9_.-]+$/.test(segment)) {
      fail(path, 'may contain only letters, digits, dot, dash, underscore, and namespace separators')
    }
    if (segment === '.' || segment === '..') fail(path, 'must not contain . or .. segments')
  }
  return value
}

function resolveRepository(raw: unknown, index: number, global: {
  language: LanguageSetting
  autoReview: AutoReviewSettings
  features: FeatureSettings
  review: ReviewSettings
}): RepositoryConfig {
  const path = `repositories[${index}]`
  const value = readObject(raw, path)
  assertKnownKeys(value, path, REPOSITORY_KEYS)
  const provider = readEnum(value.provider, `${path}.provider`, ['github', 'gitcode'] as const, 'github')
  const owner = validateRepoCoordinate(readString(value.owner, `${path}.owner`), `${path}.owner`, provider, 'owner')
  const repo = validateRepoCoordinate(readString(value.repo, `${path}.repo`), `${path}.repo`, provider, 'repo')
  const enabled = readBoolean(value.enabled, `${path}.enabled`, true)
  const language = value.language === undefined ? global.language : readLanguage(value.language, `${path}.language`)
  const autoReview = resolveAutoReview(value.autoReview, `${path}.autoReview`, global.autoReview)
  const features = resolveFeatures(value.features, `${path}.features`, global.features)
  const review = resolveReview(value.review, `${path}.review`, global.review)
  const id = readString(value.id, `${path}.id`, `${provider}:${owner}/${repo}`)
  const tokenEnv = readOptionalString(value.tokenEnv, `${path}.tokenEnv`) ?? PROVIDER_ENV[provider]
  const tokenFile = readOptionalString(value.tokenFile, `${path}.tokenFile`)
  const baseUrl = readOptionalString(value.baseUrl, `${path}.baseUrl`)
  const repoConfigPath = readOptionalString(value.repoConfigPath, `${path}.repoConfigPath`) ?? '.github/pr-northstar.json'
  if (repoConfigPath.startsWith('/') || repoConfigPath.split('/').includes('..')) {
    fail(`${path}.repoConfigPath`, 'must be a relative path inside the repository')
  }
  return {
    id,
    provider,
    owner,
    repo,
    enabled,
    language,
    autoReview,
    features,
    review,
    tokenEnv,
    ...(tokenFile === undefined ? {} : { tokenFile }),
    ...(baseUrl === undefined ? {} : { baseUrl }),
    repoConfigPath,
  }
}

/**
 * Resolve the loose loader config into the plugin's typed configuration.
 *
 * @param raw - value supplied by the Cordis loader; an absent config is treated as an empty object.
 * @returns the fully defaulted configuration.
 * @throws {ConfigError} when a field is unknown, missing, or out of range.
 */
export function resolveConfig(raw: unknown): NorthstarConfig {
  const value = readObject(raw, 'config')
  assertKnownKeys(value, 'config', GLOBAL_KEYS)

  const modelRaw = readObject(value.model, 'model')
  assertKnownKeys(modelRaw, 'model', ['provider', 'model', 'reasoningEffort', 'temperature', 'maxTokens'])
  const model = {
    provider: readString(modelRaw.provider, 'model.provider', 'deepseek-official'),
    model: readString(modelRaw.model, 'model.model', 'deepseek-flash'),
    ...(modelRaw.reasoningEffort === undefined
      ? {}
      : { reasoningEffort: readString(modelRaw.reasoningEffort, 'model.reasoningEffort') }),
    temperature: readNumber(modelRaw.temperature, 'model.temperature', 0.2, { min: 0, max: 2 }),
    maxTokens: readNumber(modelRaw.maxTokens, 'model.maxTokens', 4_096, { min: 256, max: 64_000, integer: true }),
  }

  const language = readLanguage(value.language, 'language')
  const autoReview = resolveAutoReview(value.autoReview, 'autoReview')
  const features = resolveFeatures(value.features, 'features')
  const review = resolveReview(value.review, 'review')
  const repositoriesRaw = readArray(value.repositories, 'repositories')
  const repositories = repositoriesRaw.map((entry, index) => resolveRepository(entry, index, {
    language, autoReview, features, review,
  }))

  const ids = new Set<string>()
  for (const repository of repositories) {
    if (ids.has(repository.id)) fail('repositories', `duplicate repository id "${repository.id}"`)
    ids.add(repository.id)
  }

  return {
    model,
    language,
    autoReview,
    features,
    review,
    stateDir: resolveStateDir(value.stateDir),
    logLevel: readLogLevel(value.logLevel, 'logLevel'),
    repositories,
  }
}

/** Per-repository settings a committed repository policy file may tighten. */
export interface RepoPolicyOverrides {
  readonly language?: LanguageSetting
  readonly features?: Partial<FeatureSettings>
  readonly ignorePaths?: readonly string[]
  readonly maxFindings?: number
  readonly minConfidence?: number
  readonly minimumSeverity?: Severity
  readonly skipLabels?: readonly string[]
  readonly requireLabels?: readonly string[]
}

function policyKnownKeys(value: Record<string, unknown>, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(path === '' ? key : `${path}.${key}`, `unknown repository policy field (allowed: ${allowed.join(', ')})`)
  }
}

/**
 * Parse a committed `.github/pr-northstar.json` policy file.
 *
 * The file is fetched from the repository's default branch, so a pull request
 * cannot change the policy that reviews it. Only tightening values are
 * accepted; credentials, auto-review, and comment safety remain plugin config.
 *
 * @param text - raw JSON text from the repository.
 * @param source - path used in validation errors.
 * @returns validated overrides.
 * @throws {ConfigError} when the document is malformed or asks to loosen policy.
 */
export function parseRepoPolicy(text: string, source: string): RepoPolicyOverrides {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new ConfigError(source, `invalid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  const value = readObject(parsed, source)
  policyKnownKeys(value, ['language', 'features', 'ignorePaths', 'maxFindings', 'minConfidence', 'minimumSeverity', 'skipLabels', 'requireLabels'], source)
  const featuresRaw = readObject(value.features, `${source}.features`)
  policyKnownKeys(featuresRaw, ['code', 'direction', 'memory', 'security', 'tests', 'coverage'], `${source}.features`)
  const features: Record<string, boolean> = {}
  for (const key of Object.keys(featuresRaw)) {
    features[key] = readBoolean(featuresRaw[key], `${source}.features.${key}`, true)
  }
  const result: RepoPolicyOverrides = {
    ...(value.language === undefined ? {} : { language: readLanguage(value.language, `${source}.language`) }),
    ...(Object.keys(features).length === 0 ? {} : { features }),
    ...(value.ignorePaths === undefined ? {} : { ignorePaths: readStringArray(value.ignorePaths, `${source}.ignorePaths`) }),
    ...(value.maxFindings === undefined ? {} : { maxFindings: readNumber(value.maxFindings, `${source}.maxFindings`, 6, { min: 0, max: 20, integer: true }) }),
    ...(value.minConfidence === undefined ? {} : { minConfidence: readNumber(value.minConfidence, `${source}.minConfidence`, 0.6, { min: 0, max: 1 }) }),
    ...(value.minimumSeverity === undefined ? {} : { minimumSeverity: readSeverity(value.minimumSeverity, `${source}.minimumSeverity`) }),
    ...(value.skipLabels === undefined ? {} : { skipLabels: readStringArray(value.skipLabels, `${source}.skipLabels`) }),
    ...(value.requireLabels === undefined ? {} : { requireLabels: readStringArray(value.requireLabels, `${source}.requireLabels`) }),
  }
  return result
}

/**
 * Apply a repository policy file to resolved settings.
 *
 * Numeric limits may only shrink, confidence may only rise, the severity floor
 * may only rise, and features may only turn off. This keeps a compromised or
 * careless repository file from increasing cost or widening publication.
 *
 * @param repository - resolved repository configuration.
 * @param policy - validated policy overrides.
 * @returns a new repository configuration with tightened settings.
 */
export function applyRepoPolicy(repository: RepositoryConfig, policy: RepoPolicyOverrides): RepositoryConfig {
  const features: FeatureSettings = {
    code: repository.features.code && (policy.features?.code ?? true),
    direction: repository.features.direction && (policy.features?.direction ?? true),
    memory: repository.features.memory && (policy.features?.memory ?? true),
    security: repository.features.security && (policy.features?.security ?? true),
    tests: repository.features.tests && (policy.features?.tests ?? true),
    coverage: repository.features.coverage && (policy.features?.coverage ?? true),
  }
  const severity = policy.minimumSeverity === undefined
    ? repository.review.minimumSeverity
    : stricterSeverity(repository.review.minimumSeverity, policy.minimumSeverity)
  const review: ReviewSettings = {
    ...repository.review,
    maxFindings: Math.min(repository.review.maxFindings, policy.maxFindings ?? repository.review.maxFindings),
    minConfidence: Math.max(repository.review.minConfidence, policy.minConfidence ?? repository.review.minConfidence),
    minimumSeverity: severity,
    ignorePaths: [...repository.review.ignorePaths, ...(policy.ignorePaths ?? [])],
  }
  const autoReview: AutoReviewSettings = {
    ...repository.autoReview,
    skipLabels: policy.skipLabels === undefined
      ? repository.autoReview.skipLabels
      : [...new Set([...repository.autoReview.skipLabels, ...policy.skipLabels])],
    requireLabels: policy.requireLabels === undefined
      ? repository.autoReview.requireLabels
      : policy.requireLabels,
  }
  return {
    ...repository,
    language: policy.language ?? repository.language,
    features,
    review,
    autoReview,
  }
}

function stricterSeverity(left: Severity, right: Severity): Severity {
  return SEVERITY_ORDER[right] < SEVERITY_ORDER[left] ? right : left
}

/**
 * Return the environment variable a repository token is read from.
 *
 * @param repository - resolved repository configuration.
 * @returns token environment variable name.
 */
export function tokenEnvironment(repository: RepositoryConfig): string {
  return repository.tokenEnv
}
