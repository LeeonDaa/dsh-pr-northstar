/**
 * The review engine: two evidence-bound model passes, deterministic
 * verification, and one rendered result.
 *
 * The engine is deliberately unaware of hosting APIs and of comment
 * publication. It receives a pull request, its changed files, and a repository
 * dossier, and returns a review whose claims have already been checked against
 * the exact diff or dossier text they cite.
 */

import {
  buildDiffBundle,
  locateQuote,
  renderDiff,
  renderDossier,
  renderFileList,
  renderPriorReview,
  renderPull,
} from './context.js'
import {
  codePrompt,
  directionPrompt,
  JSON_REPAIR_INSTRUCTION,
  type OutputLanguage,
  type PromptPair,
} from './prompts.js'
import { renderReview } from './render.js'
import {
  abortError,
  anySignal,
  clamp,
  extractJsonObject,
  firstString,
  formatDuration,
  isRecord,
  NorthstarError,
  normalizeForMatch,
  redactSecrets,
  shortHash,
  truncateText,
} from './util.js'
import type {
  Category,
  Coverage,
  DiffBundle,
  DirectionAssessment,
  DirectionSignal,
  Dossier,
  Finding,
  Logger,
  ModelChunk,
  ModelRequest,
  ModelService,
  NorthstarConfig,
  PullFile,
  PullRequest,
  RepositoryConfig,
  ReviewOutcome,
  ReviewTrigger,
  ReviewVerdict,
  Severity,
  TokenUsageTotal,
  FeatureSettings,
} from './types.js'

const SEVERITIES: readonly Severity[] = ['blocker', 'major', 'minor', 'nit']
const CATEGORIES: readonly Category[] = [
  'correctness', 'security', 'data', 'api', 'performance', 'tests', 'docs', 'policy',
  'direction', 'duplication', 'maintainability',
]
const SEVERITY_RANK: Record<Severity, number> = { blocker: 0, major: 1, minor: 2, nit: 3 }

/** Previous review facts the engine passes back to the model and the renderer. */
export interface PriorReview {
  readonly headSha: string
  readonly verdict: ReviewVerdict
  readonly summary: string
  readonly findings: readonly { readonly fingerprint: string; readonly claim: string }[]
}

/** Input for one review. */
export interface ReviewInput {
  readonly repositoryConfig: RepositoryConfig
  readonly pull: PullRequest
  readonly files: readonly PullFile[]
  readonly dossier: Dossier
  readonly prior?: PriorReview
  readonly signal: AbortSignal
  readonly trigger: ReviewTrigger
  readonly dryRun: boolean
}

/** Construction options for {@link ReviewEngine}. */
export interface ReviewEngineOptions {
  readonly llm: ModelService
  readonly config: NorthstarConfig
  readonly logger?: Logger
}

interface RawFinding {
  readonly severity: Severity
  readonly category: Category
  readonly confidence: number
  readonly path: string
  readonly line?: number
  readonly quote: string
  readonly claim: string
  readonly impact: string
  readonly suggestion?: string
}

interface CodeParseResult {
  readonly summary: string
  readonly risk: 'low' | 'medium' | 'high'
  readonly findings: readonly RawFinding[]
  readonly invalidFindings: number
}

interface VerifiedFindings {
  readonly findings: readonly Finding[]
  readonly suppressed: ReadonlyMap<string, number>
}

interface DirectionEvidence {
  readonly source: string
  readonly url?: string
  readonly text: string
}

interface ModelAnswer {
  readonly text: string
  readonly usage: TokenUsageTotal
}

/**
 * Execute the two-pass review and return a verified outcome.
 */
export class ReviewEngine {
  readonly #llm: ModelService
  readonly #config: NorthstarConfig
  readonly #logger?: Logger

  /**
   * @param options - model service, resolved plugin config, and optional logger.
   */
  constructor(options: ReviewEngineOptions) {
    this.#llm = options.llm
    this.#config = options.config
    this.#logger = options.logger
  }

  /**
   * Review one pull request.
   *
   * @param input - pull request, changed files, dossier, and cancellation.
   * @returns verified review, including the rendered Markdown.
   * @throws {NorthstarError} when both passes fail or evidence cannot be assembled.
   */
  async review(input: ReviewInput): Promise<ReviewOutcome> {
    const started = Date.now()
    const settings = input.repositoryConfig.review
    const features = input.repositoryConfig.features
    const bundle = buildDiffBundle(input.files, settings)
    const language = resolveLanguage(input.repositoryConfig.language, input.pull)
    const diffText = renderDiff(bundle)
    const fileList = renderFileList(bundle)
    const pullText = renderPull(input.pull)
    const priorText = renderPriorReview(input.prior)
    const basePrompt: PromptPair = { system: '', user: '' }
    let inputTokens = 0
    let outputTokens = 0
    let calls = 0
    const suppressed = new Map<string, number>()
    const coverageNotes: string[] = []
    let codeResult: CodeParseResult | undefined
    let direction: DirectionAssessment | undefined
    let codeError: string | undefined
    let directionError: string | undefined

    const addSuppressed = (reason: string, count = 1): void => {
      if (count <= 0) return
      suppressed.set(reason, (suppressed.get(reason) ?? 0) + count)
    }

    if (bundle.truncated) {
      coverageNotes.push(`diff budget applied: ${bundle.included.length} of ${bundle.files.length} files included`)
    }
    for (const skipped of bundle.skipped.slice(0, 12)) {
      coverageNotes.push(`${skipped.path} — ${skipped.reason}`)
    }
    if (bundle.skipped.length > 12) coverageNotes.push(`…and ${bundle.skipped.length - 12} more skipped files`)

    if (features.code) {
      try {
        const repoContext = renderDossier(input.dossier, Math.min(settings.maxDossierChars, 18_000))
        const prompt = codePrompt({
          repository: input.dossier.repository.fullName,
          pullText,
          diffText,
          fileList,
          repoContext,
          priorReview: priorText,
          language,
          features,
          maxFindings: settings.maxFindings,
        })
        const answer = await this.#completeJson(prompt, input.signal, parseCodeResult)
        inputTokens += answer.usage.inputTokens
        outputTokens += answer.usage.outputTokens
        calls += answer.usage.calls
        codeResult = answer.value
        if (codeResult.invalidFindings > 0) addSuppressed('model finding failed structural validation', codeResult.invalidFindings)
      } catch (error) {
        if (input.signal.aborted) throw abortError(input.signal)
        codeError = describeError(error)
        coverageNotes.push(`code pass failed: ${codeError}`)
        this.#logger?.warn(`[pr-northstar] code pass failed for #${input.pull.number}: ${codeError}`)
      }
    }

    if (features.direction) {
      try {
        const repoContext = renderDossier(input.dossier, settings.maxDossierChars)
        const prompt = directionPrompt({
          repository: input.dossier.repository.fullName,
          pullText,
          diffText,
          fileList,
          repoContext,
          priorReview: priorText,
          language,
          features,
          maxFindings: settings.maxFindings,
        })
        const answer = await this.#completeJson(prompt, input.signal, parseDirectionResult)
        inputTokens += answer.usage.inputTokens
        outputTokens += answer.usage.outputTokens
        calls += answer.usage.calls
        const verified = verifyDirection(answer.value, input.dossier, input.pull)
        direction = verified.assessment
        if (verified.dropped > 0) addSuppressed('direction signal without a matching quote', verified.dropped)
        if (verified.invalidatedVerdict) coverageNotes.push('direction verdict downgraded: no cited evidence survived verification')
        if (direction.brief !== undefined && !features.memory) direction = { ...direction, brief: undefined }
      } catch (error) {
        if (input.signal.aborted) throw abortError(input.signal)
        directionError = describeError(error)
        coverageNotes.push(`direction pass failed: ${directionError}`)
        this.#logger?.warn(`[pr-northstar] direction pass failed for #${input.pull.number}: ${directionError}`)
      }
    }

    if (codeResult === undefined && direction === undefined) {
      throw new NorthstarError(
        `both review passes failed for ${input.pull.url}: ${firstString(codeError, directionError, 'unknown error')}`,
        'REVIEW_PASSES_FAILED',
      )
    }

    const verifiedFindings = codeResult === undefined
      ? { findings: [], suppressed: new Map<string, number>() }
      : verifyFindings(codeResult.findings, bundle, settings)
    for (const [reason, count] of verifiedFindings.suppressed) addSuppressed(reason, count)
    const findings = verifiedFindings.findings
    const risk = codeResult?.risk ?? directionRisk(direction)
    const verdict = deriveVerdict({
      findings,
      featureSettings: features,
      codeAssessed: codeResult !== undefined,
      direction,
      truncated: bundle.truncated,
      codeFailed: codeError !== undefined,
      filesReviewed: bundle.included.length,
    })
    if (codeError !== undefined && direction !== undefined) {
      coverageNotes.push('code review was not completed; this verdict does not claim code correctness')
    }
    if (directionError !== undefined && codeResult !== undefined) {
      coverageNotes.push('repository-direction context was not available for this review')
    }

    const coverage: Coverage = {
      filesTotal: bundle.files.length,
      filesReviewed: bundle.included.length,
      filesSkipped: bundle.skipped.length,
      diffChars: bundle.totalChars,
      truncated: bundle.truncated,
      notes: features.coverage ? coverageNotes : [],
    }
    const summary = firstString(
      codeResult?.summary,
      direction?.summary,
      'The review completed with limited evidence.',
    )
    const finished = Date.now()
    const markdown = renderReview({
      pull: input.pull,
      verdict,
      risk,
      summary,
      findings,
      suppressed: [...suppressed.entries()].map(([reason, count]) => ({ reason, count })),
      ...(direction === undefined ? {} : { direction }),
      coverage,
      model: `${this.#config.model.provider}/${this.#config.model.model}`,
      trigger: input.trigger,
      language,
      ...(input.prior === undefined ? {} : { previousHeadSha: input.prior.headSha }),
      showCoverage: features.coverage,
    })
    const redacted = redactSecrets(markdown, [])
    if (redacted !== markdown) {
      this.#logger?.warn('[pr-northstar] redacted a secret-like string from the generated review')
    }
    this.#logger?.info(
      `[pr-northstar] reviewed #${input.pull.number} at ${input.pull.headSha.slice(0, 12)} in ${formatDuration(finished - started)}: ${verdict}, ${findings.length} findings`,
    )
    return {
      pull: input.pull,
      headSha: input.pull.headSha,
      verdict,
      risk,
      summary,
      findings,
      suppressed: [...suppressed.entries()].map(([reason, count]) => ({ reason, count })),
      ...(direction === undefined ? {} : { direction }),
      coverage,
      markdown: redacted,
      model: `${this.#config.model.provider}/${this.#config.model.model}`,
      startedAt: new Date(started).toISOString(),
      finishedAt: new Date(finished).toISOString(),
      usage: { inputTokens, outputTokens, calls },
      dryRun: input.dryRun,
      trigger: input.trigger,
    }
  }

  async #completeJson<T>(
    prompt: PromptPair,
    externalSignal: AbortSignal,
    parse: (value: unknown) => T,
  ): Promise<{ readonly value: T; readonly usage: TokenUsageTotal }> {
    const first = await this.#complete(prompt, externalSignal)
    try {
      return { value: parse(extractJsonObject(first.text)), usage: first.usage }
    } catch (error) {
      if (!this.#config.review.retryInvalidJson || externalSignal.aborted) {
        throw new NorthstarError(
          `model response could not be parsed: ${describeError(error)}`,
          'MODEL_INVALID_JSON',
          { cause: error },
        )
      }
      this.#logger?.warn(`[pr-northstar] model returned invalid JSON; retrying once: ${describeError(error)}`)
      const retry = await this.#complete(prompt, externalSignal, {
        previous: first.text,
        repair: JSON_REPAIR_INSTRUCTION,
      })
      const usage: TokenUsageTotal = {
        inputTokens: first.usage.inputTokens + retry.usage.inputTokens,
        outputTokens: first.usage.outputTokens + retry.usage.outputTokens,
        calls: first.usage.calls + retry.usage.calls,
      }
      try {
        return { value: parse(extractJsonObject(retry.text)), usage }
      } catch (retryError) {
        throw new NorthstarError(
          `model response was still invalid after one repair attempt: ${describeError(retryError)}`,
          'MODEL_INVALID_JSON',
          { cause: retryError },
        )
      }
    }
  }

  async #complete(
    prompt: PromptPair,
    externalSignal: AbortSignal,
    repair?: { readonly previous: string; readonly repair: string },
  ): Promise<ModelAnswer> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('model call timed out')), this.#config.review.timeoutSeconds * 1_000)
    const signal = anySignal([externalSignal, controller.signal])
    const userText = repair === undefined
      ? prompt.user
      : `${prompt.user}\n\n# Repair request\n${repair.repair}\nYour previous answer began:\n${truncateText(repair.previous, 4_000, 'previous answer truncated')}`
    const messages: ModelRequest['messages'] = [
      { role: 'user', content: [{ type: 'text', text: userText }] },
    ]
    let text = ''
    let inputTokens = 0
    let outputTokens = 0
    try {
      const stream = this.#llm.stream({
        provider: this.#config.model.provider,
        model: this.#config.model.model,
        messages,
        system: prompt.system,
        temperature: this.#config.model.temperature,
        maxTokens: this.#config.model.maxTokens,
        ...(this.#config.model.reasoningEffort === undefined
          ? {}
          : { reasoningEffort: this.#config.model.reasoningEffort }),
        signal,
      })
      for await (const chunk of stream) {
        if (signal.aborted) throw abortError(signal)
        switch (chunk.type) {
          case 'text-delta':
            text += chunk.text
            break
          case 'usage':
            inputTokens += chunk.usage.inputTokens
            outputTokens += chunk.usage.outputTokens
            break
          case 'finish':
            if (chunk.reason.kind === 'error') {
              throw new NorthstarError(
                `model call failed: ${chunk.reason.failure?.message ?? 'provider error'}`,
                chunk.reason.failure?.code ?? 'MODEL_ERROR',
              )
            }
            if (chunk.reason.kind === 'aborted') {
              if (externalSignal.aborted) throw abortError(externalSignal)
              if (controller.signal.aborted) {
                throw new NorthstarError(
                  `model call exceeded the ${this.#config.review.timeoutSeconds}s review timeout`,
                  'MODEL_TIMEOUT',
                )
              }
              throw new NorthstarError('model call was aborted by the provider', 'MODEL_ABORTED')
            }
            break
          default:
            break
        }
      }
    } catch (error) {
      if (externalSignal.aborted) throw abortError(externalSignal)
      if (error instanceof NorthstarError) throw error
      if (controller.signal.aborted) {
        throw new NorthstarError(
          `model call exceeded the ${this.#config.review.timeoutSeconds}s review timeout`,
          'MODEL_TIMEOUT',
          { cause: error },
        )
      }
      throw new NorthstarError(`model call failed: ${describeError(error)}`, 'MODEL_ERROR', { cause: error })
    } finally {
      clearTimeout(timer)
    }
    if (text.trim() === '') {
      throw new NorthstarError('model returned no text', 'MODEL_EMPTY')
    }
    return {
      text,
      usage: { inputTokens, outputTokens, calls: 1 },
    }
  }
}

/** Resolve `auto` language from the pull request text. */
export function resolveLanguage(setting: RepositoryConfig['language'], pull: PullRequest): OutputLanguage {
  if (setting === 'en' || setting === 'zh') return setting
  const sample = `${pull.title}\n${pull.body}`
  const cjk = (sample.match(/[\u4e00-\u9fff]/g) ?? []).length
  return cjk >= 8 ? 'zh' : 'en'
}

function parseCodeResult(raw: unknown): CodeParseResult {
  const value = isRecord(raw) ? raw : {}
  const summary = requiredString(value.summary, 'summary')
  const risk = value.risk === 'low' || value.risk === 'high' ? value.risk : 'medium'
  if (!Array.isArray(value.findings)) {
    throw new NorthstarError('code response is missing a findings array', 'MODEL_INVALID_SCHEMA')
  }
  const findings: RawFinding[] = []
  let invalid = 0
  for (const entry of value.findings) {
    if (!isRecord(entry)) {
      invalid += 1
      continue
    }
    const severity = SEVERITIES.includes(entry.severity as Severity) ? entry.severity as Severity : undefined
    if (severity === undefined) {
      invalid += 1
      continue
    }
    const category = CATEGORIES.includes(entry.category as Category) ? entry.category as Category : 'maintainability'
    const quote = optionalString(entry.quote)
    const claim = optionalString(entry.claim)
    const impact = optionalString(entry.impact)
    const path = optionalString(entry.path)
    if (quote === undefined || claim === undefined || impact === undefined || path === undefined) {
      invalid += 1
      continue
    }
    const confidenceRaw = typeof entry.confidence === 'number' && Number.isFinite(entry.confidence) ? entry.confidence : 0.5
    const line = typeof entry.line === 'number' && Number.isInteger(entry.line) && entry.line > 0 ? entry.line : undefined
    findings.push({
      severity,
      category,
      confidence: clamp(confidenceRaw, 0, 1),
      path,
      ...(line === undefined ? {} : { line }),
      quote,
      claim,
      impact,
      ...(optionalString(entry.suggestion) === undefined ? {} : { suggestion: optionalString(entry.suggestion) }),
    })
  }
  return { summary, risk, findings, invalidFindings: invalid }
}

function parseDirectionResult(raw: unknown): DirectionAssessment {
  const value = isRecord(raw) ? raw : {}
  const verdict = value.verdict === 'aligned' || value.verdict === 'neutral' || value.verdict === 'misaligned'
    ? value.verdict
    : 'insufficient_context'
  const maintenanceCost = value.maintenance_cost === 'low' || value.maintenance_cost === 'high'
    ? value.maintenance_cost
    : 'medium'
  const signals: DirectionSignal[] = []
  if (Array.isArray(value.signals)) {
    for (const entry of value.signals) {
      if (!isRecord(entry)) continue
      const kind = entry.kind === 'roadmap' || entry.kind === 'docs' || entry.kind === 'release'
        || entry.kind === 'history' || entry.kind === 'issue' || entry.kind === 'policy'
        ? entry.kind
        : 'docs'
      const claim = optionalString(entry.claim)
      const quote = optionalString(entry.quote)
      if (claim === undefined || quote === undefined) continue
      signals.push({
        kind,
        claim,
        quote,
        source: optionalString(entry.source) ?? 'repository context',
        ...(optionalString(entry.url) === undefined ? {} : { url: optionalString(entry.url) }),
      })
    }
  }
  const questions = Array.isArray(value.questions)
    ? value.questions
        .map((question) => (typeof question === 'string' ? question.trim() : ''))
        .filter((question) => question !== '')
        .slice(0, 3)
        .map((question) => truncateText(question, 500))
    : []
  return {
    verdict,
    summary: optionalString(value.summary) ?? 'No direction assessment was produced.',
    signals,
    questions,
    maintenanceCost,
    ...(optionalString(value.brief) === undefined ? {} : { brief: truncateText(optionalString(value.brief) as string, 1_800) }),
  }
}

function requiredString(value: unknown, field: string): string {
  const result = optionalString(value)
  if (result === undefined) throw new NorthstarError(`code response is missing "${field}"`, 'MODEL_INVALID_SCHEMA')
  return result
}

function optionalString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function verifyFindings(
  rawFindings: readonly RawFinding[],
  bundle: DiffBundle,
  settings: NorthstarConfig['review'],
): VerifiedFindings {
  const suppressed = new Map<string, number>()
  const files = new Map(bundle.files.map((file) => [normalizePath(file.filename), file]))
  const seen = new Set<string>()
  const accepted: Finding[] = []
  const add = (reason: string): void => {
    suppressed.set(reason, (suppressed.get(reason) ?? 0) + 1)
  }

  for (const raw of rawFindings) {
    const path = normalizePath(raw.path)
    const file = files.get(path)
    if (file === undefined) {
      add('finding names a file that is not part of this pull request')
      continue
    }
    const included = bundle.included.find((entry) => normalizePath(entry.filename) === path)
    if (included?.patch === undefined) {
      add('finding is outside the reviewed diff budget')
      continue
    }
    if (SEVERITY_RANK[raw.severity] > SEVERITY_RANK[settings.minimumSeverity]) {
      add('below severity floor')
      continue
    }
    if (raw.confidence < settings.minConfidence) {
      add('below confidence floor')
      continue
    }
    const line = locateQuote(included.patch, raw.quote)
    if (line === undefined) {
      add('quote not found on an added line')
      continue
    }
    const quote = truncateText(raw.quote.replace(/\s+/g, ' ').trim(), 400)
    const fingerprint = shortHash(`${path}|${raw.category}|${normalizeForMatch(raw.claim).toLowerCase()}`, 16)
    if (seen.has(fingerprint)) {
      add('duplicate finding')
      continue
    }
    seen.add(fingerprint)
    accepted.push({
      severity: raw.severity,
      category: raw.category,
      confidence: raw.confidence,
      path: file.filename,
      line,
      quote,
      claim: raw.claim,
      impact: raw.impact,
      ...(raw.suggestion === undefined ? {} : { suggestion: raw.suggestion }),
      fingerprint,
    })
  }

  accepted.sort((left, right) => {
    if (left.severity !== right.severity) return SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity]
    return right.confidence - left.confidence
  })
  const capped = accepted.slice(0, settings.maxFindings)
  if (accepted.length > capped.length) {
    suppressed.set('finding limit reached', accepted.length - capped.length)
  }
  return { findings: capped, suppressed }
}

function verifyDirection(
  assessment: DirectionAssessment,
  dossier: Dossier,
  pull: PullRequest,
): { assessment: DirectionAssessment; dropped: number; invalidatedVerdict: boolean } {
  const evidence = directionEvidence(dossier, pull)
  const signals: DirectionSignal[] = []
  let dropped = 0
  for (const signal of assessment.signals) {
    const quote = normalizeForMatch(signal.quote)
    if (quote.length < 10) {
      dropped += 1
      continue
    }
    const match = evidence.find((entry) => {
      if (!normalizeForMatch(entry.text).includes(quote)) return false
      if (signal.source === 'repository context') return true
      return entry.source === signal.source || entry.source.endsWith(`/${signal.source}`) || signal.source.endsWith(`/${entry.source}`)
    }) ?? evidence.find((entry) => normalizeForMatch(entry.text).includes(quote))
    if (match === undefined) {
      dropped += 1
      continue
    }
    signals.push({
      ...signal,
      source: match.source,
      ...(signal.url === undefined && match.url !== undefined ? { url: match.url } : {}),
    })
  }
  const invalidatedVerdict = (assessment.verdict === 'aligned' || assessment.verdict === 'misaligned') && signals.length === 0
  return {
    assessment: {
      ...assessment,
      signals,
      verdict: invalidatedVerdict ? 'insufficient_context' : assessment.verdict,
    },
    dropped,
    invalidatedVerdict,
  }
}

function directionEvidence(dossier: Dossier, pull: PullRequest): DirectionEvidence[] {
  const evidence: DirectionEvidence[] = []
  const repo = dossier.repository
  evidence.push({
    source: 'repository metadata',
    text: [repo.fullName, repo.description, repo.language, repo.license, repo.topics.join(' ')].join('\n'),
    ...(repo.url === '' ? {} : { url: repo.url }),
  })
  if (dossier.readme !== undefined) {
    evidence.push({ source: dossier.readme.path, text: dossier.readme.text, ...(dossier.readme.url === '' ? {} : { url: dossier.readme.url }) })
  }
  for (const doc of dossier.docs) {
    evidence.push({ source: doc.path, text: doc.text, ...(doc.url === '' ? {} : { url: doc.url }) })
  }
  evidence.push({
    source: 'recent releases',
    text: dossier.releases.map((release) => `${release.name} ${release.body}`).join('\n\n'),
  })
  evidence.push({
    source: 'recent merged pull requests',
    text: dossier.mergedPulls.map((entry) => `#${entry.number} ${entry.title} ${entry.labels.join(' ')}`).join('\n'),
  })
  evidence.push({
    source: 'recent reverts',
    text: dossier.revertedPulls.map((entry) => `#${entry.number} ${entry.title}`).join('\n'),
  })
  evidence.push({
    source: 'open issues',
    text: dossier.openIssues.map((entry) => `#${entry.number} ${entry.title} ${entry.labels.join(' ')}`).join('\n'),
  })
  evidence.push({
    source: 'recent commits',
    text: dossier.commits.map((entry) => entry.message).join('\n'),
  })
  if (dossier.related !== undefined) {
    evidence.push({
      source: 'related work',
      text: dossier.related.map((entry) => `#${entry.number} ${entry.title}`).join('\n'),
    })
  }
  if (dossier.brief !== undefined) {
    evidence.push({ source: 'previous trajectory brief', text: dossier.brief.text })
  }
  evidence.push({
    source: 'pull request',
    text: `${pull.title}\n${pull.body}`,
    ...(pull.url === '' ? {} : { url: pull.url }),
  })
  return evidence
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '')
}

export function deriveVerdict(input: {
  readonly findings: readonly Finding[]
  readonly featureSettings: FeatureSettings
  readonly codeAssessed: boolean
  readonly direction?: DirectionAssessment
  readonly truncated: boolean
  readonly codeFailed: boolean
  readonly filesReviewed: number
}): ReviewVerdict {
  if (input.findings.some((finding) => finding.severity === 'blocker' || finding.severity === 'major')) {
    return 'changes_required'
  }
  if (input.direction?.verdict === 'misaligned') return 'needs_review'
  if (input.findings.length > 0) return 'needs_review'
  if (input.direction?.verdict === 'neutral' && !input.codeAssessed) return 'needs_review'
  if (!input.featureSettings.code) return 'needs_review'
  if (input.codeFailed) return 'insufficient_context'
  if (input.truncated || input.filesReviewed === 0) return 'insufficient_context'
  return 'no_concerns'
}

function directionRisk(direction: DirectionAssessment | undefined): 'low' | 'medium' | 'high' {
  if (direction === undefined) return 'medium'
  if (direction.verdict === 'misaligned' || direction.maintenanceCost === 'high') return 'high'
  if (direction.maintenanceCost === 'medium') return 'medium'
  return 'low'
}

function describeError(error: unknown): string {
  if (error instanceof NorthstarError) return `${error.code}: ${error.message}`
  return error instanceof Error ? error.message : String(error)
}

/** Re-exported helper used by tests. */
export { verifyFindings as verifyFindingsForTest, verifyDirection as verifyDirectionForTest }
