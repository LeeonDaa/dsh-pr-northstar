/**
 * Context collection: turn one pull request into the smallest evidence pack
 * that still supports a code review and a repository-direction assessment.
 *
 * The collectors are deterministic and budgeted. They never call a model, and
 * every fact they keep is later available for evidence verification.
 */
import { firstString, normalizeForMatch, take, truncateText } from './util.js';
const SOURCE_EXTENSIONS = new Set([
    '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.kt', '.kts',
    '.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.rb', '.php', '.cs', '.swift', '.scala',
    '.sh', '.bash', '.zsh', '.sql', '.proto', '.graphql', '.gql', '.vue', '.svelte', '.astro',
    '.json', '.jsonc', '.yaml', '.yml', '.toml', '.ini', '.xml', '.html', '.css', '.scss',
]);
const FIXED_DOC_CANDIDATES = [
    'ROADMAP.md',
    'VISION.md',
    'ARCHITECTURE.md',
    'AGENTS.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'CHANGELOG.md',
    'docs/ROADMAP.md',
    'docs/VISION.md',
    'docs/ARCHITECTURE.md',
    'docs/DESIGN.md',
    'docs/README.md',
    'docs/CONTRIBUTING.md',
    'docs/adr/README.md',
    'docs/rfcs/README.md',
];
/** Compile a small, predictable glob subset used by ignore patterns. */
export function globToRegExp(pattern) {
    const normalized = pattern.replace(/^\.\//, '').replace(/^\/+/, '');
    let source = '';
    for (let index = 0; index < normalized.length; index += 1) {
        const char = normalized[index];
        if (char === '*') {
            if (normalized[index + 1] === '*') {
                index += 1;
                if (normalized[index + 1] === '/') {
                    index += 1;
                    source += '(?:.*/)?';
                }
                else {
                    source += '.*';
                }
            }
            else {
                source += '[^/]*';
            }
        }
        else if (char === '?') {
            source += '[^/]';
        }
        else if ('\\^$+.|()[]{}'.includes(char)) {
            source += `\\${char}`;
        }
        else {
            source += char;
        }
    }
    return new RegExp(`^${source}$`);
}
/** Return whether a repository path matches any ignore pattern. */
export function isIgnored(path, patterns) {
    return patterns.some((pattern) => globToRegExp(pattern).test(path));
}
function priorityOf(path) {
    const lower = path.toLowerCase();
    const extension = lower.slice(lower.lastIndexOf('.'));
    if (/(^|\/)(test|tests|spec|__tests__)(\/|$)/.test(lower) || /\.(test|spec)\./.test(lower))
        return 0;
    if (SOURCE_EXTENSIONS.has(extension))
        return 1;
    if (lower.endsWith('.md') || lower.endsWith('.mdx') || lower.endsWith('.txt'))
        return 2;
    return 3;
}
/**
 * Fit the changed files into the configured review budget.
 *
 * Source and test files are considered before docs and other assets, larger
 * changes within a class come first, and every omission is recorded so the
 * published review can state exactly what it did not see.
 */
export function buildDiffBundle(files, settings) {
    const ordered = files
        .map((file, index) => ({ file, index, priority: priorityOf(file.filename) }))
        .sort((left, right) => {
        if (left.priority !== right.priority)
            return left.priority - right.priority;
        const leftSize = left.file.additions + left.file.deletions;
        const rightSize = right.file.additions + right.file.deletions;
        if (leftSize !== rightSize)
            return rightSize - leftSize;
        return left.index - right.index;
    });
    const included = [];
    const skipped = [];
    let totalChars = 0;
    let truncated = false;
    for (const { file } of ordered) {
        if (isIgnored(file.filename, settings.ignorePaths)) {
            skipped.push({ path: file.filename, reason: 'ignored by path policy' });
            continue;
        }
        if (file.patch === undefined || file.patch.trim() === '') {
            skipped.push({ path: file.filename, reason: 'binary, generated, or patch unavailable' });
            continue;
        }
        if (included.length >= settings.maxFiles) {
            skipped.push({ path: file.filename, reason: `file limit (${settings.maxFiles}) reached` });
            truncated = true;
            continue;
        }
        let patch = file.patch;
        if (patch.length > settings.maxFilePatchChars) {
            patch = truncateText(patch, settings.maxFilePatchChars, 'file patch truncated');
            truncated = true;
        }
        if (totalChars + patch.length > settings.maxDiffChars) {
            skipped.push({ path: file.filename, reason: `diff character limit (${settings.maxDiffChars}) reached` });
            truncated = true;
            continue;
        }
        included.push({ ...file, patch });
        totalChars += patch.length;
    }
    return {
        files,
        included,
        skipped,
        totalFiles: files.length,
        totalChars,
        truncated,
    };
}
/** Render the fitted diff for a model prompt. */
export function renderDiff(bundle) {
    const parts = bundle.included.map((file) => {
        const rename = file.previousFilename === undefined ? '' : ` (renamed from ${file.previousFilename})`;
        return `### ${file.filename}${rename} — +${file.additions}/-${file.deletions}\n\`\`\`diff\n${file.patch ?? ''}\n\`\`\``;
    });
    return parts.join('\n\n');
}
/** Render the complete changed-file list, including files outside the diff budget. */
export function renderFileList(bundle) {
    const included = new Set(bundle.included.map((file) => file.filename));
    return bundle.files
        .map((file) => {
        const state = included.has(file.filename) ? 'diff included' : 'diff excluded';
        return `- ${file.filename} (${file.status}, +${file.additions}/-${file.deletions}, ${state})`;
    })
        .join('\n');
}
/**
 * Locate an exact quote on an added line of a unified diff and return its
 * new-file line number. Returns undefined when the quote is not on an added
 * line, which is how unsupported findings are discarded.
 */
export function locateQuote(patch, quote) {
    const target = normalizeForMatch(quote.replace(/^[`'"\s]+|[`'"\s]+$/g, ''));
    if (target.length < 8)
        return undefined;
    let newLine = 0;
    for (const rawLine of patch.split('\n')) {
        const hunk = /^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/.exec(rawLine);
        if (hunk?.[1] !== undefined) {
            newLine = Number(hunk[1]) - 1;
            continue;
        }
        if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
            newLine += 1;
            const text = normalizeForMatch(rawLine.slice(1));
            if (text.includes(target))
                return newLine;
        }
        else if (rawLine.startsWith(' ')) {
            newLine += 1;
        }
        else if (rawLine.startsWith('-') && !rawLine.startsWith('---')) {
            // Deleted lines do not advance the new-file line counter.
            continue;
        }
    }
    return undefined;
}
function docScore(path) {
    const lower = path.toLowerCase();
    if (/(^|\/)(roadmap|vision|northstar|strategy)\.md$/.test(lower))
        return 100;
    if (/(^|\/)(architecture|design|adr|rfc|decision)/.test(lower))
        return 90;
    if (/(^|\/)(contributing|security|agents|governance|support)\.md$/.test(lower))
        return 85;
    if (/(^|\/)changelog/.test(lower))
        return 80;
    if (lower.startsWith('docs/') || lower.includes('/docs/'))
        return 70;
    return 50;
}
function selectDocPaths(tree, policyPath) {
    if (tree.length === 0) {
        return FIXED_DOC_CANDIDATES.filter((path) => path !== policyPath);
    }
    const files = tree
        .filter((entry) => entry.type === 'blob' && /\.(md|mdx|txt)$/i.test(entry.path))
        .filter((entry) => !/(^|\/)(readme|license|changelog-old|code_of_conduct)/i.test(entry.path) || /roadmap|vision/i.test(entry.path))
        .filter((entry) => entry.path !== policyPath)
        .map((entry) => ({ path: entry.path, score: docScore(entry.path), size: entry.size ?? 0 }))
        .filter((entry) => entry.size === 0 || entry.size <= 80_000)
        .sort((left, right) => {
        if (left.score !== right.score)
            return right.score - left.score;
        if (left.path.split('/').length !== right.path.split('/').length) {
            return left.path.split('/').length - right.path.split('/').length;
        }
        return left.path.localeCompare(right.path);
    });
    const selected = files.slice(0, 8).map((entry) => entry.path);
    for (const fallback of FIXED_DOC_CANDIDATES) {
        if (selected.length >= 8)
            break;
        if (!selected.includes(fallback) && tree.some((entry) => entry.path === fallback))
            selected.push(fallback);
    }
    return selected;
}
/**
 * Collect repository context from the provider within fixed request budgets.
 *
 * Request failures for optional context are surfaced as an incomplete dossier
 * rather than silently pretending the repository has no history. The caller
 * may then publish an `insufficient_context` review instead of an unfounded
 * direction claim.
 */
export async function collectDossier(provider, repo, pull, options, signal) {
    const repository = options.repository ?? await provider.getRepository(repo, signal);
    const readme = await safeOptional(() => provider.getReadme(repo, signal), signal);
    const tree = await safeOptional(() => provider.listTree(repo, signal), signal) ?? [];
    const docPaths = selectDocPaths(tree, '.github/pr-northstar.json');
    let readmeDoc;
    const docs = [];
    let docChars = 0;
    let docTruncated = false;
    const docBudget = Math.max(4_000, Math.floor(options.settings.maxDossierChars * 0.65));
    if (readme !== undefined && readme.text.trim() !== '') {
        const text = truncateText(readme.text, Math.min(16_000, docBudget), 'README truncated');
        readmeDoc = { ...readme, text };
        docChars += text.length;
        if (text.length < readme.text.length)
            docTruncated = true;
    }
    for (const path of docPaths) {
        if (docs.length >= options.maxDocuments)
            break;
        if (docChars >= docBudget) {
            docTruncated = true;
            break;
        }
        const text = await safeOptional(() => provider.getFile(repo, path, repository.defaultBranch, signal), signal);
        if (text === undefined || text.trim() === '')
            continue;
        const remaining = docBudget - docChars;
        if (remaining < 400) {
            docTruncated = true;
            break;
        }
        const limited = text.length > Math.min(12_000, remaining);
        const trimmed = truncateText(text, Math.min(12_000, remaining), `${path} truncated`);
        if (limited)
            docTruncated = true;
        docs.push({ path, text: trimmed, url: docUrl(provider.id, repo, repository.defaultBranch, path) });
        docChars += trimmed.length;
    }
    const releases = await safeOptional(() => provider.listReleases(repo, signal), signal) ?? [];
    const mergedPulls = await safeOptional(() => provider.listMergedPulls(repo, 30, signal), signal) ?? [];
    const openIssues = await safeOptional(() => provider.listOpenIssues(repo, 30, signal), signal) ?? [];
    const commits = await safeOptional(() => provider.listCommits(repo, 40, signal), signal) ?? [];
    const related = options.includeRelated && provider.searchRelated !== undefined
        ? await safeOptional(() => provider.searchRelated?.(repo, pull.title, signal) ?? Promise.resolve([]), signal) ?? []
        : [];
    const revertedPulls = mergedPulls.filter((entry) => /^revert\b/i.test(entry.title));
    const truncated = docTruncated;
    const headSha = commits[0]?.sha ?? pull.baseSha;
    return {
        repository,
        ...(readmeDoc === undefined ? {} : { readme: readmeDoc }),
        docs,
        releases: take(releases, 5).map((release) => ({ ...release, body: truncateText(release.body, 2_500, 'release body truncated') })),
        mergedPulls: take(mergedPulls, 30),
        openIssues: take(openIssues, 30),
        commits: take(commits, 40).map((commit) => ({ ...commit, message: truncateText(commit.message, 500, 'commit message truncated') })),
        revertedPulls: take(revertedPulls, 8),
        ...(related.length === 0 ? {} : { related: take(related, 8) }),
        ...(options.cachedBrief === undefined ? {} : { brief: options.cachedBrief }),
        fetchedAt: new Date().toISOString(),
        headSha,
        truncated,
    };
}
async function safeOptional(read, signal) {
    try {
        return await read();
    }
    catch (error) {
        if (signal?.aborted)
            throw error;
        return undefined;
    }
}
function docUrl(provider, repo, ref, path) {
    if (provider === 'github')
        return `https://github.com/${repo.owner}/${repo.repo}/blob/${ref}/${path}`;
    return `https://gitcode.com/${repo.owner}/${repo.repo}/blob/${ref}/${path}`;
}
/** Render the dossier as a bounded, source-labelled prompt section. */
export function renderDossier(dossier, limit) {
    const sections = [];
    const repo = dossier.repository;
    sections.push([
        `Repository: ${repo.fullName}`,
        `Description: ${repo.description || '(none)'}`,
        `Primary language: ${repo.language || '(unknown)'}`,
        `Default branch: ${repo.defaultBranch}`,
        `Stars: ${repo.stars} · Forks: ${repo.forks} · Open issues: ${repo.openIssues}`,
        `Topics: ${repo.topics.length === 0 ? '(none)' : repo.topics.join(', ')}`,
        `License: ${repo.license || '(unknown)'}`,
    ].join('\n'));
    if (dossier.readme !== undefined) {
        sections.push(`## README (${dossier.readme.path})\n${dossier.readme.text}`);
    }
    for (const doc of dossier.docs) {
        sections.push(`## ${doc.path}\n${doc.text}`);
    }
    if (dossier.releases.length > 0) {
        sections.push(`## Recent releases\n${dossier.releases.map((release) => `- ${release.name || release.tag} (${release.publishedAt.slice(0, 10)})${release.body === '' ? '' : `: ${release.body.replace(/\s+/g, ' ').slice(0, 700)}`}`).join('\n')}`);
    }
    if (dossier.mergedPulls.length > 0) {
        sections.push(`## Recently merged pull requests\n${dossier.mergedPulls.map((pull) => `- #${pull.number} ${pull.title}${pull.labels.length === 0 ? '' : ` [${pull.labels.join(', ')}]`}${pull.mergedAt === undefined ? '' : ` — merged ${pull.mergedAt.slice(0, 10)}`}`).join('\n')}`);
    }
    if (dossier.revertedPulls.length > 0) {
        sections.push(`## Recent reverts\n${dossier.revertedPulls.map((pull) => `- #${pull.number} ${pull.title} — ${pull.url}`).join('\n')}`);
    }
    if (dossier.openIssues.length > 0) {
        sections.push(`## Open issues\n${dossier.openIssues.map((issue) => `- #${issue.number} ${issue.title}${issue.labels.length === 0 ? '' : ` [${issue.labels.join(', ')}]`} — ${issue.comments} comments`).join('\n')}`);
    }
    if (dossier.related !== undefined && dossier.related.length > 0) {
        sections.push(`## Related work found by search\n${dossier.related.map((item) => `- ${item.kind} #${item.number} ${item.title} (${item.state}) — ${item.url}`).join('\n')}`);
    }
    if (dossier.commits.length > 0) {
        sections.push(`## Recent commits\n${dossier.commits.map((commit) => `- ${commit.sha.slice(0, 8)} ${commit.message.split('\n')[0] ?? ''} (${commit.author})`).join('\n')}`);
    }
    if (dossier.brief !== undefined) {
        sections.push(`## Previous trajectory brief (from ${dossier.brief.generatedAt.slice(0, 10)}, commit ${dossier.brief.headSha.slice(0, 8)})\n${dossier.brief.text}`);
    }
    return truncateText(sections.join('\n\n'), limit, 'repository context truncated');
}
/** Render pull request metadata for a prompt. */
export function renderPull(pull) {
    return [
        `PR #${pull.number}: ${pull.title}`,
        `Author: ${pull.author}${pull.authorAssociation === undefined ? '' : ` (${pull.authorAssociation})`}`,
        `Base: ${pull.baseRef} @ ${pull.baseSha.slice(0, 12)}`,
        `Head: ${pull.headRef} @ ${pull.headSha.slice(0, 12)}`,
        `Files: ${pull.changedFiles} · +${pull.additions}/-${pull.deletions}`,
        `Labels: ${pull.labels.length === 0 ? '(none)' : pull.labels.join(', ')}`,
        `Draft: ${pull.draft ? 'yes' : 'no'}`,
        `URL: ${pull.url}`,
        '',
        'Description:',
        pull.body.trim() === '' ? '(empty)' : pull.body,
    ].join('\n');
}
/** Build a compact review-thread context for re-review. */
export function renderPriorReview(prior) {
    if (prior === undefined)
        return 'This is the first Northstar review of this pull request.';
    const findings = prior.findings.length === 0
        ? '(none)'
        : prior.findings.map((finding) => `- ${finding.fingerprint}: ${finding.claim}`).join('\n');
    return [
        `A previous review ran on ${prior.headSha.slice(0, 12)} with verdict ${prior.verdict}.`,
        `Previous summary: ${firstString(prior.summary, '(empty)')}`,
        'Previously raised findings (avoid repeating them unless the new commits still contain the exact problem):',
        findings,
    ].join('\n');
}
