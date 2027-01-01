// Regression and attack tests for D063 + rework:
// Look-around git read policy allows safe log metadata flags (--since, --after, --until, --before,
// --grep, --author, --committer, --pretty=<fmt>, --format=<fmt>) and diff/log -C copy detection,
// while strictly blocking separated --pretty/--format values, non-log separated flags, chained flag
// smuggling, absolute/traversal/secret paths, repo redirection, and object/pathspec colon syntax.
import { describe, expect, it } from 'vitest'
import { lookAroundCommandAllowed } from './bot-look-around-policy'

describe('look-around git read policy allows safe metadata flags while preserving security fences (D063)', () => {
  it('allows --since ISO timestamps, --grep with colons, --pretty=/--format=, and git diff -C', () => {
    expect(lookAroundCommandAllowed('git log --since=2026-12-01T00:00:00 -n 10')).toBe(true)
    expect(lookAroundCommandAllowed('git log --since 2026-12-01T00:00:00 -n 10')).toBe(true)
    expect(lookAroundCommandAllowed('git log --grep "fix: auth" -n 5')).toBe(true)
    expect(lookAroundCommandAllowed('git log --grep=fix:auth -n 5')).toBe(true)
    expect(lookAroundCommandAllowed('git log --pretty=oneline -n 5')).toBe(true)
    expect(lookAroundCommandAllowed('git log --format=oneline -n 5')).toBe(true)
    expect(lookAroundCommandAllowed("git log '--format=%h:%s' -n 5")).toBe(true)
    expect(lookAroundCommandAllowed('git diff -C --stat')).toBe(true)
  })

  it('blocks separated --pretty/--format smuggling, --since follow-up object refs, non-log flags, and outside/secret paths', () => {
    // Separated --pretty / --format are NOT value-taking flags in git; next arg is a revision/pathspec!
    expect(lookAroundCommandAllowed('git log --pretty HEAD:secret.txt')).toBe(false)
    expect(lookAroundCommandAllowed('git show --pretty HEAD:.env')).toBe(false)
    expect(lookAroundCommandAllowed('git log --pretty ../x')).toBe(false)
    expect(lookAroundCommandAllowed('git log --pretty C:/x')).toBe(false)
    expect(lookAroundCommandAllowed('git log --format HEAD:secret.txt')).toBe(false)
    expect(lookAroundCommandAllowed("git log --format '%h:%s' -n 5")).toBe(false)

    // --since / date / metadata flag smuggling attacks
    expect(lookAroundCommandAllowed('git log --since 2026-12-01T00:00:00 HEAD:x')).toBe(false)
    expect(lookAroundCommandAllowed('git log --since HEAD:x')).toBe(false)
    expect(lookAroundCommandAllowed('git log --since --since HEAD:x')).toBe(false)
    expect(lookAroundCommandAllowed('git log --since 2026-12-01 -- --since HEAD:x')).toBe(false)
    expect(lookAroundCommandAllowed('git log --since /etc/passwd')).toBe(false)
    expect(lookAroundCommandAllowed('git log --since C:/x')).toBe(false)

    // Separated colon-value flags are ONLY allowed on git log, never on diff/status/rev-parse/ls-files.
    expect(lookAroundCommandAllowed('git diff --since HEAD:x')).toBe(false)
    expect(lookAroundCommandAllowed('git diff --grep HEAD:x')).toBe(false)
    expect(lookAroundCommandAllowed('git status --grep HEAD:x')).toBe(false)
    expect(lookAroundCommandAllowed('git rev-parse --author HEAD:x')).toBe(false)

    // Original security fences remain intact.
    expect(lookAroundCommandAllowed('git -C /other/repo log')).toBe(false)
    expect(lookAroundCommandAllowed('git log -p -n 1')).toBe(false)
    expect(lookAroundCommandAllowed('git log --patch -n 1')).toBe(false)
    expect(lookAroundCommandAllowed('git log HEAD:.env')).toBe(false)
    expect(lookAroundCommandAllowed('git log :!src')).toBe(false)
    expect(lookAroundCommandAllowed('git diff .env')).toBe(false)
  })
})
