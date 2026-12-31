import { describe, expect, it } from 'vitest'
import { capsuleNoticeClearance } from './use-capsule-notice-clearance'

describe('notices stay clear of the capsule', () => {
  const rect = (left: number, top: number, width = 720, height = 46) => ({
    top,
    bottom: top + height,
    right: left + width,
    width
  })

  it('rises above it in a small window, where a toast lay on the send button', () => {
    expect(capsuleNoticeClearance(rect(257, 646), { width: 1024, height: 728 })).toBe(90)
  })

  it('leaves notices where they are when the window is wide enough for both', () => {
    expect(capsuleNoticeClearance(rect(724, 983), { width: 1920, height: 1056 })).toBeNull()
  })

  it('leaves them alone when the capsule was dragged up the page', () => {
    expect(capsuleNoticeClearance(rect(257, 200), { width: 1024, height: 728 })).toBeNull()
  })
})
