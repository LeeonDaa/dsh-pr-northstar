/** Provider selection shared by the watcher and the manual tools. */
import { GitHubProvider } from './github.js';
import { GitCodeProvider } from './gitcode.js';
/**
 * Create the provider adapter for a repository.
 *
 * @param repository - resolved repository configuration.
 * @param token - resolved access token.
 * @returns the matching provider adapter.
 */
export const createProvider = (repository, token) => {
    const common = {
        token,
        ...(repository.baseUrl === undefined ? {} : { baseUrl: repository.baseUrl }),
    };
    if (repository.provider === 'github')
        return new GitHubProvider(common);
    return new GitCodeProvider(common);
};
export { GitHubProvider } from './github.js';
export { GitCodeProvider } from './gitcode.js';
