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
import type { PluginContext } from './types.js';
/** Cordis plugin name used in logs and diagnostics. */
export declare const name = "pr-northstar";
/** Services this plugin cannot activate without. */
export declare const inject: readonly ["llm", "tools"];
/**
 * Cordis plugin entry.
 *
 * @param ctx - Host context with the model and tool services.
 * @param rawConfig - loader-provided plugin config, validated here.
 */
export declare function apply(ctx: PluginContext, rawConfig: unknown): void;
export type { NorthstarConfig, RepositoryConfig, FeatureSettings, ReviewSettings, AutoReviewSettings, } from './types.js';
export { resolveConfig } from './config.js';
export { Northstar } from './northstar.js';
