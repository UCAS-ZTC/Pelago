// @vitest-environment happy-dom
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { useAppStore } from '@/store/index'
import {
  resolvePelagoWelcomeSubtitle,
  usePelagoAutoWelcomeState
} from './PelagoWelcomeChrome'
import { PelagoWelcomeEnvironmentStep } from './PelagoWelcomeEnvironmentStep'

const initialStore = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState(initialStore, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore, true)
})

describe('[R1-41 & R1-20] PelagoWelcomeChrome copy, Step 2 layout & useShallow narrowing', () => {
  it('uses accurate Step 2 subtitle without stale language wording and renders Pelago Direct above external CLIs', () => {
    const step2Subtitle = resolvePelagoWelcomeSubtitle(2, (_key, fallback) => fallback)
    expect(step2Subtitle.toLowerCase()).not.toContain('language')
    expect(step2Subtitle).toMatch(/API keys|Ollama/i)

    const { container } = render(
      <PelagoWelcomeEnvironmentStep
        detectedAgents={[]}
        detectingAgents={false}
        detectionFailed={false}
        onRetryDetect={vi.fn()}
        uiLanguage="en"
        onSelectLanguage={vi.fn()}
        hideLanguageBar
        focus="both"
        onSelectFocus={vi.fn()}
        hasReadyFabric={false}
      />
    )
    const directCard = container.querySelector('[data-pelago-onboarding-direct-card]')
    const externalDetails = container.querySelector(
      '[data-pelago-onboarding-external-clis]'
    ) as HTMLDetailsElement
    expect(directCard).not.toBeNull()
    expect(externalDetails).not.toBeNull()
    expect(externalDetails.open).toBe(false)
    expect(
      directCard!.compareDocumentPosition(externalDetails) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('does not rerender usePelagoAutoWelcomeState when unrelated settings keys change', () => {
    const baseSettings = getDefaultSettings('/Users/test')
    useAppStore.setState({
      settings: {
        ...baseSettings,
        pelagoOnboardingSeenVersion: '99',
        theme: 'light'
      }
    })

    let renderCount = 0
    renderHook(() => {
      renderCount += 1
      return usePelagoAutoWelcomeState()
    })
    const initialRenders = renderCount

    act(() => {
      useAppStore.setState({
        settings: {
          ...baseSettings,
          pelagoOnboardingSeenVersion: '99',
          theme: 'dark'
        }
      })
    })

    expect(renderCount).toBe(initialRenders)
  })
})
