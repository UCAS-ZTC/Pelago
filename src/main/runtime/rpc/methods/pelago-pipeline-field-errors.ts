// Says which field of a workflow definition is wrong and what was expected there. A definition is a deep tree;
// "expected string" alone leaves its writer guessing.
import type { ZodError } from 'zod'

type Issue = ZodError['issues'][number]
const MAX_FIELDS = 4

function pathOf(path: readonly PropertyKey[]): string {
  return path.reduce<string>(
    (at, key) =>
      typeof key === 'number' ? `${at}[${key}]` : at ? `${at}.${String(key)}` : String(key),
    ''
  )
}

/** A union reports each of its forms; the one that got furthest is the one that was meant. */
function innermost(issue: Issue, base: readonly PropertyKey[]): { issue: Issue; path: PropertyKey[] } {
  const path = [...base, ...issue.path]
  if (issue.code !== 'invalid_union') {
    return { issue, path }
  }
  const inner = issue.errors
    .flat()
    .map((entry) => innermost(entry, path))
    .sort((a, b) => b.path.length - a.path.length)[0]
  return inner ?? { issue, path }
}

function wordsOf(issue: Issue): string {
  if (issue.code === 'invalid_type' && issue.input === undefined && /undefined/.test(issue.message)) {
    return `is missing (expected ${issue.expected})`
  }
  if (issue.code === 'unrecognized_keys') {
    return `has unknown fields: ${issue.keys.join(', ')}`
  }
  return issue.message
}

export function describeFieldErrors(error: ZodError): string {
  const lines = error.issues.slice(0, MAX_FIELDS).map((entry) => {
    const { issue, path } = innermost(entry, [])
    return `${pathOf(path) || 'definition'}: ${wordsOf(issue)}`
  })
  const more = error.issues.length - lines.length
  return `${lines.join('; ')}${more > 0 ? `; and ${more} more` : ''}. \`pelago bot pipeline upsert --help\` shows the smallest definition that runs.`
}
