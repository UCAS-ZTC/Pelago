import { withRemoteRuntimeTailscaleHint } from '../../../../../shared/remote-runtime/remote-runtime-tailscale-hint'
import type { WebRuntimeConnectionState } from './web-runtime-connection-frame-router'

type WebRuntimeConnectionWaiterOptions = {
  endpoint: string
  getState: () => WebRuntimeConnectionState
  getAuthError: () => Error
  isIntentionallyClosed: () => boolean
}

function formatWebRuntimeUnreachableMessage(baseMessage: string, endpoint: string): string {
  const hinted = withRemoteRuntimeTailscaleHint(baseMessage, endpoint)
  if (hinted !== baseMessage) {
    return hinted
  }
  const compatBase = baseMessage.replace('remote Pelago runtime', 'remote Orca runtime')
  return withRemoteRuntimeTailscaleHint(compatBase, endpoint).replace(
    'remote Orca runtime',
    'remote Pelago runtime'
  )
}

export class WebRuntimeConnectionWaiters {
  private readonly waiters: { resolve: () => void; reject: (error: unknown) => void }[] = []

  constructor(private readonly options: WebRuntimeConnectionWaiterOptions) {}

  wait(timeoutMs = 30_000, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(signal.reason)
    }
    if (this.options.getState() === 'connected') {
      return Promise.resolve()
    }
    if (this.options.getState() === 'auth-failed') {
      return Promise.reject(this.options.getAuthError())
    }
    if (this.options.isIntentionallyClosed()) {
      return Promise.reject(
        Object.assign(new Error('Remote Pelago runtime connection closed.'), {
          code: 'remote_runtime_unavailable'
        })
      )
    }
    return new Promise((resolve, reject) => {
      const cleanup = (): void => {
        window.clearTimeout(timeout)
        signal?.removeEventListener('abort', abort)
        const index = this.waiters.indexOf(waiter)
        if (index !== -1) {
          this.waiters.splice(index, 1)
        }
      }
      const abort = (): void => {
        cleanup()
        reject(signal?.reason)
      }
      const timeout = window.setTimeout(() => {
        cleanup()
        reject(
          Object.assign(
            new Error(
              formatWebRuntimeUnreachableMessage(
                'Timed out while connecting to the remote Pelago runtime.',
                this.options.endpoint
              )
            ),
            { code: 'runtime_timeout' }
          )
        )
      }, timeoutMs)
      const waiter = {
        resolve: () => {
          cleanup()
          resolve()
        },
        reject: (error: unknown) => {
          cleanup()
          reject(error)
        }
      }
      this.waiters.push(waiter)
      signal?.addEventListener('abort', abort, { once: true })
    })
  }

  resolveAll(): void {
    for (const waiter of this.waiters.splice(0)) {
      waiter.resolve()
    }
  }

  rejectUnavailable(): void {
    this.rejectAll(
      Object.assign(
        new Error(
          formatWebRuntimeUnreachableMessage(
            'Could not connect to the remote Pelago runtime.',
            this.options.endpoint
          )
        ),
        { code: 'remote_runtime_unavailable' }
      )
    )
  }

  rejectAll(error: unknown): void {
    for (const waiter of this.waiters.splice(0)) {
      waiter.reject(error)
    }
  }
}
