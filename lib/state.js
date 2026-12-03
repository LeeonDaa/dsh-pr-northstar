/**
 * Durable, repository-scoped review memory.
 *
 * The state file is intentionally small and inspectable: the last reviewed
 * head, the sticky comment id, per-PR history, the daily budget, and the
 * trajectory brief. It contains no credentials. Writes are atomic and
 * single-owner so a restart cannot lose the comment anchor and start posting
 * duplicate reviews.
 */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { NorthstarError, truncateText } from './util.js';
const STATE_VERSION = 1;
const MAX_PRS_PER_REPO = 500;
function emptyState() {
    return { version: STATE_VERSION, repos: {} };
}
function emptyRepo() {
    return { prs: {} };
}
function utcDay(now) {
    return now.toISOString().slice(0, 10);
}
/**
 * State store with synchronous, atomic persistence.
 *
 * A missing state file is normal. A corrupt file is quarantined rather than
 * overwritten silently, because losing the comment anchor can produce duplicate
 * public comments.
 */
export class StateStore {
    directory;
    file;
    #state;
    #logger;
    #saveFailed = false;
    /**
     * @param directory - directory that owns `state.json`.
     * @param logger - optional structured logger.
     * @throws {NorthstarError} when the directory cannot be created or read.
     */
    constructor(directory, logger) {
        this.directory = directory;
        this.file = join(directory, 'state.json');
        this.#logger = logger;
        try {
            mkdirSync(directory, { recursive: true, mode: 0o700 });
        }
        catch (error) {
            throw new NorthstarError(`cannot create PR Northstar state directory ${directory}: ${error instanceof Error ? error.message : String(error)}`, 'STATE_DIRECTORY', { cause: error });
        }
        this.#state = this.#read();
    }
    #read() {
        if (!existsSync(this.file))
            return emptyState();
        try {
            const raw = readFileSync(this.file, 'utf8');
            const parsed = JSON.parse(raw);
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
                throw new Error('state root is not an object');
            }
            const record = parsed;
            const repos = record.repos;
            if (typeof repos !== 'object' || repos === null || Array.isArray(repos)) {
                throw new Error('state repos is not an object');
            }
            const normalized = {};
            for (const [key, value] of Object.entries(repos)) {
                if (typeof value !== 'object' || value === null)
                    continue;
                const entry = value;
                const prs = {};
                if (typeof entry.prs === 'object' && entry.prs !== null && !Array.isArray(entry.prs)) {
                    for (const [number, pr] of Object.entries(entry.prs)) {
                        if (typeof pr !== 'object' || pr === null)
                            continue;
                        const pull = pr;
                        if (typeof pull.headSha !== 'string')
                            continue;
                        prs[number] = {
                            headSha: pull.headSha,
                            reviewCount: typeof pull.reviewCount === 'number' ? pull.reviewCount : 0,
                            ...(typeof pull.reviewedAt === 'string' ? { reviewedAt: pull.reviewedAt } : {}),
                            ...(typeof pull.verdict === 'string' ? { verdict: pull.verdict } : {}),
                            ...(typeof pull.summary === 'string' ? { summary: pull.summary } : {}),
                            ...(typeof pull.commentId === 'string' ? { commentId: pull.commentId } : {}),
                            ...(typeof pull.commentUrl === 'string' ? { commentUrl: pull.commentUrl } : {}),
                            ...(pull.baseline === true ? { baseline: true } : {}),
                            ...(pull.dryRun === true ? { dryRun: true } : {}),
                            ...(Array.isArray(pull.findings)
                                ? { findings: pull.findings.filter((finding) => (typeof finding === 'object' && finding !== null
                                        && typeof finding.fingerprint === 'string'
                                        && typeof finding.claim === 'string')) }
                                : {}),
                        };
                    }
                }
                const budget = typeof entry.budget === 'object' && entry.budget !== null
                    ? entry.budget
                    : undefined;
                normalized[key] = {
                    prs,
                    ...(typeof entry.baselineAt === 'string' ? { baselineAt: entry.baselineAt } : {}),
                    ...(typeof entry.lastScanAt === 'string' ? { lastScanAt: entry.lastScanAt } : {}),
                    ...(typeof entry.lastError === 'string' ? { lastError: entry.lastError } : {}),
                    ...(budget === undefined
                        ? {}
                        : {
                            budget: {
                                day: String(budget.day ?? ''),
                                count: typeof budget.count === 'number' ? budget.count : 0,
                            },
                        }),
                    ...(typeof entry.brief === 'object' && entry.brief !== null
                        ? {
                            brief: {
                                text: String(entry.brief.text ?? ''),
                                generatedAt: String(entry.brief.generatedAt ?? ''),
                                headSha: String(entry.brief.headSha ?? ''),
                            },
                        }
                        : {}),
                };
            }
            return { version: STATE_VERSION, repos: normalized };
        }
        catch (error) {
            const quarantine = `${this.file}.corrupt-${Date.now()}`;
            try {
                renameSync(this.file, quarantine);
            }
            catch {
                // The original file remains; the in-memory state is still reset below.
            }
            this.#logger?.warn(`[pr-northstar] state file was invalid and moved to ${quarantine}: ${error instanceof Error ? error.message : String(error)}`);
            return emptyState();
        }
    }
    #repo(id) {
        return this.#state.repos[id] ?? emptyRepo();
    }
    #persist() {
        const body = JSON.stringify(this.#state, null, 2);
        const temp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
        try {
            writeFileSync(temp, body, { encoding: 'utf8', mode: 0o600 });
            try {
                renameSync(temp, this.file);
            }
            catch {
                // Windows may refuse to replace an existing file; a direct write keeps
                // the previous state instead of deleting it before the retry.
                writeFileSync(this.file, body, { encoding: 'utf8', mode: 0o600 });
                if (existsSync(temp))
                    unlinkSync(temp);
            }
            this.#saveFailed = false;
        }
        catch (error) {
            if (!this.#saveFailed) {
                this.#saveFailed = true;
                this.#logger?.error(`[pr-northstar] cannot persist state to ${this.file}: ${error instanceof Error ? error.message : String(error)}`);
            }
            try {
                if (existsSync(temp))
                    unlinkSync(temp);
            }
            catch {
                // Best-effort temp cleanup; the write failure is already reported.
            }
        }
    }
    #update(id, mutate) {
        const next = mutate(this.#repo(id));
        this.#state.repos[id] = next;
        this.#persist();
        return next;
    }
    /** Whether this store can persist state. */
    get persistent() {
        return !this.#saveFailed;
    }
    /** Return a repository snapshot. */
    repository(id) {
        return this.#repo(id);
    }
    /** Return one pull request snapshot. */
    pull(id, number) {
        return this.#state.repos[id]?.prs[String(number)];
    }
    /**
     * Record the first-seen head of every currently open pull request without
     * reviewing it. This is the default install behavior: no comment storm on
     * existing work.
     */
    recordBaseline(id, pulls, now = new Date()) {
        this.#update(id, (repo) => {
            const prs = { ...repo.prs };
            for (const pull of pulls) {
                const key = String(pull.number);
                if (prs[key] !== undefined)
                    continue;
                prs[key] = { headSha: pull.headSha, reviewCount: 0, baseline: true };
            }
            return { ...repo, prs, baselineAt: now.toISOString(), lastScanAt: now.toISOString() };
        });
    }
    /** Persist a successful review and bind the sticky comment. */
    recordReview(id, number, record, now = new Date()) {
        let saved = {
            headSha: record.headSha,
            reviewCount: 0,
        };
        this.#update(id, (repo) => {
            const previous = repo.prs[String(number)];
            saved = {
                headSha: record.headSha,
                reviewedAt: now.toISOString(),
                verdict: record.verdict,
                summary: truncateText(record.summary, 1_200),
                reviewCount: (previous?.reviewCount ?? 0) + 1,
                findings: record.findings.slice(0, 20),
                ...(record.commentId === undefined ? {} : { commentId: record.commentId }),
                ...(record.commentUrl === undefined ? {} : { commentUrl: record.commentUrl }),
                ...(record.dryRun === true ? { dryRun: true } : {}),
            };
            const prs = { ...repo.prs, [String(number)]: saved };
            return { ...repo, prs: pruneRepo({ ...repo, prs }).prs, lastScanAt: now.toISOString() };
        });
        return saved;
    }
    /** Set or clear the repository's last error. */
    setLastError(id, message, now = new Date()) {
        this.#update(id, (repo) => {
            const { lastError: _previous, ...rest } = repo;
            return {
                ...rest,
                ...(message === undefined ? {} : { lastError: truncateText(message, 1_000) }),
                lastScanAt: now.toISOString(),
            };
        });
    }
    /** Mark a scan as complete. */
    touchScan(id, now = new Date()) {
        this.#update(id, (repo) => ({ ...repo, lastScanAt: now.toISOString() }));
    }
    /**
     * Check and consume one auto-review budget slot for the current UTC day.
     *
     * @returns true when the review may proceed.
     */
    consumeBudget(id, perDayLimit, now = new Date()) {
        const day = utcDay(now);
        let allowed = false;
        this.#update(id, (repo) => {
            const count = repo.budget?.day === day ? repo.budget.count : 0;
            if (count >= perDayLimit) {
                allowed = false;
                return { ...repo, budget: { day, count } };
            }
            allowed = true;
            return { ...repo, budget: { day, count: count + 1 } };
        });
        return allowed;
    }
    /** Save the model's updated trajectory brief. */
    saveBrief(id, text, headSha, now = new Date()) {
        if (text.trim() === '')
            return;
        this.#update(id, (repo) => ({
            ...repo,
            brief: { text: truncateText(text, 2_000), generatedAt: now.toISOString(), headSha },
        }));
    }
    /** Remove the oldest reviewed entries when a repository exceeds the cap. */
    prune(id) {
        this.#update(id, (repo) => ({ ...repo, prs: pruneRepo(repo).prs }));
    }
}
function pruneRepo(repo) {
    const entries = Object.entries(repo.prs);
    if (entries.length <= MAX_PRS_PER_REPO)
        return repo;
    entries.sort((left, right) => {
        const leftTime = left[1].reviewedAt ?? '';
        const rightTime = right[1].reviewedAt ?? '';
        return rightTime.localeCompare(leftTime);
    });
    return { ...repo, prs: Object.fromEntries(entries.slice(0, MAX_PRS_PER_REPO)) };
}
