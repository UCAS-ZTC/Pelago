// Pure display-title derivation and new-step default naming for Pelago SOP pipeline steps.
// Kept 100% ASCII-clean so shared/server bundles never emit unescaped non-ASCII regex literals.
import type {
  PelagoPipelineNode,
  PelagoPipelineSequenceNode
} from './pelago-pipeline-contract'

const DEFAULT_STEP_TITLE_RE = /^(?:step|\u6b65\u9aa4|\u6b65\u9a5f)\s*\d+$/i
const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/
const WORD_CHAR_RE = /^[A-Za-z0-9._-]$/
const TEMPLATE_VAR_RE = /\{\{[\s\S]*?\}\}/g
const CODE_FENCE_RE = /```[^\n\r]*/g
const MARKDOWN_LINK_RE = /!?\[([^\]]*)\]\([^)]*\)/g
const HR_LINE_RE = /^(?:[-*_]\s*){3,}$/
const LEADING_PUNCT_RE = /^[\s,:;\u3001\uff0c\uff1a\uff1b\u2013\u2014-]+/
const TRAILING_TITLE_PUNCT_RE = /[\s,.;:\u3001\u3002\uff0c\uff1a\uff1b\u2013\u2014-]+$/
const TRAILING_CLIP_PUNCT_RE = /[\s,.;:!?\u3001\u3002\uff0c\uff1a\uff1b\uff01\uff1f\u2013\u2014-]+$/

const MAX_CJK_CHARS = 12
const MAX_CJK_WORD_OVERFLOW = 4
const MAX_LATIN_WORDS = 6
const MAX_LATIN_CHARS = 48

/** True when `title` is empty or matches an unmodified default label like "Step 1" or its CJK equivalents. */
export function isDefaultPipelineStepTitle(title: string | null | undefined): boolean {
  const trimmed = title?.trim() ?? ''
  return trimmed.length === 0 || DEFAULT_STEP_TITLE_RE.test(trimmed)
}

function stripMarkdownAndVars(raw: string): string {
  const withoutVars = raw
    .replace(TEMPLATE_VAR_RE, ' ')
    .replace(CODE_FENCE_RE, ' ')
    .replace(MARKDOWN_LINK_RE, '$1')
  const lines = withoutVars
    .split(/\r?\n/)
    .map((line) => {
      let s = line.trim()
      if (!s || HR_LINE_RE.test(s)) {
        return ''
      }
      let prev = ''
      while (s !== prev) {
        prev = s
        s = s
          .replace(/^#{1,6}\s+/, '')
          .replace(/^>\s*/, '')
          .replace(/^(?:[-*+]|\d+[.)])\s+/, '')
          .trim()
      }
      return s
    })
    .filter(Boolean)
  return lines
    .join(' ')
    .replace(/(\*\*|__|~~)/g, '')
    .replace(/[`*]/g, '')
    .replace(/(^|\s)_+|_+(\s|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(LEADING_PUNCT_RE, '')
    .replace(TRAILING_TITLE_PUNCT_RE, '')
    .trim()
}

function clipCjkText(cleaned: string): string {
  const chars = Array.from(cleaned)
  if (chars.length <= MAX_CJK_CHARS) {
    return cleaned
  }
  let cut = MAX_CJK_CHARS
  if (WORD_CHAR_RE.test(chars[cut - 1] ?? '') && WORD_CHAR_RE.test(chars[cut] ?? '')) {
    let wordEnd = cut
    while (
      wordEnd < chars.length &&
      wordEnd < MAX_CJK_CHARS + MAX_CJK_WORD_OVERFLOW &&
      WORD_CHAR_RE.test(chars[wordEnd] ?? '')
    ) {
      wordEnd += 1
    }
    if (wordEnd < chars.length && !WORD_CHAR_RE.test(chars[wordEnd] ?? '')) {
      cut = wordEnd
    } else if (wordEnd === chars.length) {
      return cleaned
    } else {
      let wordStart = cut
      while (wordStart > 0 && WORD_CHAR_RE.test(chars[wordStart - 1] ?? '')) {
        wordStart -= 1
      }
      if (wordStart >= 6) {
        cut = wordStart
      }
    }
  }
  const clipped = chars.slice(0, cut).join('').replace(TRAILING_CLIP_PUNCT_RE, '').trim()
  return clipped ? `${clipped}\u2026` : ''
}

function clipLatinText(cleaned: string): string {
  const words = cleaned.split(/\s+/).filter(Boolean)
  if (words.length <= MAX_LATIN_WORDS && cleaned.length <= MAX_LATIN_CHARS) {
    return cleaned
  }
  let candidate = words.slice(0, MAX_LATIN_WORDS).join(' ')
  if (candidate.length > MAX_LATIN_CHARS) {
    const chars = Array.from(candidate).slice(0, MAX_LATIN_CHARS).join('')
    const lastSpace = chars.lastIndexOf(' ')
    candidate = lastSpace > Math.floor(MAX_LATIN_CHARS / 2) ? chars.slice(0, lastSpace) : chars
  }
  const clipped = candidate.replace(TRAILING_CLIP_PUNCT_RE, '').trim()
  return clipped ? `${clipped}\u2026` : ''
}

/** Derives a short readable title (~12 Chinese chars or ~6 English words) from a step's instruction. */
export function summarizePipelineStepPrompt(prompt: string | null | undefined): string {
  if (typeof prompt !== 'string') {
    return ''
  }
  const cleaned = stripMarkdownAndVars(prompt)
  if (!cleaned) {
    return ''
  }
  return CJK_CHAR_RE.test(cleaned) ? clipCjkText(cleaned) : clipLatinText(cleaned)
}

/** Keeps custom step names intact; derives a title from `prompt` only when unnamed/default, falling back to `title` or `fallbackTitle`. */
export function resolvePipelineStepDisplayTitle(input: {
  title: string | null | undefined
  prompt?: string | null | undefined
  fallbackTitle?: string
}): string {
  const rawTitle = input.title?.trim() ?? ''
  if (rawTitle && !isDefaultPipelineStepTitle(rawTitle)) {
    return rawTitle
  }
  const derived = summarizePipelineStepPrompt(input.prompt)
  if (derived) {
    return derived
  }
  return rawTitle || input.fallbackTitle?.trim() || ''
}

/** Looks up a step node's `promptTemplate` anywhere inside a pipeline AST for run-history display. */
export function findPipelineNodePromptById(
  node: PelagoPipelineNode | null | undefined,
  nodeId: string
): string | null {
  if (!node) {
    return null
  }
  if (node.id === nodeId) {
    return node.kind === 'agent_step' || node.kind === 'remote_agent_step'
      ? node.promptTemplate
      : null
  }
  const children: readonly PelagoPipelineNode[] =
    node.kind === 'sequence'
      ? node.steps
      : node.kind === 'parallel'
        ? node.branches
        : node.kind === 'loop'
          ? node.body
          : node.kind === 'branch'
            ? [...node.thenSteps, ...(node.elseSteps ?? [])]
            : []
  for (const child of children) {
    const found = findPipelineNodePromptById(child, nodeId)
    if (found !== null) {
      return found
    }
  }
  return null
}

function fillNodeDefaultTitles(
  node: PelagoPipelineNode,
  siblingIndex: number,
  existingNodeIds: ReadonlySet<string>,
  defaultStepTitle: (n: number) => string
): PelagoPipelineNode {
  if (node.kind === 'agent_step' || node.kind === 'remote_agent_step') {
    const isNew = !existingNodeIds.has(node.id)
    if (!isNew && node.title.trim().length > 0) {
      return node
    }
    const nextTitle = resolvePipelineStepDisplayTitle({
      title: node.title,
      prompt: node.promptTemplate,
      fallbackTitle: defaultStepTitle(siblingIndex)
    })
    return nextTitle === node.title ? node : { ...node, title: nextTitle }
  }
  if (node.kind === 'sequence') {
    return {
      ...node,
      steps: node.steps.map((child, idx) =>
        fillNodeDefaultTitles(child, idx + 1, existingNodeIds, defaultStepTitle)
      )
    }
  }
  if (node.kind === 'parallel') {
    return {
      ...node,
      branches: node.branches.map((child, idx) =>
        fillNodeDefaultTitles(child, idx + 1, existingNodeIds, defaultStepTitle)
      )
    }
  }
  if (node.kind === 'loop') {
    return {
      ...node,
      body: node.body.map((child, idx) =>
        fillNodeDefaultTitles(child, idx + 1, existingNodeIds, defaultStepTitle)
      )
    }
  }
  if (node.kind === 'branch') {
    return {
      ...node,
      thenSteps: node.thenSteps.map((child, idx) =>
        fillNodeDefaultTitles(child, idx + 1, existingNodeIds, defaultStepTitle)
      ),
      ...(node.elseSteps
        ? {
            elseSteps: node.elseSteps.map((child, idx) =>
              fillNodeDefaultTitles(child, idx + 1, existingNodeIds, defaultStepTitle)
            )
          }
        : {})
    }
  }
  return node
}

/** Resolves default titles for newly created steps (or cleared titles) without mutating existing saved steps. */
export function fillNewPipelineStepDefaultTitles(
  rootNode: PelagoPipelineSequenceNode,
  existingNodeIds: ReadonlySet<string>,
  defaultStepTitle: (n: number) => string = (n) => `Step ${n}`
): PelagoPipelineSequenceNode {
  return {
    ...rootNode,
    steps: rootNode.steps.map((child, idx) =>
      fillNodeDefaultTitles(child, idx + 1, existingNodeIds, defaultStepTitle)
    )
  }
}
