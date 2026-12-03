/**
 * Token resolution for repository hosts.
 *
 * Tokens are read at review time, never stored in plugin config files by this
 * module, and never included in errors. A file source exists for environments
 * that cannot inject environment variables into an already-running Harness.
 */
import type { RepositoryConfig } from './types.js';
/** One resolved token and its non-sensitive source label. */
export interface ResolvedToken {
    readonly token: string;
    readonly source: string;
}
/** Injectable environment and file reader for tests. */
export interface TokenResolutionOptions {
    readonly env?: NodeJS.ProcessEnv;
    readonly readFile?: (path: string) => string;
}
/**
 * Resolve a repository token from its file or environment source.
 *
 * @param repository - resolved repository configuration.
 * @param options - optional environment and file-reader overrides.
 * @returns the token and a source label suitable for logs.
 * @throws {NorthstarError} when no source is configured or the source is empty.
 */
export declare function resolveToken(repository: RepositoryConfig, options?: TokenResolutionOptions): ResolvedToken;
