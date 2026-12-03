/**
 * PR Northstar — a trajectory-aware pull-request review plugin for DeepSeek
 * Harness.
 *
 * The plugin is a Host-only bundle: it registers two tools and, when enabled,
 * a background watcher that reviews new commits on configured GitHub or
 * GitCode pull requests and maintains one sticky review comment per PR.
 *
 * @module dsh-pr-northstar
 */

import { resolveConfig } from './config.js'
import { Northstar } from './northstar.js'
import type { Logger, LogLevel, PluginContext } from './types.js'

/** Cordis plugin name used in logs and diagnostics. */
export const name = 'pr-northstar'

/** Services this plugin cannot activate without. */
export const inject = ['llm', 'tools'] as const

const LEVEL_ORDER: Record<LogLevel, number> = {
  silent: 0,
  error: 1,
  warn: 2,
  info: 3,
  debug: 4,
}

function loggerFor(ctx: PluginContext, level: LogLevel): Logger | undefined {
  if (level === 'silent') return undefined
  const sink = typeof ctx.logger === 'function' ? ctx.logger('pr-northstar') : ctx.logger
  if (sink === undefined) return undefined
  const threshold = LEVEL_ORDER[level]
  return {
    debug: (...args) => {
      if (threshold >= LEVEL_ORDER.debug) sink.debug(...args)
    },
    info: (...args) => {
      if (threshold >= LEVEL_ORDER.info) sink.info(...args)
    },
    warn: (...args) => {
      if (threshold >= LEVEL_ORDER.warn) sink.warn(...args)
    },
    error: (...args) => {
      if (threshold >= LEVEL_ORDER.error) sink.error(...args)
    },
  }
}

/**
 * Cordis plugin entry.
 *
 * @param ctx - Host context with the model and tool services.
 * @param rawConfig - loader-provided plugin config, validated here.
 */
export function apply(ctx: PluginContext, rawConfig: unknown): void {
  const config = resolveConfig(rawConfig)
  const logger = loggerFor(ctx, config.logLevel)
  const northstar = new Northstar({ ctx, config, ...(logger === undefined ? {} : { logger }) })
  ctx.effect(() => northstar.start())
}

export type {
  NorthstarConfig,
  RepositoryConfig,
  FeatureSettings,
  ReviewSettings,
  AutoReviewSettings,
} from './types.js'
export { resolveConfig } from './config.js'
export { Northstar } from './northstar.js'
