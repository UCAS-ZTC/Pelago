// Regression test for D122:
// ProfileStateWorkerAuthority.abort() must synchronously invoke writer.abort() when no idle stop
// (`this.stopping`) is active, so a same-tick call to assertCurrentRevision() cannot execute on
// the writer before abort() takes effect.
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  events: [] as string[],
  writerAborted: false
}))

vi.mock('./writer/profile-state-writer-failure-recovery', () => ({
  createProfileStateWriter: () => ({
    ready: Promise.resolve(),
    acknowledgedRevision: 1,
    assertWritable: vi.fn(),
    stopAdmission: vi.fn(),
    abort: vi.fn(async () => {
      mocks.writerAborted = true
      mocks.events.push('writer.abort')
    }),
    assertCurrentRevision: vi.fn(async () => {
      mocks.events.push(mocks.writerAborted ? 'assert:after-abort' : 'assert:before-abort')
      if (mocks.writerAborted) {
        throw new Error('writer aborted')
      }
    }),
    close: vi.fn(async () => {})
  }),
  closeIndeterminateProfileStateWriter: vi.fn()
}))

vi.mock('./profile-state-worker-authority-helpers', () => ({
  createProfileStateBackupRotation: () => ({
    schedule: vi.fn(),
    stop: vi.fn(),
    drain: vi.fn(async () => {})
  }),
  drainProfileStateAuthorityClose: vi.fn(async () => {})
}))

import { ProfileStateWorkerAuthority } from './profile-state-worker-authority'

describe('ProfileStateWorkerAuthority.abort() synchronously aborts live writer (D122)', () => {
  it('calls writer.abort() synchronously before a same-tick assertCurrentRevision() reaches the writer', async () => {
    mocks.events.length = 0
    mocks.writerAborted = false

    const authority = new ProfileStateWorkerAuthority({
      databasePath: '/tmp/test.db',
      profileId: 'prof-1',
      revision: 1
    } as never)

    const aborting = authority.abort()
    const checking = authority.assertCurrentRevision().catch((err: Error) => err.message)

    await aborting
    await checking

    // writer.abort must fire synchronously in abort() (before same-tick assertCurrentRevision),
    // and assertCurrentRevision must never run against a non-aborted writer.
    expect(mocks.events).not.toContain('assert:before-abort')
    expect(mocks.events[0]).toBe('writer.abort')
  })
})
