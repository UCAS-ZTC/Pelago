// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  readZtcSharedTopic: vi.fn(),
  saveZtcSharedTopic: vi.fn(async (..._args: unknown[]) => {}),
  deleteZtcSharedTopic: vi.fn(async (..._args: unknown[]) => {}),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    error: (...args: unknown[]) => mocks.toastError(...args),
    info: (...args: unknown[]) => mocks.toastInfo(...args)
  }
}))
vi.mock('./ztc-shared-bot-client', () => ({
  readZtcSharedTopic: (...args: unknown[]) => mocks.readZtcSharedTopic(...args),
  saveZtcSharedTopic: (...args: unknown[]) => mocks.saveZtcSharedTopic(...args),
  deleteZtcSharedTopic: (...args: unknown[]) => mocks.deleteZtcSharedTopic(...args)
}))

import { getDiskBaselineSignature } from '../../../../../../shared/file-write/disk-baseline-signature'
import {
  isValidTopicFilename,
  normalizeTopicFilename,
  ZtcSharedTopicEditor
} from './ZtcSharedTopicEditor'

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
})

describe('ZtcSharedTopicEditor Unicode / Chinese topic filenames (P3-57)', () => {
  it('preserves Chinese and Unicode characters while explicitly rejecting path traversal and separators (C-12)', () => {
    expect(normalizeTopicFilename('架构规范')).toBe('架构规范.md')
    expect(normalizeTopicFilename('Q3 财报规范')).toBe('Q3-财报规范.md')
    expect(normalizeTopicFilename('  产品需求:Q3评审?.md  ')).toBe('产品需求-Q3评审.md')
    expect(normalizeTopicFilename('日本語ガイド')).toBe('日本語ガイド.md')
    expect(normalizeTopicFilename('architecture')).toBe('architecture.md')

    // Path traversal and path separators MUST be explicitly rejected, never silently stripped.
    expect(normalizeTopicFilename('../hack')).toBe('')
    expect(normalizeTopicFilename('..\\hack')).toBe('')
    expect(normalizeTopicFilename('dir/hack')).toBe('')
    expect(normalizeTopicFilename('dir\\hack')).toBe('')
    expect(normalizeTopicFilename('../逃逸路径/规范')).toBe('')

    expect(isValidTopicFilename('架构规范.md')).toBe(true)
    expect(isValidTopicFilename('Q3-财报规范.md')).toBe(true)

    // Illegal / empty / Windows reserved stems are rejected.
    expect(normalizeTopicFilename('///:::???')).toBe('')
    expect(normalizeTopicFilename('CON')).toBe('')
    expect(normalizeTopicFilename('nul.md')).toBe('')
    expect(isValidTopicFilename('../evil.md')).toBe(false)
    expect(isValidTopicFilename('bad:name.md')).toBe(false)
    expect(isValidTopicFilename('CON.md')).toBe(false)
  })

  it('[C-12] shows error and refuses to save when user inputs a traversal topic name like ../hack', async () => {
    const onSaved = vi.fn(async () => {})
    render(<ZtcSharedTopicEditor topics={[]} onSaved={onSaved} />)

    fireEvent.click(screen.getByRole('button', { name: /New topic/i }))
    fireEvent.change(screen.getByRole('textbox', { name: /New topic/i }), {
      target: { value: '../hack' }
    })
    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }))

    expect(mocks.saveZtcSharedTopic).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('creates a Chinese-named topic file from the editor UI without rejecting it', async () => {
    const onSaved = vi.fn(async () => {})
    render(<ZtcSharedTopicEditor topics={[]} onSaved={onSaved} />)

    fireEvent.click(screen.getByRole('button', { name: /New topic/i }))
    fireEvent.change(screen.getByRole('textbox', { name: /New topic/i }), {
      target: { value: '架构规范' }
    })
    fireEvent.click(screen.getByRole('button', { name: /^Create$/i }))

    await waitFor(() => {
      expect(mocks.saveZtcSharedTopic).toHaveBeenCalledWith(
        '架构规范.md',
        '# 架构规范\n\n',
        undefined,
        getDiskBaselineSignature('')
      )
    })
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(onSaved).toHaveBeenCalledTimes(1)
  })
})
