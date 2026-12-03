/**
 * Configuration resolution and validation for PR Northstar.
 *
 * The plugin receives a loose object from the Cordis loader. This module turns
 * it into a fully resolved, immutable configuration, rejects unknown or
 * ill-typed fields with a path-specific error, and applies defaults in exactly
 * one place. Repository-level policy files may tighten review settings, never
 * loosen credentials, auto-review, or commenting safety.
 */
import type { FeatureSettings, LanguageSetting, NorthstarConfig, RepositoryConfig, Severity } from './types.js';
/** Raised when plugin configuration is structurally invalid. */
export declare class ConfigError extends Error {
    readonly path: string;
    /**
     * @param path - dotted location of the invalid value.
     * @param message - actionable explanation.
     */
    constructor(path: string, message: string);
}
/**
 * Resolve the loose loader config into the plugin's typed configuration.
 *
 * @param raw - value supplied by the Cordis loader; an absent config is treated as an empty object.
 * @returns the fully defaulted configuration.
 * @throws {ConfigError} when a field is unknown, missing, or out of range.
 */
export declare function resolveConfig(raw: unknown): NorthstarConfig;
/** Per-repository settings a committed repository policy file may tighten. */
export interface RepoPolicyOverrides {
    readonly language?: LanguageSetting;
    readonly features?: Partial<FeatureSettings>;
    readonly ignorePaths?: readonly string[];
    readonly maxFindings?: number;
    readonly minConfidence?: number;
    readonly minimumSeverity?: Severity;
    readonly skipLabels?: readonly string[];
    readonly requireLabels?: readonly string[];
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
export declare function parseRepoPolicy(text: string, source: string): RepoPolicyOverrides;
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
export declare function applyRepoPolicy(repository: RepositoryConfig, policy: RepoPolicyOverrides): RepositoryConfig;
/**
 * Return the environment variable a repository token is read from.
 *
 * @param repository - resolved repository configuration.
 * @returns token environment variable name.
 */
export declare function tokenEnvironment(repository: RepositoryConfig): string;
