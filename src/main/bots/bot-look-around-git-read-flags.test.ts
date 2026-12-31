// Regression test for D063:
// Look-around git read policy allows safe metadata/copy flags (--since, --grep, --pretty, --format,
// git diff -C) while still blocking repo redirection, object/pathspec colon syntax, and patch/secret leaks.
import { describe, expect, it } from 'vitest'
import { lookAroundCommandAllowed } from './bot-look-around-policy'

describe('look-around git read policy allows safe metadata flags while preserving security fences (D063)', () => {
  it('allows --since ISO timestamps, --grep with colons, --pretty/--format, and git diff -C', () => {
    expect(lookAroundCommandAllowed('git log --since=2026-12-01T00:00:00 -n 10')).toBe(true)
    expect(lookAroundCommandAllowed('git log --since 2026-12-01T00:00:00 -n 10')).toBe(true)
    expect(lookAroundCommandAllowed('git log --grep "fix: auth" -n 5')).toBe(true)
    expect(lookAroundCommandAllowed('git log --grep=fix:auth -n 5')).toBe(true)
    expect(lookAroundCommandAllowed('git log --pretty=oneline -n 5')).toBe(true)
    expect(lookAroundCommandAllowed('git log --format=oneline -n 5')).toBe(true)
    expect(lookAroundCommandAllowed("git log --format '%h:%s' -n 5")).toBe(true)
    expect(lookAroundCommandAllowed('git diff -C --stat')).toBe(true)
  })

  it('continues to block repo redirection, object/pathspec colon syntax, patch content, and secret paths', () => {
    expect(lookAroundCommandAllowed('git -C /other/repo log')).toBe(false)
    expect(lookAroundCommandAllowed('git log -p -n 1')).toBe(false)
    expect(lookAroundCommandAllowed('git log --patch -n 1')).toBe(false)
    expect(lookAroundCommandAllowed('git log HEAD:.env')).toBe(false)
    expect(lookAroundCommandAllowed('git log :!src')).toBe(false)
    expect(lookAroundCommandAllowed('git diff .env')).toBe(false)
  })
})
