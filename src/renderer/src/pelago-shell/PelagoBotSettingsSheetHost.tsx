// The one drawer with an employee's settings, mounted by the shell: every link to them opens here. On the Organization
// page it stands beside the chart; on every other page it covers the page's right side.
import { useCallback, useEffect, useRef } from 'react'
import { EmployeeSettings } from '@/components/employee-settings/EmployeeSettings'
import type { EmployeeSettingsControl } from '@/components/employee-settings/use-employee-settings-screens'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { isSameBot } from '@/lib/bot-hosts'
import { useEmployeeDrawerDocked, useOnOrganizationPage } from './employee-drawer-dock'
import {
  closePelagoBotSettingsSheet,
  registerPelagoBotSettingsSheetGuard,
  registerPelagoBotSettingsSheetHost,
  requestPelagoBotSettingsSheetClose,
  usePelagoBotSettingsSheetRequest
} from './pelago-context-drawer-events'

/** Leaving the Organization page closes a drawer that stood beside it; unsaved changes are asked about there. */
function useCloseWhenChartLeaves(docked: boolean): void {
  const onOrganizationPage = useOnOrganizationPage()
  const wasDocked = useRef(docked)
  useEffect(() => {
    if (wasDocked.current && !docked && !onOrganizationPage) {
      void requestPelagoBotSettingsSheetClose()
    }
    wasDocked.current = docked
  }, [docked, onOrganizationPage])
}

export function PelagoBotSettingsSheetHost(): React.JSX.Element {
  const t = useTranslate()
  const request = usePelagoBotSettingsSheetRequest()
  const liveBots = useBots(request !== null)
  const docked = useEmployeeDrawerDocked()
  const controlRef = useRef<EmployeeSettingsControl | null>(null)
  const returnFocusTo = useRef<HTMLElement | null>(null)
  useCloseWhenChartLeaves(docked)

  useEffect(() => registerPelagoBotSettingsSheetHost(), [])
  useEffect(
    () =>
      registerPelagoBotSettingsSheetGuard(
        () => controlRef.current?.askLeave() ?? Promise.resolve(true)
      ),
    []
  )
  const opener = request?.opener ?? null
  useEffect(() => {
    // The request is gone by the time the closed drawer gives focus back.
    if (request) {
      returnFocusTo.current = opener
    }
  }, [opener, request])

  const liveBot = request
    ? (liveBots.find((entry) => isSameBot(entry, request.bot)) ?? null)
    : null
  const activeBot = liveBot ?? request?.bot ?? null
  const closeAfterDelete = useCallback((): void => {
    returnFocusTo.current = null
    closePelagoBotSettingsSheet()
  }, [])
  // Deleted elsewhere while shown: nothing is left to set.
  const wasListed = useRef(false)
  useEffect(() => {
    if (request && wasListed.current && !liveBot) {
      closeAfterDelete()
    }
    wasListed.current = request !== null && liveBot !== null
  }, [closeAfterDelete, liveBot, request])
  const requestClose = (): void => void requestPelagoBotSettingsSheetClose()

  return (
    <Sheet
      open={activeBot !== null}
      modal={!docked}
      onOpenChange={(open) => {
        if (!open) {
          requestClose()
        }
      }}
    >
      <SheetContent
        side="right"
        showCloseButton={false}
        data-employee-drawer={docked ? 'docked' : 'over'}
        className="w-[min(608px,calc(100vw-48px))] max-w-none sm:max-w-none"
        onOpenAutoFocus={(event) => {
          // Not the picture button, the first control, whose tooltip would open with the drawer.
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus()
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          const active = document.activeElement
          const wasHere =
            !active ||
            active === document.body ||
            (event.currentTarget instanceof HTMLElement && event.currentTarget.contains(active))
          const target = returnFocusTo.current
          returnFocusTo.current = null
          if (wasHere && target?.isConnected) {
            target.focus()
          }
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          if (controlRef.current) {
            void controlRef.current.handleEscape(event.target)
          } else {
            requestClose()
          }
        }}
        onPointerDownOutside={(event) => {
          event.preventDefault()
          if (!docked) {
            requestClose()
          }
        }}
        onFocusOutside={(event) => {
          // Beside the chart both can be worked in.
          if (docked) {
            event.preventDefault()
          }
        }}
      >
        <SheetTitle className="sr-only">
          {t('pelago.employeeSettings.drawerTitle', 'Settings of {{name}}', {
            name: activeBot?.name ?? ''
          })}
        </SheetTitle>
        <SheetDescription className="sr-only">
          {t(
            'pelago.employeeSettings.drawerDescription',
            'Profile, permissions, runtime, tools, memory and schedule of this employee'
          )}
        </SheetDescription>
        {activeBot ? (
          <EmployeeSettings
            key={`${activeBot.hostId}:${activeBot.id}`}
            bot={activeBot}
            host="sheet"
            controlRef={controlRef}
            onExit={closePelagoBotSettingsSheet}
            onDeleted={closeAfterDelete}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
