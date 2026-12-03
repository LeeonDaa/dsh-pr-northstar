/**
 * PR Northstar orchestration: repository lookup, policy loading, review
 * execution, sticky-comment publication, durable memory, and the auto-review
 * watcher.
 *
 * This module is the only place that knows about both hosting providers and
 * DSH publication. The engine and context modules remain transport-free.
 */

import { applyRepoPolicy, parseRepoPolicy } from './config.js'
import { collectDossier } from './context.js'
import { resolveToken } from './credentials.js'
import { ReviewEngine, type PriorReview } from './engine.js'
import { HttpError } from './http.js'
import { createProvider, type ProviderFactory } from './providers/index.js'
import { findStickyComment } from './render.js'
import { StateStore } from './state.js'
import { registerTools } from './tools.js'
import type {
  CommentRef,
  Logger,
  NorthstarConfig,
  PluginContext,
  ProviderId,
  PullProvider,
  PullRef,
  PullRequest,
  RepositoryConfig,
  RepositoryInfo,
  ReviewOutcome,
  ReviewTrigger,
} from './types.js'
import {
  abortError,
  firstString,
  formatDuration,
  NorthstarError,
  redactSecrets,
  sleep,
} from './util.js'

/** Address of one pull request accepted by the manual tool. */
export interface ReviewTarget {
  readonly provider: ProviderId
  readonly owner: string
  readonly repo: string
  readonly number: number
}

/** Options for one review execution. */
export interface ReviewExecutionOptions {
  readonly signal: AbortSignal
  readonly trigger: ReviewTrigger
  readonly post: boolean
  readonly force: boolean
  readonly effectiveRepository?: RepositoryConfig
  readonly repositoryInfo?: RepositoryInfo
  readonly provider?: PullProvider
  readonly token?: string
}

/** Summary of one automatic scan pass. */
export interface ScanSummary {
  readonly startedAt: string
  readonly finishedAt: string
  readonly repositories: number
  readonly openPulls: number
  readonly reviewed: readonly { readonly repository: string; readonly number: number; readonly verdict: string; readonly posted: boolean }[]
  readonly skipped: number
  readonly errors: readonly { readonly repository: string; readonly message: string }[]
}

/** Status returned by the `pr_northstar_status` tool. */
export interface NorthstarStatus {
  readonly plugin: {
    readonly version: string
    readonly model: string
    readonly stateFile: string
    readonly stateError?: string
    readonly autoLoop: boolean
    readonly inFlight: readonly string[]
  }
  readonly repositories: readonly {
    readonly id: string
    readonly provider: ProviderId
    readonly autoReview: boolean
    readonly comment: boolean
    readonly dryRun: boolean
    readonly intervalSeconds: number
    readonly baselineAt?: string
    readonly lastScanAt?: string
    readonly lastError?: string
    readonly budget?: { readonly day: string; readonly count: number }
    readonly reviewedPullRequests: number
    readonly brief?: string
  }[]
}

const PLUGIN_VERSION = '0.1.0'

/**
 * Long-lived plugin runtime. One instance owns one resolved plugin config and
 * one durable state file for the lifetime of the plugin fiber.
 */
export class Northstar {
  readonly #ctx: PluginContext
  readonly #config: NorthstarConfig
  readonly #logger?: Logger
  readonly #factory: ProviderFactory
  readonly #engine: ReviewEngine
  readonly #state?: StateStore
  readonly #stateError?: string
  readonly #inFlight = new Map<string, AbortController>()
  readonly #viewerCache = new Map<string, string>()
  #watcherStop?: () => Promise<void>
  #autoLoop = false
  #started = false

  /**
   * @param options - plugin context, resolved config, logger, and test seams.
   */
  constructor(options: {
    readonly ctx: PluginContext
    readonly config: NorthstarConfig
    readonly logger?: Logger
    readonly providerFactory?: ProviderFactory
    readonly state?: StateStore
    readonly now?: () => Date
  }) {
    this.#ctx = options.ctx
    this.#config = options.config
    this.#logger = options.logger
    this.#factory = options.providerFactory ?? createProvider
    this.#engine = new ReviewEngine({ llm: options.ctx.llm, config: options.config, ...(options.logger === undefined ? {} : { logger: options.logger }) })
    if (options.state !== undefined) {
      this.#state = options.state
    } else {
      try {
        this.#state = new StateStore(options.config.stateDir, options.logger)
      } catch (error) {
        this.#stateError = error instanceof Error ? error.message : String(error)
        this.#logger?.error(`[pr-northstar] ${this.#stateError}; automatic review is disabled because state cannot be persisted`)
      }
    }
    if (!this.#config.features.code && !this.#config.features.direction) {
      throw new NorthstarError('both review passes are disabled; enable features.code or features.direction', 'CONFIG_NO_PASSES')
    }
  }

  /**
   * Register tools and start the automatic watcher.
   *
   * @returns cleanup for both registrations.
   */
  start(): () => Promise<void> {
    if (this.#started) {
      throw new NorthstarError('PR Northstar was started twice', 'ALREADY_STARTED')
    }
    this.#started = true
    const toolDisposers = this.#registerTools()
    this.#watcherStop = this.#startWatcher()
    const autoRepos = this.#config.repositories.filter((repository) => repository.enabled && repository.autoReview.enabled)
    this.#logger?.info(
      `[pr-northstar] v${PLUGIN_VERSION} ready: ${this.#config.repositories.length} repository config(s), `
        + `${autoRepos.length} auto-review enabled, model ${this.#config.model.provider}/${this.#config.model.model}, `
        + `state ${this.#state?.file ?? 'unavailable'}`,
    )
    return async () => {
      for (const dispose of toolDisposers) dispose()
      await this.#watcherStop?.()
    }
  }

  #registerTools(): (() => void)[] {
    return registerTools(this.#ctx, {
      review: (target, options) => this.review(target, options),
      status: () => this.status(),
      findRepository: (target) => this.#findRepository(target),
    })
  }

  /**
   * Review one configured pull request.
   *
   * @param target - provider and repository coordinates plus PR number.
   * @param options - cancellation, trigger, publication, and test seams.
   * @returns the verified review.
   */
  async review(target: ReviewTarget, options: ReviewExecutionOptions): Promise<ReviewOutcome> {
    const baseRepository = this.#findRepository(target)
    const configured = options.effectiveRepository ?? baseRepository
    if (!configured.enabled) {
      throw new NorthstarError(`repository ${baseRepository.id} is disabled`, 'REPOSITORY_DISABLED')
    }
    if (!configured.features.code && !configured.features.direction) {
      throw new NorthstarError(`repository ${baseRepository.id} has both review passes disabled`, 'REPOSITORY_NO_PASSES')
    }
    if (options.post && this.#state === undefined) {
      throw new NorthstarError(
        `state is unavailable (${this.#stateError ?? 'unknown error'}); refusing to post without a dedupe anchor`,
        'STATE_UNAVAILABLE',
      )
    }
    const ref: PullRef = {
      provider: target.provider,
      owner: target.owner,
      repo: target.repo,
      number: target.number,
    }
    const inFlightKey = `${baseRepository.id}#${target.number}`
    if (this.#inFlight.has(inFlightKey)) {
      throw new NorthstarError(
        `a review of ${target.owner}/${target.repo}#${target.number} is already running`,
        'REVIEW_IN_PROGRESS',
      )
    }
    const controller = new AbortController()
    this.#inFlight.set(inFlightKey, controller)
    const signal = combineSignals(options.signal, controller.signal)
    const started = Date.now()
    try {
      let token = options.token ?? ''
      let provider = options.provider
      if (provider === undefined) {
        const resolved = resolveToken(baseRepository)
        token = resolved.token
        provider = this.#factory(baseRepository, token)
        this.#logger?.debug(`[pr-northstar] ${baseRepository.id}: using token from ${resolved.source}`)
      } else if (token === '') {
        token = resolveToken(baseRepository).token
      }
      const repositoryInfo = options.repositoryInfo ?? await provider.getRepository(baseRepository, signal)
      let effective = options.effectiveRepository
      if (effective === undefined) {
        const policy = await this.#loadPolicy(provider, baseRepository, repositoryInfo.defaultBranch, signal)
        effective = applyRepoPolicy(baseRepository, policy)
      }
      const pull = await provider.getPull(ref, signal)
      const priorState = this.#state?.pull(baseRepository.id, pull.number)
      const prior = priorState === undefined
        ? undefined
        : toPriorReview(priorState)
      if (!options.force && priorState?.reviewedAt !== undefined && priorState.headSha === pull.headSha
        && !(priorState.dryRun === true && options.post)) {
        throw new NorthstarError(
          `pull request ${pull.url} was already reviewed at ${pull.headSha.slice(0, 12)}; pass force:true to review again`,
          'ALREADY_REVIEWED',
        )
      }
      if (options.trigger !== 'manual' && this.#state !== undefined) {
        if (!this.#state.consumeBudget(baseRepository.id, effective.autoReview.perDayLimit)) {
          throw new NorthstarError(
            `daily auto-review budget (${effective.autoReview.perDayLimit}) exhausted for ${baseRepository.id}`,
            'BUDGET_EXHAUSTED',
          )
        }
      }
      const cachedBrief = effective.features.memory ? this.#state?.repository(baseRepository.id).brief : undefined
      const dossier = await collectDossier(
        provider,
        { provider: baseRepository.provider, owner: baseRepository.owner, repo: baseRepository.repo },
        pull,
        {
          settings: effective.review,
          maxDocuments: 8,
          includeRelated: effective.features.direction,
          ...(cachedBrief === undefined ? {} : { cachedBrief }),
          repository: repositoryInfo,
        },
        signal,
      )
      const files = await provider.listFiles(ref, signal)
      const reviewPull = withFileStats(pull, files)
      const outcome = await this.#engine.review({
        repositoryConfig: effective,
        pull: reviewPull,
        files,
        dossier,
        ...(prior === undefined ? {} : { prior }),
        signal,
        trigger: options.trigger,
        dryRun: !options.post,
      })
      let posted: CommentRef | undefined
      const existingCommentId = this.#state?.pull(baseRepository.id, pull.number)?.commentId
      const quietSkip = options.post
        && effective.review.quietWhenClean
        && outcome.verdict === 'no_concerns'
        && existingCommentId === undefined
      if (options.post && !quietSkip) {
        posted = await this.#publish(provider, ref, baseRepository.id, outcome.markdown, token, signal)
      }
      const markdown = redactSecrets(outcome.markdown, [token])
      const completed: ReviewOutcome = {
        ...outcome,
        markdown,
        dryRun: !options.post,
        ...(posted === undefined ? {} : { posted }),
      }
      if (this.#state !== undefined && (options.post || options.trigger !== 'manual')) {
        this.#state.recordReview(baseRepository.id, reviewPull.number, {
          headSha: reviewPull.headSha,
          verdict: completed.verdict,
          summary: completed.summary,
          findings: completed.findings.map((finding) => ({ fingerprint: finding.fingerprint, claim: finding.claim })),
          ...(posted === undefined ? {} : { commentId: posted.id, commentUrl: posted.url }),
          ...(options.post ? {} : { dryRun: true }),
        })
        if (completed.direction?.brief !== undefined && effective.features.memory) {
          this.#state.saveBrief(baseRepository.id, completed.direction.brief, dossier.headSha)
        }
        this.#state.prune(baseRepository.id)
      }
      this.#logger?.debug(
        `[pr-northstar] ${baseRepository.id}#${pull.number} completed in ${formatDuration(Date.now() - started)}`
          + `${posted === undefined ? '' : `, comment ${posted.url}`}`,
      )
      return completed
    } catch (error) {
      if (options.signal.aborted) throw abortError(options.signal)
      if (this.#state !== undefined && options.trigger !== 'manual') {
        this.#state.setLastError(baseRepository.id, error instanceof Error ? error.message : String(error))
      }
      throw error
    } finally {
      this.#inFlight.delete(inFlightKey)
    }
  }

  async #loadPolicy(
    provider: PullProvider,
    repository: RepositoryConfig,
    ref: string,
    signal: AbortSignal,
  ): Promise<ReturnType<typeof parseRepoPolicy>> {
    const text = await provider.getFile(repository, repository.repoConfigPath, ref, signal)
    if (text === undefined || text.trim() === '') return {}
    try {
      return parseRepoPolicy(text, `${repository.id}:${repository.repoConfigPath}`)
    } catch (error) {
      throw new NorthstarError(
        `repository policy ${repository.repoConfigPath} is invalid for ${repository.id}: ${error instanceof Error ? error.message : String(error)}`,
        'REPOSITORY_POLICY_INVALID',
        { cause: error },
      )
    }
  }

  async #publish(
    provider: PullProvider,
    ref: PullRef,
    repositoryId: string,
    markdown: string,
    token: string,
    signal: AbortSignal,
  ): Promise<CommentRef> {
    const body = redactSecrets(markdown, [token])
    const saved = this.#state?.pull(repositoryId, ref.number)
    let existing: CommentRef | undefined = saved?.commentId === undefined
      ? undefined
      : { id: saved.commentId, url: saved.commentUrl ?? '' }
    if (existing === undefined) {
      const viewer = await this.#viewer(provider, repositoryId, signal)
      const comments = await provider.listComments(ref, signal)
      const found = findStickyComment(comments, viewer)
      if (found !== undefined && viewer !== '') {
        existing = { id: found.id, url: found.url ?? '' }
      } else if (found !== undefined) {
        this.#logger?.warn(
          `[pr-northstar] ${repositoryId}#${ref.number}: found a stale sticky marker but could not verify its author; creating a fresh comment`,
        )
      }
    }
    if (existing !== undefined) {
      try {
        const updated = await provider.updateComment(ref, existing.id, body, signal)
        return { id: firstString(updated.id, existing.id), url: firstString(updated.url, existing.url ?? '') }
      } catch (error) {
        if (!(error instanceof HttpError) || (error.status !== 404 && error.status !== 410)) throw error
        this.#logger?.warn(`[pr-northstar] ${repositoryId}#${ref.number}: stored comment no longer exists; replacing it`)
        try {
          await provider.deleteComment(ref, existing.id, signal)
        } catch {
          // The comment is already gone; creation below is still safe.
        }
      }
    }
    return provider.createComment(ref, body, signal)
  }

  async #viewer(provider: PullProvider, repositoryId: string, signal: AbortSignal): Promise<string> {
    const cached = this.#viewerCache.get(repositoryId)
    if (cached !== undefined) return cached
    try {
      const viewer = await provider.getViewer(signal)
      this.#viewerCache.set(repositoryId, viewer.login)
      return viewer.login
    } catch (error) {
      if (signal.aborted) throw error
      this.#logger?.warn(`[pr-northstar] ${repositoryId}: cannot resolve viewer identity; sticky comment recovery is limited`)
      return ''
    }
  }

  /**
   * Run one automatic scan over every auto-review repository.
   *
   * @param signal - cancellation from plugin teardown.
   * @returns scanned repository, review, skip, and error counts.
   */
  async scan(signal: AbortSignal): Promise<ScanSummary> {
    const startedAt = new Date()
    const summary = {
      startedAt: startedAt.toISOString(),
      finishedAt: startedAt.toISOString(),
      repositories: 0,
      openPulls: 0,
      reviewed: [] as { repository: string; number: number; verdict: string; posted: boolean }[],
      skipped: 0,
      errors: [] as { repository: string; message: string }[],
    }
    if (this.#state === undefined) {
      summary.errors.push({ repository: '(state)', message: this.#stateError ?? 'state unavailable' })
      return summary
    }
    for (const repository of this.#config.repositories) {
      if (!repository.enabled || !repository.autoReview.enabled) continue
      if (signal.aborted) throw abortError(signal)
      summary.repositories += 1
      try {
        const resolved = resolveToken(repository)
        const provider = this.#factory(repository, resolved.token)
        const info = await provider.getRepository(repository, signal)
        const policy = await this.#loadPolicy(provider, repository, info.defaultBranch, signal)
        const effective = applyRepoPolicy(repository, policy)
        const pulls = await provider.listOpenPulls(repository, signal)
        summary.openPulls += pulls.length
        const repoState = this.#state.repository(repository.id)
        if (repoState.baselineAt === undefined && !effective.autoReview.reviewExistingOnStart) {
          this.#state.recordBaseline(repository.id, pulls.map((pull) => ({ number: pull.number, headSha: pull.headSha })))
          this.#state.touchScan(repository.id)
          summary.skipped += pulls.length
          this.#logger?.info(`[pr-northstar] ${repository.id}: recorded baseline for ${pulls.length} existing pull request(s); future changes will be reviewed`)
          continue
        }
        let consecutiveErrors = 0
        for (const pull of pulls) {
          if (signal.aborted) throw abortError(signal)
          const skip = this.#skipReason(pull, effective)
          if (skip !== undefined) {
            summary.skipped += 1
            this.#logger?.debug(`[pr-northstar] ${repository.id}#${pull.number}: skipped (${skip})`)
            continue
          }
          const prior = this.#state.pull(repository.id, pull.number)
          const dryRunToLive = prior?.dryRun === true && !effective.autoReview.dryRun
          if (prior?.headSha === pull.headSha && !dryRunToLive) {
            summary.skipped += 1
            continue
          }
          if (prior?.reviewedAt !== undefined && prior.reviewCount >= effective.autoReview.perPrLimit) {
            summary.skipped += 1
            this.#logger?.debug(`[pr-northstar] ${repository.id}#${pull.number}: per-PR review limit reached`)
            continue
          }
          if (this.#inFlight.has(`${repository.id}#${pull.number}`)) {
            summary.skipped += 1
            continue
          }
          const trigger: ReviewTrigger = prior?.reviewedAt === undefined ? 'auto-open' : 'auto-update'
          const post = effective.autoReview.comment && !effective.autoReview.dryRun
          try {
            const outcome = await this.review(
              { provider: repository.provider, owner: repository.owner, repo: repository.repo, number: pull.number },
              {
                signal,
                trigger,
                post,
                force: false,
                effectiveRepository: effective,
                repositoryInfo: info,
                provider,
                token: resolved.token,
              },
            )
            consecutiveErrors = 0
            summary.reviewed.push({
              repository: repository.id,
              number: pull.number,
              verdict: outcome.verdict,
              posted: outcome.posted !== undefined,
            })
          } catch (error) {
            if (signal.aborted) throw error
            const message = error instanceof Error ? error.message : String(error)
            if (error instanceof NorthstarError && error.code === 'BUDGET_EXHAUSTED') {
              summary.errors.push({ repository: repository.id, message })
              this.#state.setLastError(repository.id, message)
              this.#logger?.warn(`[pr-northstar] ${repository.id}: ${message}`)
              break
            }
            consecutiveErrors += 1
            summary.errors.push({ repository: `${repository.id}#${pull.number}`, message })
            this.#state.setLastError(repository.id, message)
            this.#logger?.warn(`[pr-northstar] ${repository.id}#${pull.number}: review failed: ${message}`)
            if (consecutiveErrors >= 2) break
          }
        }
        this.#state.touchScan(repository.id)
      } catch (error) {
        if (signal.aborted) throw error
        const message = error instanceof Error ? error.message : String(error)
        summary.errors.push({ repository: repository.id, message })
        this.#state.setLastError(repository.id, message)
        this.#logger?.warn(`[pr-northstar] ${repository.id}: scan failed: ${message}`)
      }
    }
    summary.finishedAt = new Date().toISOString()
    return summary
  }

  #skipReason(pull: PullRequest, repository: RepositoryConfig): string | undefined {
    const settings = repository.autoReview
    if (pull.state !== 'open') return 'not open'
    if (settings.skipDrafts && pull.draft) return 'draft'
    const labels = pull.labels.map((label) => label.toLowerCase())
    const skip = settings.skipLabels.map((label) => label.toLowerCase()).find((label) => labels.includes(label))
    if (skip !== undefined) return `label ${skip}`
    const required = settings.requireLabels.map((label) => label.toLowerCase())
    if (required.length > 0 && !required.every((label) => labels.includes(label))) return 'required label missing'
    if (pull.author.endsWith('[bot]')) return 'bot author'
    return undefined
  }

  #findRepository(target: ReviewTarget): RepositoryConfig {
    const found = this.#config.repositories.find((repository) => (
      repository.provider === target.provider
      && repository.owner.toLowerCase() === target.owner.toLowerCase()
      && repository.repo.toLowerCase() === target.repo.toLowerCase()
    ))
    if (found === undefined) {
      const configured = this.#config.repositories.map((repository) => repository.id).join(', ') || '(none)'
      throw new NorthstarError(
        `${target.owner}/${target.repo} is not configured for ${target.provider}; configured repositories: ${configured}`,
        'REPOSITORY_NOT_CONFIGURED',
      )
    }
    return found
  }

  /** Return the current runtime and memory status without network calls. */
  status(): NorthstarStatus {
    const repositories = this.#config.repositories.map((repository) => {
      const state = this.#state?.repository(repository.id)
      return {
        id: repository.id,
        provider: repository.provider,
        autoReview: repository.autoReview.enabled,
        comment: repository.autoReview.comment,
        dryRun: repository.autoReview.dryRun,
        intervalSeconds: repository.autoReview.intervalSeconds,
        ...(state?.baselineAt === undefined ? {} : { baselineAt: state.baselineAt }),
        ...(state?.lastScanAt === undefined ? {} : { lastScanAt: state.lastScanAt }),
        ...(state?.lastError === undefined ? {} : { lastError: state.lastError }),
        ...(state?.budget === undefined ? {} : { budget: state.budget }),
        reviewedPullRequests: state === undefined ? 0 : Object.values(state.prs).filter((pull) => pull.reviewedAt !== undefined).length,
        ...(state?.brief === undefined ? {} : { brief: state.brief.text.slice(0, 240) }),
      }
    })
    return {
      plugin: {
        version: PLUGIN_VERSION,
        model: `${this.#config.model.provider}/${this.#config.model.model}`,
        stateFile: this.#state?.file ?? '(unavailable)',
        ...(this.#stateError === undefined ? {} : { stateError: this.#stateError }),
        autoLoop: this.#autoLoop,
        inFlight: [...this.#inFlight.keys()],
      },
      repositories,
    }
  }

  #startWatcher(): () => Promise<void> {
    const autoRepositories = this.#config.repositories.filter((repository) => repository.enabled && repository.autoReview.enabled)
    if (autoRepositories.length === 0) return async () => undefined
    if (this.#state === undefined) {
      this.#logger?.error('[pr-northstar] automatic review is disabled because the state store is unavailable')
      return async () => undefined
    }
    const controller = new AbortController()
    this.#autoLoop = true
    const intervals = autoRepositories.map((repository) => repository.autoReview.intervalSeconds)
    const intervalSeconds = Math.max(30, Math.min(...intervals))
    const loop = (async () => {
      while (!controller.signal.aborted) {
        try {
          const summary = await this.scan(controller.signal)
          if (summary.reviewed.length > 0 || summary.errors.length > 0) {
            this.#logger?.info(
              `[pr-northstar] scan: ${summary.reviewed.length} reviewed, ${summary.skipped} skipped, ${summary.errors.length} error(s)`,
            )
          }
        } catch (error) {
          if (controller.signal.aborted) break
          this.#logger?.error(`[pr-northstar] scan loop failed: ${error instanceof Error ? error.message : String(error)}`)
        }
        try {
          await sleep(intervalSeconds * 1_000, controller.signal)
        } catch {
          break
        }
      }
      this.#autoLoop = false
    })()
    return async () => {
      controller.abort()
      await loop
    }
  }
}

function withFileStats(pull: PullRequest, files: readonly { readonly additions: number; readonly deletions: number }[]): PullRequest {
  if (pull.changedFiles > 0 || files.length === 0) return pull
  return {
    ...pull,
    changedFiles: files.length,
    additions: files.reduce((total, file) => total + file.additions, 0),
    deletions: files.reduce((total, file) => total + file.deletions, 0),
  }
}

function toPriorReview(state: {
  readonly headSha: string
  readonly verdict?: string
  readonly summary?: string
  readonly findings?: readonly { readonly fingerprint: string; readonly claim: string }[]
}): PriorReview {
  return {
    headSha: state.headSha,
    verdict: (state.verdict as PriorReview['verdict']) ?? 'needs_review',
    summary: state.summary ?? '',
    findings: state.findings ?? [],
  }
}

function combineSignals(primary: AbortSignal, secondary: AbortSignal): AbortSignal {
  if (primary.aborted) return primary
  if (secondary.aborted) return secondary
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([primary, secondary])
  const controller = new AbortController()
  const abort = (signal: AbortSignal): void => controller.abort(signal.reason)
  primary.addEventListener('abort', () => abort(primary), { once: true })
  secondary.addEventListener('abort', () => abort(secondary), { once: true })
  return controller.signal
}
