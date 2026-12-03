/**
 * Model prompts for the two review passes.
 *
 * Prompts are evidence contracts, not personality prompts: every requested
 * field exists so the deterministic verifier can accept or discard a claim.
 * Pull request text, diffs, and repository documents are always wrapped as
 * untrusted data, because a pull request author controls all three.
 */
import type { DirectionAssessment, FeatureSettings, Finding } from './types.js';
/** Resolved language instruction for generated prose. */
export type OutputLanguage = 'en' | 'zh';
/** One prompt pair. */
export interface PromptPair {
    readonly system: string;
    readonly user: string;
}
/** Inputs shared by both passes. */
export interface PromptContext {
    readonly repository: string;
    readonly pullText: string;
    readonly diffText: string;
    readonly fileList: string;
    readonly repoContext: string;
    readonly priorReview: string;
    readonly language: OutputLanguage;
    readonly features: FeatureSettings;
    readonly maxFindings: number;
}
/**
 * Build the code-review pass prompt.
 *
 * @param context - repository frame, pull request, fitted diff, and prior review.
 * @returns system and user messages.
 */
export declare function codePrompt(context: PromptContext): PromptPair;
/**
 * Build the repository-direction pass prompt.
 *
 * @param context - dossier, pull request, diff, and prior review.
 * @returns system and user messages.
 */
export declare function directionPrompt(context: PromptContext): PromptPair;
/** Repair instruction appended when a model response is not valid JSON. */
export declare const JSON_REPAIR_INSTRUCTION = "Your previous answer was not a valid JSON object. Return only one JSON object matching the schema. Do not use a code fence and do not add explanation.";
/** Parse a raw code-pass object into unverified findings. */
export interface RawCodeResult {
    readonly summary: string;
    readonly risk: 'low' | 'medium' | 'high';
    readonly reviewEffortMinutes?: number;
    readonly findings: readonly Omit<Finding, 'fingerprint'>[];
}
/** Parse a raw direction-pass object into an unverified assessment. */
export type RawDirectionResult = DirectionAssessment;
