// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { foldProviderError } from './provider-error-summary'
import { NativeChatFoldedErrorCard } from './NativeChatFoldedErrorCard'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('Provider error 1-line clean fold', () => {
  it('condenses HTTP/JSON/HTML/stacktrace provider errors into crisp 1-line summaries with raw details', () => {
    const rateLimited = foldProviderError(
      'HTTP 429: {"error":{"type":"rate_limit_error","message":"Too many requests per minute"}}'
    )
    expect(rateLimited.category).toBe('rate-limit')
    expect(rateLimited.headline).not.toContain('\n')
    expect(rateLimited.details).toContain('rate_limit_error')
    expect(rateLimited.suggestRetry).toBe(true)
    expect(rateLimited.suggestModelRouting).toBe(true)

    const authErr = foldProviderError(
      'Upstream failed with status 401 {"error":{"message":"invalid x-api-key"}}'
    )
    expect(authErr.category).toBe('auth')
    expect(authErr.suggestModelRouting).toBe(true)
    expect(authErr.details).toContain('invalid x-api-key')

    const htmlErr = foldProviderError('<!DOCTYPE html><html><title>502 Bad Gateway</title></html>')
    expect(htmlErr.category).toBe('html-response')
    expect(htmlErr.suggestModelRouting).toBe(true)
    expect(htmlErr.details).toContain('<!DOCTYPE html>')

    const stackErr = foldProviderError(
      'Error: Provider stream closed\n    at Socket.onClose (node:net:123:12)\n    at emitClose'
    )
    expect(stackErr.headline).toBe('Error: Provider stream closed')
    expect(stackErr.details).toContain('at Socket.onClose')

    const shortClean = foldProviderError('Request cancelled by user.')
    expect(shortClean.headline).toBe('Request cancelled by user.')
    expect(shortClean.details).toBeNull()
  })

  it('renders 1-line folded error card with expand toggle, Retry, and Model Routing Center action', () => {
    const onRetry = vi.fn()
    const onOpenModelRouting = vi.fn()
    const folded = foldProviderError(
      'HTTP 429 {"error":{"message":"Rate limit reached for gpt-5"}}\nTrace-Id: abc-123'
    )

    act(() => {
      root.render(
        <NativeChatFoldedErrorCard
          folded={folded}
          onRetry={onRetry}
          onOpenModelRouting={onOpenModelRouting}
        />
      )
    })

    // Collapsed by default — raw trace is hidden until toggled.
    expect(container.querySelector('[data-native-chat-error-details-body]')).toBeNull()
    const toggleBtn = container.querySelector<HTMLButtonElement>(
      '[data-native-chat-error-details-toggle]'
    )!
    expect(toggleBtn.textContent).toContain('Show details')

    // Expanding shows full technical details; collapsing hides it again.
    act(() => toggleBtn.click())
    const detailsBody = container.querySelector('[data-native-chat-error-details-body]')
    expect(detailsBody?.textContent).toContain('Trace-Id: abc-123')
    expect(toggleBtn.textContent).toContain('Hide details')

    act(() => toggleBtn.click())
    expect(container.querySelector('[data-native-chat-error-details-body]')).toBeNull()

    // Quick actions invoke Retry and Model Routing Center callbacks.
    act(() => container.querySelector<HTMLButtonElement>('[data-native-chat-error-retry]')!.click())
    expect(onRetry).toHaveBeenCalledTimes(1)

    const routingBtn = container.querySelector<HTMLButtonElement>(
      '[data-native-chat-error-open-routing]'
    )!
    expect(routingBtn.textContent).toContain('Model Routing Center')
    act(() => routingBtn.click())
    expect(onOpenModelRouting).toHaveBeenCalledTimes(1)
  })
})
