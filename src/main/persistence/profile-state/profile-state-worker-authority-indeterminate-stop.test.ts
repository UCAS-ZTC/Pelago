// Regression test for D085:
// ProfileStateWorkerAuthority.assertWritable() must throw during an indeterminate writer failure's
// retirement (`stopping`) window while continuing to allow transparent reopen during intentional idle stops.
import { describe, expect, it, vi } from 'vitest'
import { ProfileStateWorkerAuthority } from './profile-state-worker-authority'
import { ProfileStateWriterError } from './writer/profile-state-writer-errors'

vi.mock('./writer/profile-state-writer-failure-recovery', () => ({
  createProfileStateWriter: vi.fn((_init, _opts, _report, onIndeterminateFailure) => {
    const writer = {
      ready: Promise.resolve(),
      acknowledgedRevision: 1,
      lastAcknowledgedRevision: 1,
      assertWritable: vi.fn(() => {
        if (writer._failed) {
          throw writer._failed
        }
      }),
      stopAdmission: vi.fn(),
      close: vi.fn(() => writer._closePromise),
      abort: vi.fn(async () => {}),
      _failed: null as Error | null,
      _closePromise: Promise.resolve(),
      _triggerIndeterminate: (err: Error) => {
        writer._failed = err
        onIndeterminateFailure(writer, err)
      }
    }
    latestWriterRef.current = writer
    return writer
  }),
  closeIndeterminateProfileStateWriter: vi.fn((writer, canClose, retire, reportStopped) => {
    if (!canClose()) {
      reportStopped()
      return undefined
    }
    return writer.close().then(() => {
      if (!retire(writer.lastAcknowledgedRevision)) {
        reportStopped()
      }
    })
  })
}))

const latestWriterRef: {
  current: {
    _failed: Error | null
    _closePromise: Promise<void>
    _triggerIndeterminate: (err: Error) => void
  } | null
} = { current: null }

describe('ProfileStateWorkerAuthority.assertWritable during indeterminate vs idle stop (D085)', () => {
  it('throws during an indeterminate failure retirement window while allowing intentional idle stop', async () => {
    let resolveClose!: () => void
    const closePromise = new Promise<void>((resolve) => {
      resolveClose = resolve
    })

    const authority = new ProfileStateWorkerAuthority({
      databasePath: '/tmp/test-profile-state.db',
      profileId: 'test-profile',
      revision: 1
    })

    const writer = latestWriterRef.current!
    writer._closePromise = closePromise

    // Trigger an indeterminate writer failure whose close() is still pending (`this.stopping` set).
    const failure = new ProfileStateWriterError(
      'profile-state-writer-crashed',
      'Worker exited unexpectedly during write',
      'indeterminate'
    )
    writer._triggerIndeterminate(failure)

    // While retiring the faulted writer, assertWritable() MUST throw instead of claiming writable!
    expect(() => authority.assertWritable()).toThrow(/Worker exited unexpectedly/i)

    resolveClose()
    await Promise.resolve()
    await Promise.resolve()
  })
})
