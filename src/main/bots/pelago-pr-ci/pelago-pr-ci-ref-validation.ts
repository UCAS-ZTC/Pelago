// Strict input validation for `gh` CLI positional PR references and Actions run IDs.

const WHITESPACE_OR_CTRL_RE = /[\s\p{Cc}]/u
const SAFE_HOSTNAME_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/
const HTTPS_PR_PATH_RE = /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9]\d{0,9})\/?$/
const POSITIVE_PR_NUMBER_RE = /^[1-9]\d{0,9}$/
const SAFE_BRANCH_REF_RE = /^[A-Za-z0-9_][A-Za-z0-9_./+-]*$/
const SAFE_RUN_ID_RE = /^\d{1,20}$/

function isValidPathSegment(segment: string): boolean {
  return Boolean(segment) && segment !== '.' && segment !== '..'
}

/** Validates a positional PR reference for `gh pr view`: HTTPS PR URL, positive PR number, or safe branch ref. */
export function validateGhPrRef(raw: string): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  const ref = raw.trim()
  if (!ref || ref.length > 512 || ref.startsWith('-') || WHITESPACE_OR_CTRL_RE.test(ref)) {
    return null
  }
  if (ref.startsWith('https://')) {
    let parsed: URL
    try {
      parsed = new URL(ref)
    } catch {
      return null
    }
    if (
      parsed.protocol !== 'https:' ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      !SAFE_HOSTNAME_RE.test(parsed.hostname)
    ) {
      return null
    }
    const match = HTTPS_PR_PATH_RE.exec(parsed.pathname)
    if (!match) {
      return null
    }
    const owner = match[1] ?? ''
    const repo = match[2] ?? ''
    const num = match[3] ?? ''
    if (!isValidPathSegment(owner) || !isValidPathSegment(repo)) {
      return null
    }
    const host = parsed.hostname.toLowerCase()
    const portPart = parsed.port ? `:${parsed.port}` : ''
    return `https://${host}${portPart}/${owner}/${repo}/pull/${num}`
  }
  if (ref.includes('://') || ref.includes(':')) {
    return null
  }
  if (/^\d+$/.test(ref)) {
    return POSITIVE_PR_NUMBER_RE.test(ref) ? ref : null
  }
  if (
    ref.length > 255 ||
    !SAFE_BRANCH_REF_RE.test(ref) ||
    ref.includes('..') ||
    ref.includes('//') ||
    ref.endsWith('/') ||
    ref.endsWith('.') ||
    ref.endsWith('.lock')
  ) {
    return null
  }
  for (const part of ref.split('/')) {
    if (!part || part.startsWith('-') || part.startsWith('.')) {
      return null
    }
  }
  return ref
}

/** Validates a numeric GitHub Actions run ID for `gh run view`. */
export function validateGhRunId(raw: string | undefined): string | null {
  if (typeof raw !== 'string' || !SAFE_RUN_ID_RE.test(raw)) {
    return null
  }
  return raw
}
