/**
 * Deterministic rendering of a review into one sticky Markdown comment.
 *
 * The renderer owns the public voice of the plugin. It never adds claims the
 * verifier removed, states coverage honestly, and keeps a hidden marker so the
 * next review can update the same comment instead of adding noise.
 */

import type {
  Coverage,
  DirectionAssessment,
  Finding,
  PullRequest,
  ReviewOutcome,
  ReviewVerdict,
  Severity,
} from './types.js'
import type { OutputLanguage } from './prompts.js'
import { firstString, truncateText } from './util.js'

/** Hidden marker that identifies the bot's single sticky comment. */
export const STICKY_MARKER = '<!-- pr-northstar:sticky -->'

const PLUGIN_VERSION = '0.1.0'
const REVIEW_URL = 'https://github.com/LeeonDaa/dsh-pr-northstar#how-a-review-is-built'

const COPY = {
  en: {
    title: 'PR Northstar review',
    verdict: 'Verdict',
    risk: 'Risk',
    head: 'Head',
    updated: 'Updated',
    summary: 'Summary',
    direction: 'Where this fits',
    trajectory: 'Trajectory',
    maintenance: 'Maintenance cost',
    evidence: 'Evidence',
    findings: 'Findings',
    problem: 'Problem',
    noFindings: 'No blocking findings were identified in the reviewed diff.',
    questions: 'Questions for the author',
    coverage: 'Coverage',
    reviewed: 'Reviewed',
    of: 'of',
    files: 'changed files',
    omitted: 'omitted from the diff budget',
    truncated: 'The diff or repository context was truncated; this review cannot claim full coverage.',
    skipped: 'Skipped files',
    footer: 'automated review',
    how: 'How a review is built',
    trigger: 'trigger',
    previous: 'Updated after new commits',
    dryRun: 'Dry run — this review was not published.',
    evidenceNote: 'Evidence checks removed',
    claims: 'claim(s)',
  },
  zh: {
    title: 'PR Northstar 检视',
    verdict: '结论',
    risk: '风险',
    head: '基于提交',
    updated: '更新时间',
    summary: '摘要',
    direction: '与项目方向的关系',
    trajectory: '方向',
    maintenance: '维护成本',
    evidence: '依据',
    findings: '发现',
    problem: '问题',
    noFindings: '在所检视的差异中未发现需要阻断合并的问题。',
    questions: '给作者的问题',
    coverage: '覆盖范围',
    reviewed: '已检视',
    of: '/',
    files: '个变更文件',
    omitted: '因差异预算未检视',
    truncated: '差异或仓库上下文已被截断，本次检视不能声称完整覆盖。',
    skipped: '跳过的文件',
    footer: '自动检视',
    how: '检视是如何生成的',
    trigger: '触发方式',
    previous: '已随新提交更新',
    dryRun: 'Dry run — 本次检视未发布。',
    evidenceNote: '证据校验移除了',
    claims: '条主张',
  },
} as const

const SEVERITY_LABEL: Record<Severity, string> = {
  blocker: 'blocker',
  major: 'major',
  minor: 'minor',
  nit: 'nit',
}

const VERDICT_LABEL: Record<ReviewVerdict, { en: string; zh: string }> = {
  no_concerns: { en: 'no concerns', zh: '无阻断问题' },
  needs_review: { en: 'needs review', zh: '需要人工关注' },
  changes_required: { en: 'changes required', zh: '需要修改' },
  insufficient_context: { en: 'insufficient context', zh: '上下文不足' },
}

/**
 * Build the hidden and visible body of one review.
 *
 * @param input - verified review data.
 * @returns Markdown ready to publish.
 */
export function renderReview(input: {
  readonly pull: PullRequest
  readonly verdict: ReviewVerdict
  readonly risk: 'low' | 'medium' | 'high'
  readonly summary: string
  readonly findings: readonly Finding[]
  readonly suppressed: readonly { readonly reason: string; readonly count: number }[]
  readonly direction?: DirectionAssessment
  readonly coverage: Coverage
  readonly model: string
  readonly trigger: string
  readonly language: OutputLanguage
  readonly previousHeadSha?: string
  readonly showCoverage?: boolean
}): string {
  const copy = COPY[input.language]
  const lines: string[] = []
  lines.push(STICKY_MARKER)
  lines.push(`<!-- pr-northstar:review head=${input.pull.headSha} generated=${new Date().toISOString()} -->`)
  lines.push('')
  lines.push(`## ${copy.title}`)
  lines.push('')
  const verdictLabel = VERDICT_LABEL[input.verdict][input.language]
  lines.push(`**${copy.verdict}:** ${verdictLabel} · **${copy.risk}:** ${input.risk} · **${copy.head}:** \`${input.pull.headSha.slice(0, 12)}\``)
  if (input.previousHeadSha !== undefined && input.previousHeadSha !== input.pull.headSha) {
    lines.push('')
    lines.push(`_${copy.previous} (\`${input.previousHeadSha.slice(0, 12)}\` → \`${input.pull.headSha.slice(0, 12)}\`)._`)
  }
  lines.push('')
  lines.push(`### ${copy.summary}`)
  lines.push('')
  lines.push(firstString(input.summary, '—'))
  lines.push('')

  if (input.findings.length > 0) {
    lines.push(`### ${copy.findings} (${input.findings.length})`)
    lines.push('')
    for (const finding of input.findings) {
      const location = finding.line === undefined ? `\`${finding.path}\`` : `\`${finding.path}:${finding.line}\``
      lines.push(`#### ${SEVERITY_LABEL[finding.severity]} · ${finding.category} · ${location}`)
      lines.push('')
      lines.push(`> ${finding.quote.replace(/\n/g, ' ')}`)
      lines.push('')
      lines.push(`**${copy.problem}:** ${finding.claim}`)
      lines.push('')
      lines.push(`**Impact:** ${finding.impact}`)
      if (finding.suggestion !== undefined && finding.suggestion.trim() !== '') {
        lines.push('')
        lines.push(`**Suggestion:** ${finding.suggestion}`)
      }
      lines.push('')
    }
  } else {
    lines.push(copy.noFindings)
    lines.push('')
  }

  if (input.direction !== undefined) {
    lines.push(`### ${copy.direction}`)
    lines.push('')
    const verdict = VERDICT_LABEL_DIRECTION[input.direction.verdict][input.language]
    lines.push(`**${copy.trajectory}:** ${verdict} · **${copy.maintenance}:** ${input.direction.maintenanceCost}`)
    lines.push('')
    lines.push(firstString(input.direction.summary, '—'))
    lines.push('')
    for (const signal of input.direction.signals) {
      lines.push(`- ${signal.claim}`)
      lines.push(`  > ${signal.quote.replace(/\n/g, ' ')}`)
      lines.push(`  — \`${signal.source}\`${signal.url === undefined || signal.url === '' ? '' : ` (${signal.url})`}`)
    }
    if (input.direction.signals.length > 0) lines.push('')
    if (input.direction.questions.length > 0) {
      lines.push(`### ${copy.questions}`)
      lines.push('')
      input.direction.questions.forEach((question, index) => {
        lines.push(`${index + 1}. ${question}`)
      })
      lines.push('')
    }
  }

  if (input.showCoverage !== false && (input.coverage.notes.length > 0 || input.coverage.filesTotal > 0)) {
    lines.push(`### ${copy.coverage}`)
    lines.push('')
    lines.push(
      `${copy.reviewed} ${input.coverage.filesReviewed} ${copy.of} ${input.coverage.filesTotal} ${copy.files} · ${input.coverage.diffChars.toLocaleString('en-US')} diff characters.`,
    )
    if (input.coverage.truncated) {
      lines.push('')
      lines.push(copy.truncated)
    }
    if (input.coverage.notes.length > 0) {
      lines.push('')
      lines.push(`${copy.skipped}:`)
      for (const note of input.coverage.notes.slice(0, 12)) lines.push(`- ${note}`)
    }
    lines.push('')
  }

  if (input.suppressed.length > 0) {
    const total = input.suppressed.reduce((sum, entry) => sum + entry.count, 0)
    lines.push('')
    lines.push(
      `<sub>${copy.evidenceNote} ${total} ${copy.claims}: ${input.suppressed.map((entry) => `${entry.reason} (${entry.count})`).join(', ')}.</sub>`,
    )
  }
  lines.push('')
  lines.push('---')
  lines.push(
    `<sub>PR Northstar v${PLUGIN_VERSION} · ${copy.footer} · model \`${input.model}\` · ${copy.trigger}: ${input.trigger} · [${copy.how}](${REVIEW_URL})</sub>`,
  )
  return truncateText(lines.join('\n'), 60_000, 'comment truncated')
}

const VERDICT_LABEL_DIRECTION: Record<DirectionAssessment['verdict'], { en: string; zh: string }> = {
  aligned: { en: 'aligned', zh: '一致' },
  neutral: { en: 'neutral', zh: '中性' },
  misaligned: { en: 'misaligned', zh: '存在方向冲突' },
  insufficient_context: { en: 'insufficient context', zh: '上下文不足' },
}

/** Build the canonical hidden marker used to recognize a Northstar comment. */
export function stickyMarkerFor(headSha: string): string {
  return `<!-- pr-northstar:review head=${headSha} -->`
}

/** Find the bot's existing sticky comment, optionally constrained to one author. */
export function findStickyComment(
  comments: readonly { readonly id: string; readonly body: string; readonly author: string; readonly url?: string }[],
  viewerLogin?: string,
): { readonly id: string; readonly url?: string } | undefined {
  for (const comment of comments) {
    if (!comment.body.includes(STICKY_MARKER)) continue
    if (viewerLogin !== undefined && viewerLogin !== '' && comment.author !== viewerLogin) continue
    return comment
  }
  return undefined
}

/** Return a short, human-readable summary for tool output. */
export function renderToolSummary(outcome: ReviewOutcome): string {
  const action = outcome.posted === undefined
    ? outcome.dryRun ? 'dry run' : 'not posted'
    : `posted ${outcome.posted.url}`
  return [
    `Reviewed ${outcome.pull.url} at ${outcome.headSha.slice(0, 12)}.`,
    `Verdict: ${outcome.verdict}; risk: ${outcome.risk}; findings: ${outcome.findings.length}; ${action}.`,
    '',
    outcome.markdown,
  ].join('\n')
}
