// Moves between the tabs of an employee's settings and the subpages over them: where Back leads, what Escape does, which
// questions come first, and where scroll and focus stand afterwards.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { registerWindowCloseGuard } from '@/app-shell/shutdown/window-close-request-coordinator'
import { isIntentionalAppRestartInProgress } from '@/app-shell/updates/updater-beforeunload'
import { createBotSettingsLeaveGuards } from '@/components/bots/settings-view/bot-settings-leave-guard'
import {
  employeeSettingsLanding,
  type BotSettingsHost,
  type EmployeeSettingsSubpage,
  type EmployeeSettingsTab,
  setBotSettingsPlace,
  useBotSettingsPlace
} from '@/components/bots/settings-view/bot-settings-place'
import { registerSettingsDraftGuard } from '@/components/settings/page/settings-leave-guard'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'

/** How the drawer around the settings asks before it closes, and hands them its Escape. */
export type EmployeeSettingsControl = {
  askLeave: () => Promise<boolean>
  handleEscape: (target?: EventTarget | null) => Promise<void>
}

function findScroller(screen: HTMLElement, host: BotSettingsHost): HTMLElement | null {
  if (host === 'sheet') {
    return screen
  }
  let parent = screen.parentElement
  while (parent) {
    const { overflowY } = getComputedStyle(parent)
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return parent
    }
    parent = parent.parentElement
  }
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : null
}

function isInsideInlineEscapeScope(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-inline-escape-scope]') !== null
}

/** Focus moves with the screen only when it was on it, or on nothing but what holds it. */
function mayMoveFocus(root: HTMLElement): boolean {
  const active = document.activeElement
  return !active || active.contains(root) || root.contains(active)
}

export function useEmployeeSettingsScreens({
  botId,
  host,
  dirty,
  askDrafts,
  onExit,
  controlRef
}: {
  botId: string
  host: BotSettingsHost
  /** Whether a tab has unsaved changes. */
  dirty: boolean
  /** Asks about them; true when they are gone. */
  askDrafts: () => Promise<boolean>
  onExit: () => void
  controlRef?: React.MutableRefObject<EmployeeSettingsControl | null>
}) {
  const place = useBotSettingsPlace(host, botId)
  const { tab, subpage, section } = employeeSettingsLanding(place)
  const guards = useMemo(() => createBotSettingsLeaveGuards(), [])
  const rootRef = useRef<HTMLDivElement | null>(null)
  const scrollTops = useRef(new Map<EmployeeSettingsTab, number>())
  // The subpage Back left, whose row takes focus on its tab.
  const cameFrom = useRef<EmployeeSettingsSubpage | null>(null)

  const scroller = useCallback((): HTMLElement | null => {
    const screen = rootRef.current?.querySelector<HTMLElement>(
      `[data-employee-settings-screen="${subpage ? 'subpage' : 'tabs'}"]`
    )
    return screen ? findScroller(screen, host) : null
  }, [host, subpage])
  const keepScroll = (): void => {
    const top = subpage ? undefined : scroller()?.scrollTop
    if (top !== undefined) {
      scrollTops.current.set(tab, top)
    }
  }
  const open = (next: EmployeeSettingsSubpage): void => {
    keepScroll()
    setBotSettingsPlace(host, { botId, page: next })
  }
  const selectTab = (next: EmployeeSettingsTab): void => {
    keepScroll()
    setBotSettingsPlace(host, { botId, page: null, tab: next })
  }

  // One question at a time: a second press on Close must not queue the same one again.
  const asking = useRef(false)
  const askLeave = useCallback(async (): Promise<boolean> => {
    if (asking.current) {
      return false
    }
    asking.current = true
    const allowed = (subpage === null || (await guards.ask())) && (await askDrafts())
    asking.current = false
    return allowed
  }, [askDrafts, guards, subpage])
  const exit = useCallback(async (): Promise<void> => {
    if (await askLeave()) {
      onExit()
    }
  }, [askLeave, onExit])
  const back = useCallback(async (): Promise<void> => {
    if (subpage === null) {
      await exit()
      return
    }
    if (await guards.ask()) {
      cameFrom.current = subpage
      setBotSettingsPlace(host, { botId, page: null, tab })
    }
  }, [botId, exit, guards, host, subpage, tab])

  useLayoutEffect(() => {
    const root = rootRef.current
    const scrolls = scroller()
    if (!root) {
      return
    }
    const moveFocus = mayMoveFocus(root)
    if (subpage) {
      if (scrolls) {
        scrolls.scrollTop = 0
      }
      if (moveFocus) {
        root
          .querySelector<HTMLElement>('[data-employee-settings-screen="subpage"]')
          ?.focus({ preventScroll: true })
      }
      return
    }
    const keptTop = scrollTops.current.get(tab)
    if (scrolls && (host === 'sheet' || keptTop !== undefined)) {
      scrolls.scrollTop = keptTop ?? 0
    }
    if (section) {
      root
        .querySelector(`[data-employee-settings-section="${section}"]`)
        ?.scrollIntoView({ block: 'start' })
    }
    const left = cameFrom.current
    cameFrom.current = null
    if (left && moveFocus) {
      root
        .querySelector<HTMLElement>(`[data-settings-page="${left}"]`)
        ?.focus({ preventScroll: true })
    }
  }, [host, scroller, section, subpage, tab])

  useEffect(() => {
    if (!controlRef) {
      return undefined
    }
    controlRef.current = {
      askLeave,
      handleEscape: async (target) => {
        if (!isInsideInlineEscapeScope(target ?? document.activeElement)) {
          await back()
        }
      }
    }
    return () => {
      controlRef.current = null
    }
  }, [askLeave, back, controlRef])

  // Closing the window, or leaving Settings, asks as Back does.
  const asks = subpage !== null || dirty
  useEffect(() => {
    if (!asks) {
      return undefined
    }
    const stopWindow = registerWindowCloseGuard(() =>
      isIntentionalAppRestartInProgress() ? true : askLeave()
    )
    const stopSettings = host === 'page' ? registerSettingsDraftGuard(askLeave) : undefined
    return () => {
      stopWindow()
      stopSettings?.()
    }
  }, [askLeave, asks, host])

  // Settings closes on a document-level Escape, so over a tab this host takes it first.
  useEffect(() => {
    if (host !== 'page' || !subpage) {
      return undefined
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        isImeOwnedKeyboardEvent(event) ||
        isInsideInlineEscapeScope(event.target) ||
        hasVisibleOverlay()
      ) {
        return
      }
      event.preventDefault()
      void back()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [back, host, subpage])

  return {
    rootRef,
    guards,
    tab,
    subpage,
    memoryTab: place?.memoryTab,
    open,
    selectTab,
    askLeave,
    back,
    exit
  }
}
