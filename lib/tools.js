/**
 * Model-facing tools.
 *
 * The tools are deliberately thin: they validate a target, delegate to the
 * runtime, and render the review text. All policy, budget, and publication
 * decisions stay in the runtime so a manual call cannot bypass them.
 */
import { NorthstarError } from './util.js';
const REVIEW_PARAMETERS = {
    type: 'object',
    additionalProperties: false,
    properties: {
        provider: {
            type: 'string',
            enum: ['github', 'gitcode'],
            description: 'Hosting provider that owns the pull request.',
        },
        owner: {
            type: 'string',
            description: 'Repository owner or GitCode namespace.',
        },
        repo: {
            type: 'string',
            description: 'Repository name without the owner.',
        },
        number: {
            type: 'integer',
            minimum: 1,
            description: 'Pull request number shown on the host.',
        },
        post: {
            type: 'boolean',
            description: 'Publish or update the single sticky review comment. Defaults to false; a true value is a public action.',
        },
        force: {
            type: 'boolean',
            description: 'Review again when the current head already has a recorded review. Defaults to false.',
        },
    },
    required: ['provider', 'owner', 'repo', 'number'],
};
const REVIEW_OUTPUT = {
    type: 'object',
    additionalProperties: true,
    properties: {
        markdown: { type: 'string', description: 'Rendered review text.' },
        verdict: { type: 'string' },
        risk: { type: 'string' },
        headSha: { type: 'string' },
        posted: { type: 'boolean' },
        dryRun: { type: 'boolean' },
        commentUrl: { type: 'string' },
        findings: { type: 'integer' },
        summary: { type: 'string' },
        url: { type: 'string' },
    },
    required: ['markdown', 'verdict', 'headSha', 'posted', 'dryRun'],
};
const STATUS_OUTPUT = {
    type: 'object',
    additionalProperties: true,
    properties: {
        plugin: { type: 'object', additionalProperties: true },
        repositories: { type: 'array', items: { type: 'object', additionalProperties: true } },
    },
    required: ['plugin', 'repositories'],
};
function textblock(text) {
    return [{ type: 'text', text }];
}
function readString(value, field) {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new NorthstarError(`"${field}" is required and must be a non-empty string`, 'TOOL_INPUT');
    }
    return value.trim();
}
function readBoolean(value) {
    return value === true;
}
function reviewTarget(args) {
    const provider = readString(args.provider, 'provider');
    if (provider !== 'github' && provider !== 'gitcode') {
        throw new NorthstarError('"provider" must be "github" or "gitcode"', 'TOOL_INPUT');
    }
    const number = args.number;
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 1) {
        throw new NorthstarError('"number" must be a positive integer pull request number', 'TOOL_INPUT');
    }
    return {
        provider,
        owner: readString(args.owner, 'owner'),
        repo: readString(args.repo, 'repo'),
        number,
    };
}
function reviewDefinition(host) {
    return {
        name: 'pr_northstar_review',
        description: 'Review a configured GitHub or GitCode pull request against both its diff and the repository\'s current trajectory. '
            + 'Use this to inspect a specific PR, re-run a review after new commits, or publish the sticky review comment. '
            + 'The review is evidence-bound: findings come only from added diff lines, and direction claims only from quoted repository context. '
            + 'By default it is a dry run and posts nothing; set post:true only when the user wants a public comment.',
        parameters: REVIEW_PARAMETERS,
        isConcurrencySafe: () => false,
        output: {
            schema: REVIEW_OUTPUT,
            render: (_args, value) => {
                const record = typeof value === 'object' && value !== null ? value : {};
                const markdown = typeof record.markdown === 'string' ? record.markdown : JSON.stringify(record, null, 2);
                const suffix = record.posted === true
                    ? `\n\n---\nPublished: ${String(record.commentUrl ?? 'the pull request')}`
                    : record.dryRun === true
                        ? '\n\n---\nDry run: this review was not published.'
                        : '';
                return textblock(`${markdown}${suffix}`);
            },
        },
        async execute(rawArgs, exec) {
            const args = typeof rawArgs === 'object' && rawArgs !== null ? rawArgs : {};
            const target = reviewTarget(args);
            host.findRepository(target);
            const outcome = await host.review(target, {
                signal: exec.signal,
                trigger: 'manual',
                post: readBoolean(args.post),
                force: readBoolean(args.force),
            });
            return {
                markdown: outcome.markdown,
                verdict: outcome.verdict,
                risk: outcome.risk,
                headSha: outcome.headSha,
                posted: outcome.posted !== undefined,
                dryRun: outcome.dryRun,
                ...(outcome.posted === undefined ? {} : { commentUrl: outcome.posted.url }),
                findings: outcome.findings.length,
                summary: outcome.summary,
                url: outcome.pull.url,
            };
        },
    };
}
function statusDefinition(host) {
    return {
        name: 'pr_northstar_status',
        description: 'Inspect PR Northstar runtime status: configured repositories, automatic review state, daily budget use, '
            + 'last scan errors, in-flight reviews, and the cached trajectory brief. Does not call the network or post anything.',
        parameters: {
            type: 'object',
            additionalProperties: false,
            properties: {},
        },
        isConcurrencySafe: () => true,
        output: {
            schema: STATUS_OUTPUT,
            render: (_args, value) => textblock(JSON.stringify(value, null, 2)),
        },
        async execute() {
            return host.status();
        },
    };
}
/**
 * Register both tools and return their disposers.
 *
 * @param ctx - plugin context whose tool registry receives the definitions.
 * @param host - runtime operations.
 * @returns disposers for every registration.
 */
export function registerTools(ctx, host) {
    const disposers = [];
    const register = (definition) => {
        disposers.push(ctx.effect(() => ctx.tools.register(definition)));
    };
    register(reviewDefinition(host));
    register(statusDefinition(host));
    return disposers;
}
/** Exposed for direct definition tests without a Cordis context. */
export function createToolDefinitions(host) {
    return [reviewDefinition(host), statusDefinition(host)];
}
