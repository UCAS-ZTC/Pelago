// Pure sanitization, fingerprint, and bounded-timeout helpers for restart & readiness self-checks.
import { createHash } from 'node:crypto'
import { stripCredentialsFromMessage } from '../../../shared/git/remotes/git-remote-error'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'

const WINDOWS_PATH_RE = /[A-Za-z]:\\(?:[^\s"'`<>|]+\\)*[^\s"'`<>|]*/g
const POSIX_HOME_PATH_RE = /\/(?:Users|home|mnt|var|etc|tmp)\/[^\s"'`<>|]+/g
const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>|]+/gi
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g

function replaceControlChars(input: string): string {
  let out = ''
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i)
    out += code <= 0x1f || code === 0x7f ? ' ' : input[i]!
  }
  return out
}

export function restartCheckFingerprint(parts: readonly (string | number | null | undefined)[]): string {
  return createHash('sha256')
    .update(parts.map((part) => String(part ?? '')).join('\0'))
    .digest('hex')
    .slice(0, 16)
}

/** Strips URLs/userinfo, token-shaped strings, paths, emails, and control characters from display labels. */
export function sanitizeRestartCheckText(raw: string | null | undefined, maxLen = 80): string {
  if (!raw) {
    return ''
  }
  const stripped = replaceControlChars(stripCredentialsFromMessage(raw).replace(URL_RE, '[url]'))
  const scrubbed = scrubDirectToolText(stripped, [])
    .replace(WINDOWS_PATH_RE, '[path]')
    .replace(POSIX_HOME_PATH_RE, '[path]')
    .replace(EMAIL_RE, '[account]')
    .replace(/\s+/g, ' ')
    .trim()
  return scrubbed.length > maxLen ? `${scrubbed.slice(0, Math.max(1, maxLen - 1))}\u2026` : scrubbed
}

export type BoundedCheckOutcome<T> =
  | { ok: true; value: T; durationMs: number }
  | { ok: false; reason: 'timeout' | 'aborted' | 'error'; durationMs: number }

/** Runs a single check category with a hard wall-clock timeout and parent-abort propagation; never rejects. */
export async function runWithBoundedTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  options: { parentSignal?: AbortSignal; now?: () => number } = {}
): Promise<BoundedCheckOutcome<T>> {
  const now = options.now ?? Date.now
  const startedAt = now()
  const parent = options.parentSignal
  if (parent?.aborted) {
    return { ok: false, reason: 'aborted', durationMs: 0 }
  }
  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const onParentAbort = () => controller.abort(parent?.reason)
  parent?.addEventListener('abort', onParentAbort, { once: true })

  try {
    const boundMs = Math.max(0, timeoutMs)
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true
        controller.abort(new Error('restart_check_timeout'))
        reject(new Error('restart_check_timeout'))
      }, boundMs)
      timer.unref?.()
    })
    const abortPromise = new Promise<never>((_resolve, reject) => {
      if (parent?.aborted) {
        reject(new Error('restart_check_aborted'))
        return
      }
      parent?.addEventListener('abort', () => reject(new Error('restart_check_aborted')), {
        once: true
      })
    })
    const taskPromise = Promise.resolve().then(() => task(controller.signal))
    taskPromise.catch(() => undefined)
    const value = await Promise.race([taskPromise, timeoutPromise, abortPromise])
    return { ok: true, value, durationMs: Math.max(0, now() - startedAt) }
  } catch {
    const durationMs = Math.max(0, now() - startedAt)
    if (timedOut) {
      return { ok: false, reason: 'timeout', durationMs }
    }
    if (parent?.aborted) {
      return { ok: false, reason: 'aborted', durationMs }
    }
    return { ok: false, reason: 'error', durationMs }
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
    parent?.removeEventListener('abort', onParentAbort)
  }
}
