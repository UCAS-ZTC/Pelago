// "Add a tool" with everything it leads to: the box to paste into, the long form of a web service, the catalog of tool
// services with its sign-in, and the online services.
import { useState } from 'react'
import { AddCompanyToolDialog } from '@/components/settings/bots/ztc-shared/company-tool/AddCompanyToolDialog'
import type { AddToolChoice } from '@/components/settings/bots/ztc-shared/company-tool/AddCompanyToolForm'
import { PelagoCredentialVaultDialog } from '@/components/settings/bots/ztc-shared/PelagoCredentialVaultDialog'
import {
  McpServerSignInDialog,
  type McpSignInServer
} from '@/components/settings/mcp-servers/McpServerSignInDialog'
import { McpServersAddDialog } from '@/components/settings/mcp-servers/McpServersAddDialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import type { McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { OnlineService } from './online-service-rows'
import { OnlineServicesDialog } from './OnlineServicesDialog'
import { useToolsDepartments } from './use-tools-vault'

const NO_SERVICES: readonly OnlineService[] = []

export function AddToolDialog({
  open,
  isOwn,
  target,
  hostName,
  servers,
  online = NO_SERVICES,
  initialText = '',
  onClose,
  onSaved,
  onOpenServer,
  onCheckOnline
}: {
  open: boolean
  /** This computer's own window; elsewhere there is no vault a pasted key could go to. */
  isOwn: boolean
  target: RuntimeClientTarget
  hostName: string
  servers: readonly McpServerView[]
  /** The online services in the list, so that nobody adds one a second time without knowing. */
  online?: readonly OnlineService[]
  /** What was searched for and not found, if it is an address. */
  initialText?: string
  onClose: () => void
  onSaved: () => Promise<void>
  onOpenServer: (serverId: string) => void
  onCheckOnline: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [choice, setChoice] = useState<AddToolChoice | null>(null)
  const [signingIn, setSigningIn] = useState<McpSignInServer | null>(null)
  const isLongForm = choice?.kind === 'web_service'
  const departments = useToolsDepartments(target, isLongForm)
  const bots = useBots(isLongForm).filter((bot) => bot.hostId === ownBotHost().hostId)
  const choose = (next: AddToolChoice): void => {
    onClose()
    setChoice(next)
  }
  const done = (): void => setChoice(null)
  return (
    <>
      <AddCompanyToolDialog
        open={open && isOwn}
        online={online}
        initialText={/^(?:https?|ssh):\/\//i.test(initialText.trim()) ? initialText : ''}
        onClose={onClose}
        onSaved={onSaved}
        onChoose={choose}
      />
      <Dialog open={open && !isOwn} onOpenChange={(next) => !next && onClose()}>
        <DialogContent showCloseButton aria-describedby={undefined} className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('pelago.companyTool.add', 'Add a tool')}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2.5">
            <Button type="button" variant="outline" onClick={() => choose({ kind: 'tool_server' })}>
              {t('pelago.companyTool.kind.toolServer', 'Tool server')}
            </Button>
            <Button type="button" variant="outline" onClick={() => choose({ kind: 'online' })}>
              {t('pelago.tools.kind.online', 'Online service')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <PelagoCredentialVaultDialog
        open={isLongForm}
        editing={null}
        departments={departments ?? []}
        bots={bots}
        onClose={done}
        onSaved={onSaved}
      />
      <McpServersAddDialog
        target={target}
        servers={servers}
        open={choice?.kind === 'tool_server'}
        onOpenChange={(next) => !next && done()}
        onSignIn={setSigningIn}
        onManage={(server) => onOpenServer(server.id)}
        onAdded={(server) => void onSaved().then(() => onOpenServer(server.id))}
      />
      {choice?.kind === 'online' ? (
        <OnlineServicesDialog choice={choice} onClose={done} onChecked={onCheckOnline} />
      ) : null}
      <McpServerSignInDialog
        target={target}
        hostName={hostName}
        server={signingIn}
        onClose={() => {
          setSigningIn(null)
          void onSaved()
        }}
      />
    </>
  )
}
