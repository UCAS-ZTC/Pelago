// Slim floating capsule at the bottom of Pelago Briefing home for assigning tasks to the Chief of Staff.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { WifiOff } from 'lucide-react'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import { KeptSecretsNoticeBar } from '@/components/kept-secrets/KeptSecretsNoticeBar'
import { useRailPageRoot } from '@/components/rail-page/RailPage'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useFloatingDrag } from '@/lib/overlay-interaction/floating-drag/use-floating-drag'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { ImeTextarea } from '@/lib/text-input/ime/ime-text-field'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import { orgRoleInSentence } from '../../../../shared/ztc-bots/pelago-org-term-words'
import type { PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import {
  DEFAULT_ASK_CHIEF_CAPSULE_POSITION,
  setAskChiefCapsulePosition,
  useAskChiefCapsulePosition
} from './pelago-ask-chief-capsule-position'
import {
  CapsuleAvatarButton,
  CapsuleNoChiefBar,
  CapsulePausedBar,
  CapsuleSendButton
} from './PelagoAskChiefCapsuleParts'
import { useAskChiefCapsuleActions } from './use-ask-chief-capsule-actions'
import { useCapsuleNoticeClearance } from './use-capsule-notice-clearance'
import './pelago-ask-chief-capsule.css'

const CAPSULE_EDGE_INSET_PX = 12
const CAPSULE_BOTTOM_INSET_PX = 27
const CAPSULE_DRAG_THRESHOLD_PX = 5
const IDLE_TEXTAREA_HEIGHT_PX = 22
const EXPANDED_LINE_HEIGHT_PX = 24
const MAX_VISIBLE_LINES = 4
const MAX_TEXTAREA_HEIGHT_PX = EXPANDED_LINE_HEIGHT_PX * MAX_VISIBLE_LINES
const NO_DRAG_SELECTOR = 'textarea, input, [data-capsule-no-drag]'

export type PelagoAskChiefCapsuleProps = {
  hostId?: string
  chiefBot: Bot | null
  target: PelagoOrgRpcTarget
  offline?: boolean
  /** Optional bounds container; defaults to the enclosing RailPage frame so the capsule floats over scrolling content. */
  boundsRef?: RefObject<HTMLElement | null>
  /** Renders directly inside the caller instead of portaling into RailPage (used by isolated fixtures). */
  inline?: boolean
  onNavigateSection: (section: ZtcDashboardSection) => void
  onDispatched: () => Promise<void>
}

export function PelagoAskChiefCapsule({
  hostId,
  chiefBot,
  target,
  offline = false,
  boundsRef,
  inline = false,
  onNavigateSection,
  onDispatched
}: PelagoAskChiefCapsuleProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const railPageRootRef = useRailPageRoot()
  const effectiveBoundsRef = boundsRef ?? railPageRootRef
  const shellRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const suppressAvatarClickRef = useRef(false)
  const [bounds, setBounds] = useState<HTMLElement | null>(null)
  const [minTop, setMinTop] = useState(CAPSULE_EDGE_INSET_PX)
  const [inputFocused, setInputFocused] = useState(false)

  useLayoutEffect(() => {
    if (effectiveBoundsRef?.current) {
      setBounds(effectiveBoundsRef.current)
    }
  }, [effectiveBoundsRef])

  useEffect(() => {
    const syncBounds = (): void => {
      const next = effectiveBoundsRef?.current ?? null
      setBounds((prev) => (prev === next ? prev : next))
    }
    syncBounds()
    if (effectiveBoundsRef?.current) {
      return
    }
    const frame = requestAnimationFrame(syncBounds)
    return () => cancelAnimationFrame(frame)
  }, [effectiveBoundsRef])

  useLayoutEffect(() => {
    if (!bounds) {
      setMinTop(CAPSULE_EDGE_INSET_PX)
      return
    }
    const updateMinTop = (): void => {
      const header = bounds.querySelector<HTMLElement>('[data-rail-page-header]')
      setMinTop(
        header && header.offsetHeight > 0
          ? header.offsetHeight + CAPSULE_EDGE_INSET_PX
          : CAPSULE_EDGE_INSET_PX
      )
    }
    updateMinTop()
    const header = bounds.querySelector<HTMLElement>('[data-rail-page-header]')
    if (!header || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(updateMinTop)
    observer.observe(header)
    return () => observer.disconnect()
  }, [bounds])

  const {
    prompt,
    setPrompt,
    submitting,
    resuming,
    keptSecrets,
    offlineSendReason,
    offlineResumeReason,
    handleResumeChief,
    handleSubmit
  } = useAskChiefCapsuleActions({
    hostId,
    chiefBot,
    chiefLabel: terms.chiefLabel,
    target,
    offline,
    textareaRef,
    onDispatched
  })

  const chiefPaused = Boolean(chiefBot?.paused)
  const mode: 'active' | 'paused' | 'no-chief' = !chiefBot
    ? 'no-chief'
    : chiefPaused
      ? 'paused'
      : 'active'
  const expanded = mode === 'active' && (inputFocused || submitting)

  const focusInput = useCallback((): void => {
    if (mode === 'active') {
      textareaRef.current?.focus()
    }
  }, [mode])

  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) {
      return
    }
    if (!expanded) {
      el.style.height = `${IDLE_TEXTAREA_HEIGHT_PX}px`
      el.style.overflowY = 'hidden'
      return
    }
    el.style.height = `${EXPANDED_LINE_HEIGHT_PX}px`
    const measured = el.scrollHeight
    if (measured > 0) {
      const nextHeight = Math.min(MAX_TEXTAREA_HEIGHT_PX, Math.max(EXPANDED_LINE_HEIGHT_PX, measured))
      el.style.height = `${nextHeight}px`
      el.style.overflowY = measured > MAX_TEXTAREA_HEIGHT_PX ? 'auto' : 'hidden'
      return
    }
    const lineCount = Math.max(1, prompt.split('\n').length)
    el.style.height = `${Math.min(MAX_TEXTAREA_HEIGHT_PX, lineCount * EXPANDED_LINE_HEIGHT_PX)}px`
    el.style.overflowY = lineCount > MAX_VISIBLE_LINES ? 'auto' : 'hidden'
  }, [expanded, prompt])

  const position = useAskChiefCapsulePosition()
  const drag = useFloatingDrag({
    bounds,
    paletteRef: shellRef,
    position,
    minTop,
    edgeInset: CAPSULE_EDGE_INSET_PX,
    defaultBottomInset: CAPSULE_BOTTOM_INSET_PX,
    defaultPosition: DEFAULT_ASK_CHIEF_CAPSULE_POSITION,
    verticalAnchor: 'bottom',
    dragThresholdPx: CAPSULE_DRAG_THRESHOLD_PX,
    // Keep textarea focus and active IME composition intact when dragging the capsule out of the way.
    focusGripOnDragStart: false,
    onPositionChange: setAskChiefCapsulePosition,
    onClickWithoutDrag: focusInput,
    onDragEnd: (moved) => {
      if (moved) {
        suppressAvatarClickRef.current = true
      }
    }
  })

  const placed = drag.left !== null && drag.bottom !== null
  useKeepFloatingTerminalTriggerClear(shellRef, placed, { observeStyle: true })
  useCapsuleNoticeClearance(shellRef, `${drag.left} ${drag.bottom} ${drag.dragging}`)

  const avatarAria = chiefBot
    ? t(
        'pelago.home.askChief.avatarMoveAria',
        '{{name}}, drag to move, double-click to return to bottom center, or use arrow keys',
        { name: chiefBot.name }
      )
    : t(
        'pelago.home.askChief.avatarMoveAriaNoChief',
        'Drag to move, double-click to return to bottom center, or use arrow keys'
      )

  const chiefInSentence = orgRoleInSentence(terms.chiefLabel, chiefBot?.name, intlLocale)
  const inputLabel = t('pelago.home.askChief.capsulePlaceholder', 'What should {{label}} do?', {
    label: chiefInSentence
  })
  const placeholderText = offline ? offlineSendReason : inputLabel
  const sendDisabled = submitting || offline || (prompt.trim().length === 0 && !keptSecrets.busy)
  const sendDisabledReason = offline
    ? offlineSendReason
    : prompt.trim().length === 0
      ? t(
          'pelago.home.askChief.disabledNoMessageTooltip',
          'Enter a task instruction before dispatching.'
        )
      : undefined
  const showCollapsedPreview = mode === 'active' && !expanded && prompt.length > 0
  const showOfflineBanner = mode === 'active' && offline && prompt.trim().length > 0
  const capsuleAria = t('pelago.home.askChief.capsuleAria', 'Assign a task to {{label}}', {
    label: chiefInSentence
  })

  const handleCapsulePointerDown = (event: React.PointerEvent<HTMLElement>): void => {
    suppressAvatarClickRef.current = false
    const targetEl = event.target instanceof Element ? event.target : null
    if (targetEl?.closest(NO_DRAG_SELECTOR)) {
      return
    }
    drag.gripProps.onPointerDown?.(event)
  }

  const handleCapsuleDoubleClick = (event: React.MouseEvent<HTMLElement>): void => {
    const targetEl = event.target instanceof Element ? event.target : null
    if (targetEl?.closest(NO_DRAG_SELECTOR)) {
      return
    }
    drag.gripProps.onDoubleClick?.(event)
  }

  const avatarControl = (
    <CapsuleAvatarButton
      chiefBot={chiefBot}
      ariaLabel={avatarAria}
      onKeyDown={drag.gripProps.onKeyDown}
      onClick={() => {
        if (suppressAvatarClickRef.current) {
          suppressAvatarClickRef.current = false
          return
        }
        focusInput()
      }}
    />
  )

  const capsuleBody = (
    <div
      ref={shellRef}
      data-pelago-chief-capsule-shell=""
      data-pelago-nodrag=""
      data-position-mode={bounds ? 'absolute' : 'fixed'}
      data-placed={placed ? 'true' : 'false'}
      data-expanded={expanded ? 'true' : 'false'}
      data-dragging={drag.dragging ? 'true' : 'false'}
      data-snapping={drag.snapping ? 'true' : 'false'}
      style={
        placed
          ? { left: drag.left ?? 0, bottom: drag.bottom ?? CAPSULE_BOTTOM_INSET_PX }
          : undefined
      }
    >
      {keptSecrets.notice ? (
        <div data-capsule-no-drag="" className="pointer-events-auto">
          <KeptSecretsNoticeBar notice={keptSecrets.notice} className="shadow-floating" />
        </div>
      ) : null}
      {showOfflineBanner ? (
        <div role="status" data-pelago-chief-capsule-offline="" data-capsule-no-drag="">
          <WifiOff className="size-3.5 shrink-0" aria-hidden />
          <span>{offlineSendReason}</span>
        </div>
      ) : null}
      {mode === 'active' ? (
        <form
          role="group"
          aria-label={capsuleAria}
          data-pelago-chief-capsule=""
          data-mode="active"
          data-expanded={expanded ? 'true' : 'false'}
          data-dragging={drag.dragging ? 'true' : 'false'}
          onPointerDown={handleCapsulePointerDown}
          onDoubleClick={handleCapsuleDoubleClick}
          onSubmit={handleSubmit}
        >
          {avatarControl}
          <div data-pelago-chief-capsule-field="">
            <ImeTextarea
              ref={textareaRef}
              rows={1}
              data-pelago-chief-capsule-input=""
              value={prompt}
              disabled={submitting}
              placeholder={placeholderText}
              aria-label={inputLabel}
              className={cn('scrollbar-sleek', showCollapsedPreview && 'opacity-0')}
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              onChange={(event) => setPrompt(event.target.value)}
              onPaste={keptSecrets.handlePaste}
              onKeyDown={(event) => {
                if (isImeOwnedKeyboardEvent(event)) {
                  return
                }
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  setInputFocused(false)
                  event.currentTarget.blur()
                  return
                }
                if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
                  event.preventDefault()
                  handleSubmit()
                }
              }}
            />
            {showCollapsedPreview ? (
              <span aria-hidden="true" data-pelago-chief-capsule-preview="">
                {prompt.replace(/\r?\n+/g, ' ')}
              </span>
            ) : null}
          </div>
          <CapsuleSendButton
            submitting={submitting}
            disabled={sendDisabled}
            disabledReason={sendDisabledReason}
          />
        </form>
      ) : mode === 'paused' && chiefBot ? (
        <CapsulePausedBar
          capsuleAria={capsuleAria}
          chiefName={chiefBot.name}
          dragging={drag.dragging}
          offline={offline}
          resuming={resuming}
          offlineResumeReason={offlineResumeReason}
          avatarControl={avatarControl}
          onPointerDown={handleCapsulePointerDown}
          onDoubleClick={handleCapsuleDoubleClick}
          onResume={() => void handleResumeChief()}
        />
      ) : (
        <CapsuleNoChiefBar
          capsuleAria={capsuleAria}
          chiefLabel={terms.chiefLabel}
          dragging={drag.dragging}
          avatarControl={avatarControl}
          onPointerDown={handleCapsulePointerDown}
          onDoubleClick={handleCapsuleDoubleClick}
          onAddChief={() => onNavigateSection('org')}
        />
      )}
    </div>
  )

  const shouldPortal = !inline && !boundsRef && railPageRootRef !== null && bounds !== null
  return shouldPortal ? createPortal(capsuleBody, bounds) : capsuleBody
}
