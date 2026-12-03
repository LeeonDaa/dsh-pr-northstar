/**
 * Token resolution for repository hosts.
 *
 * Tokens are read at review time, never stored in plugin config files by this
 * module, and never included in errors. A file source exists for environments
 * that cannot inject environment variables into an already-running Harness.
 */

import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { RepositoryConfig } from './types.js'
import { NorthstarError } from './util.js'

/** One resolved token and its non-sensitive source label. */
export interface ResolvedToken {
  readonly token: string
  readonly source: string
}

/** Injectable environment and file reader for tests. */
export interface TokenResolutionOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly readFile?: (path: string) => string
}

/**
 * Resolve a repository token from its file or environment source.
 *
 * @param repository - resolved repository configuration.
 * @param options - optional environment and file-reader overrides.
 * @returns the token and a source label suitable for logs.
 * @throws {NorthstarError} when no source is configured or the source is empty.
 */
export function resolveToken(repository: RepositoryConfig, options: TokenResolutionOptions = {}): ResolvedToken {
  const env = options.env ?? process.env
  const readFile = options.readFile ?? ((path: string) => readFileSync(path, 'utf8'))
  if (repository.tokenFile !== undefined) {
    const path = expandHome(repository.tokenFile)
    let token = ''
    try {
      token = readFile(path).trim()
    } catch (error) {
      throw new NorthstarError(
        `cannot read token file for ${repository.id} at ${path}: ${error instanceof Error ? error.message : String(error)}`,
        'TOKEN_FILE',
        { cause: error },
      )
    }
    if (token === '') {
      throw new NorthstarError(`token file for ${repository.id} is empty: ${path}`, 'TOKEN_FILE')
    }
    warnAboutPermissions(repository.id, path)
    return { token, source: `file:${path}` }
  }
  const token = env[repository.tokenEnv]?.trim() ?? ''
  if (token === '') {
    throw new NorthstarError(
      `no token for ${repository.id}: set ${repository.tokenEnv} or configure repositories[].tokenFile`,
      'TOKEN_MISSING',
    )
  }
  return { token, source: `env:${repository.tokenEnv}` }
}

function expandHome(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  return isAbsolute(path) ? path : join(process.cwd(), path)
}

function warnAboutPermissions(id: string, path: string): void {
  try {
    const mode = statSync(path).mode & 0o777
    if ((mode & 0o077) !== 0) {
      process.stderr.write(
        `[pr-northstar] warning: token file for ${id} is readable by group or others (mode ${mode.toString(8)}); use chmod 600 ${path}\n`,
      )
    }
  } catch {
    // The file was already read successfully; a stat race is not actionable.
  }
}
