import { afterEach, describe, expect, it, vi } from 'vitest'
import { automationRunFailure } from '../../shared/automations/history/automation-run-failure-copy'
import zh from '../../shared/i18n/pelago-zh.json'
import * as surface from '../runtime/construction/runtime-desktop-surface'
import {
  automationFailureNoticeText,
  automationNeedsNoticeText
} from './automation-owner-notice-text'

const chinese = (key: string, _english: string, values: Record<string, unknown> = {}): string =>
  key
    .split('.')
    .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], zh)!
    .toString()
    .replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values[name]))

const spyLanguage = (): void => {
  vi.spyOn(surface, 'getRuntimeDesktopSurface').mockReturnValue({
    translateNotification: chinese
  } as unknown as ReturnType<typeof surface.getRuntimeDesktopSurface>)
}

afterEach(() => vi.restoreAllMocks())

describe('notices of a scheduled task', () => {
  it('speak the language of the screens, with the figures in place', () => {
    spyLanguage()
    const failures = [
      automationRunFailure('runCostCapExceeded', { spent: '$1.20', limit: '$1.00' }),
      automationRunFailure('dailyCostCapReached', { spent: '$1.20', limit: '$1.00' }),
      automationRunFailure('runDurationCapExceeded', { minutes: '30' })
    ]
    for (const failure of failures) {
      const text = automationFailureNoticeText(failure)
      expect(text).not.toBe(failure.error)
      expect(text).not.toMatch(/\{\{|undefined/)
    }
  })

  it('mark what somebody outside wrote, and leave the employee\u2019s own words alone', () => {
    spyLanguage()
    expect(automationNeedsNoticeText('Sign in again', false)).toBe('Sign in again')
    expect(automationNeedsNoticeText('Sign in again', true)).toMatch(/.+Sign in again$/)
  })
})
