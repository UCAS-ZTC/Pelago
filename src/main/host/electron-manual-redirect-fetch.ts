import { Readable } from 'node:stream'
import { net, type ClientRequest, type Session } from 'electron'

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])

function webBody(response: Readable, request: ClientRequest): ReadableStream<Uint8Array> {
  const chunks: AsyncIterator<Uint8Array> = response[Symbol.asyncIterator]()
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await chunks.next()
      if (done) {
        controller.close()
      } else {
        controller.enqueue(value)
      }
    },
    // iterator.return() would queue behind a pending read on a stalled body.
    cancel: () => {
      response.destroy()
      request.abort()
    }
  })
}

/** net.fetch rejects manual redirects; expose each hop so callers can validate its destination. `session` carries the request on that session's proxy route. */
export function fetchWithElectronManualRedirects(
  url: string,
  init: RequestInit = {},
  session?: Session
): Promise<Response> {
  const { signal } = init
  if (signal?.aborted) {
    return Promise.reject(signal.reason)
  }
  const method = (init.method ?? 'GET').toUpperCase()
  return new Promise((resolve, reject) => {
    const request = net.request({
      url,
      method,
      redirect: 'manual',
      credentials: 'omit',
      ...(session ? { session } : {})
    })
    if (init.headers) {
      const hdrs = new Headers(init.headers)
      hdrs.forEach((value, key) => {
        if (key.toLowerCase() !== 'host') {
          request.setHeader(key, value)
        }
      })
    }
    let settled = false
    const onAbortBeforeResponse = (): void => {
      fail(signal?.reason ?? new Error('Request aborted.'))
    }
    const detachInitialAbort = (): void => {
      signal?.removeEventListener('abort', onAbortBeforeResponse)
    }
    const fail = (error: unknown): void => {
      if (settled) {
        return
      }
      settled = true
      detachInitialAbort()
      request.abort()
      reject(error)
    }
    signal?.addEventListener('abort', onAbortBeforeResponse, { once: true })
    request.on('redirect', (statusCode, _method, redirectUrl, responseHeaders) => {
      if (settled) {
        return
      }
      try {
        settled = true
        detachInitialAbort()
        const headers = new Headers({ location: redirectUrl })
        for (const [key, values] of Object.entries(responseHeaders)) {
          headers.set(key, values.join(', '))
        }
        resolve(new Response(null, { headers, status: statusCode }))
        request.abort()
      } catch (error) {
        request.abort()
        reject(error)
      }
    })
    request.on('response', (response) => {
      if (settled) {
        if (response instanceof Readable) {
          response.destroy()
        }
        return
      }
      if (!(response instanceof Readable)) {
        fail(new TypeError('Electron response is not a readable stream'))
        return
      }
      try {
        settled = true
        detachInitialAbort()
        const headers = new Headers()
        for (const [key, value] of Object.entries(response.headers)) {
          headers.set(key, Array.isArray(value) ? value.join(', ') : value)
        }
        const body = NULL_BODY_STATUSES.has(response.statusCode) ? null : webBody(response, request)
        // Caller deadlines and late errors must also end stalled bodies.
        const onBodyAbort = (): void => {
          response.destroy(signal?.reason instanceof Error ? signal.reason : new Error('Request aborted.'))
          request.abort()
        }
        if (signal && body) {
          signal.addEventListener('abort', onBodyAbort, { once: true })
          response.once('close', () => signal.removeEventListener('abort', onBodyAbort))
        }
        request.on('error', (error) => response.destroy(error))
        resolve(new Response(body, { headers, status: response.statusCode }))
        if (!body) {
          response.destroy()
          request.abort()
        }
      } catch (error) {
        response.destroy()
        request.abort()
        reject(error)
      }
    })
    request.on('error', (error) => fail(error))
    if (typeof init.body === 'string') {
      request.write(Buffer.from(init.body, 'utf8'))
    } else if (init.body instanceof Uint8Array) {
      request.write(Buffer.from(init.body.buffer, init.body.byteOffset, init.body.byteLength))
    }
    request.end()
  })
}
