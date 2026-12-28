// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { foldProviderError, scrubProviderErrorSecrets } from './provider-error-summary'
import { NativeChatFoldedErrorCard } from './NativeChatFoldedErrorCard'
import zhOverlay from '../../../../../../shared/i18n/pelago-zh.json'
import zhHantOverlay from '../../../../../../shared/i18n/pelago-zh-Hant.json'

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
    expect(
      container.querySelector('[data-native-chat-error-chevron]')?.getAttribute(
        'data-native-chat-error-chevron'
      )
    ).toBe('right')

    // Headline uses multi-line wrapping (`line-clamp-2`) instead of single-line `truncate` so narrow split panes stay readable.
    const headline = container.querySelector('p')!
    expect(headline.className).toContain('line-clamp-2')
    expect(headline.className).not.toContain('truncate')

    // Expanding shows full technical details with a downward chevron; collapsing flips back to right.
    act(() => toggleBtn.click())
    const detailsBody = container.querySelector('[data-native-chat-error-details-body]')
    expect(detailsBody?.textContent).toContain('Trace-Id: abc-123')
    expect(toggleBtn.textContent).toContain('Hide details')
    expect(
      container.querySelector('[data-native-chat-error-chevron]')?.getAttribute(
        'data-native-chat-error-chevron'
      )
    ).toBe('down')

    act(() => toggleBtn.click())
    expect(container.querySelector('[data-native-chat-error-details-body]')).toBeNull()
    expect(
      container.querySelector('[data-native-chat-error-chevron]')?.getAttribute(
        'data-native-chat-error-chevron'
      )
    ).toBe('right')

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

  it('never misclassifies ordinary local file, git, or composer errors as Model Routing Center provider errors', () => {
    const fileMissing = foldProviderError('File src/components/foo.ts does not exist')
    expect(fileMissing.category).toBe('generic')
    expect(fileMissing.suggestModelRouting).toBe(false)
    expect(fileMissing.headline).toBe('File src/components/foo.ts does not exist')

    const modelFileMissing = foldProviderError('File src/model.ts does not exist')
    expect(modelFileMissing.category).toBe('generic')
    expect(modelFileMissing.suggestModelRouting).toBe(false)

    const gitBranchMissing = foldProviderError('fatal: branch feature/billing does not exist')
    expect(gitBranchMissing.category).toBe('generic')
    expect(gitBranchMissing.suggestModelRouting).toBe(false)

    const lineNumber429 = foldProviderError('Syntax error on line 429 in src/billing/invoice.ts')
    expect(lineNumber429.category).toBe('generic')
    expect(lineNumber429.suggestModelRouting).toBe(false)

    // Real LLM provider model-not-found & status-framed 429/402/502 still classify accurately.
    const realModelNotFound = foldProviderError(
      'HTTP 404: {"error":{"message":"The model `gpt-99-unknown` does not exist or you do not have access to it."}}'
    )
    expect(realModelNotFound.category).toBe('model-not-found')
    expect(realModelNotFound.suggestModelRouting).toBe(true)

    const real429 = foldProviderError('Request failed with status 429')
    expect(real429.category).toBe('rate-limit')
    expect(real429.suggestRetry).toBe(true)
  })

  it('defensively scrubs leaked token-like secrets before rendering folded error details', () => {
    const fakeApiKey = ['sk', 'proj', 'syntheticTestKey9876543210'].join('-')
    const fakeBearer = ['Bearer', 'eyJhbGciOiSyntheticTestToken1234567890'].join(' ')
    const rawError = `HTTP 502 Bad Gateway\nAuthorization: ${fakeBearer}\nKey: ${fakeApiKey}`

    expect(scrubProviderErrorSecrets(rawError)).not.toContain(fakeApiKey)
    expect(scrubProviderErrorSecrets(rawError)).not.toContain('eyJhbGciOiSyntheticTestToken')
    // Non-secret prose mentioning Bearer authentication stays intact.
    expect(scrubProviderErrorSecrets('Use Bearer authentication for this endpoint.')).toBe(
      'Use Bearer authentication for this endpoint.'
    )

    const folded = foldProviderError(rawError)
    expect(folded.details).not.toContain(fakeApiKey)
    expect(folded.details).not.toContain('eyJhbGciOiSyntheticTestToken')
    expect(folded.details).toContain('[redacted-secret]')

    act(() => {
      root.render(
        <NativeChatFoldedErrorCard
          folded={folded}
          extraDetails={`stderr frame with ${fakeApiKey}`}
        />
      )
    })
    const toggleBtn = container.querySelector<HTMLButtonElement>(
      '[data-native-chat-error-details-toggle]'
    )!
    act(() => toggleBtn.click())
    const detailsText = container.querySelector('[data-native-chat-error-details-body]')?.textContent
    expect(detailsText).not.toContain(fakeApiKey)
    expect(detailsText).toContain('[redacted-secret]')
  })

  it('[#274 P2-2] localizes runaway_tool_args folded error headline cleanly across en, zh, and zh-Hant', () => {
    const raw =
      'runaway_tool_args: Tool call "write_file" arguments degenerated into "runaway_loop_token " repeated across 16384 characters; stream aborted by runaway circuit breaker. Retry with concise valid arguments.'
    const makeT = (overlay: Record<string, unknown>) => (key: string, fallback?: string) => {
      let cur: unknown = overlay
      for (const seg of key.split('.')) {
        cur = cur && typeof cur === 'object' && seg in cur ? (cur as Record<string, unknown>)[seg] : undefined
      }
      return typeof cur === 'string' ? cur : (fallback ?? key)
    }

    const foldedEn = foldProviderError(raw)
    expect(foldedEn.category).toBe('runaway-tool-args')
    expect(foldedEn.suggestRetry).toBe(true)
    expect(foldedEn.suggestModelRouting).toBe(true)
    expect(foldedEn.headline).toContain('kept repeating itself')
    expect(foldedEn.details).toContain('runaway_tool_args')

    const foldedZh = foldProviderError(raw, null, makeT(zhOverlay) as never)
    expect(foldedZh.category).toBe('runaway-tool-args')
    expect(foldedZh.headline).toBe('AI 一直在重复同样的内容，Pelago 已停止这次回复。请重试，或换一个模型。')
    expect(foldedZh.details).toContain('write_file')

    const foldedZhHant = foldProviderError(raw, null, makeT(zhHantOverlay) as never)
    expect(foldedZhHant.headline).toBe('AI 一直在重複同樣的內容，Pelago 已停止這次回覆。請重試，或換一個模型。')
  })
})
