/**
 * Model-facing tools.
 *
 * The tools are deliberately thin: they validate a target, delegate to the
 * runtime, and render the review text. All policy, budget, and publication
 * decisions stay in the runtime so a manual call cannot bypass them.
 */
import type { ToolDefinition, PluginContext, ReviewOutcome } from './types.js';
import type { NorthstarStatus, ReviewTarget } from './northstar.js';
/** Operations the tools need from the runtime. */
export interface ToolHost {
    review(target: ReviewTarget, options: {
        readonly signal: AbortSignal;
        readonly trigger: 'manual';
        readonly post: boolean;
        readonly force: boolean;
    }): Promise<ReviewOutcome>;
    status(): NorthstarStatus;
    findRepository(target: ReviewTarget): unknown;
}
/**
 * Register both tools and return their disposers.
 *
 * @param ctx - plugin context whose tool registry receives the definitions.
 * @param host - runtime operations.
 * @returns disposers for every registration.
 */
export declare function registerTools(ctx: PluginContext, host: ToolHost): (() => void)[];
/** Exposed for direct definition tests without a Cordis context. */
export declare function createToolDefinitions(host: ToolHost): ToolDefinition[];
