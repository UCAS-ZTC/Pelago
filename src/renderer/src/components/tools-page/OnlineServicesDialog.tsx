// Connects an online service: the cards of all of them, or at once the one whose address was pasted.
import { LinearApiKeyDialog } from '@/components/integrations/task-trackers/linear-api-key-dialog'
import { JiraConnectDialog } from '@/components/integrations/task-trackers/jira-connect-dialog'
import { GiteaServerUrlForm } from '@/components/integrations/source-control/GiteaServerUrlForm'
import { GiteaCredentialForm } from '@/components/integrations/source-control/TokenForgeCredentialForm'
import type { AddToolChoice } from '@/components/settings/bots/ztc-shared/company-tool/AddCompanyToolForm'
import { IntegrationsPane } from '@/components/settings/integrations/IntegrationsPane'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'

export function OnlineServicesDialog({
  choice,
  onClose,
  onChecked
}: {
  choice: Extract<AddToolChoice, { kind: 'online' }>
  onClose: () => void
  /** Something was saved: the code services are asked again. */
  onChecked: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { service, address } = choice
  const close = (open: boolean): void => {
    if (!open) {
      onClose()
    }
  }
  if (service === 'jira') {
    return <JiraConnectDialog open initialSiteUrl={address} onOpenChange={close} />
  }
  if (service === 'linear') {
    return <LinearApiKeyDialog open onOpenChange={close} />
  }
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent
        surface="panel"
        showCloseButton
        aria-describedby={undefined}
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden sm:max-w-2xl"
      >
        <div className="px-7.5 pt-6.5 pb-4">
          <DialogHeader>
            <DialogTitle>
              {service === 'gitea' ? 'Gitea' : t('pelago.tools.kind.online', 'Online service')}
            </DialogTitle>
          </DialogHeader>
        </div>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto px-7.5 pb-7">
          {service === 'gitea' ? (
            <div className="flex flex-col gap-4">
              <GiteaServerUrlForm initialUrl={address ?? null} onSaved={onChecked} />
              <GiteaCredentialForm onSaved={onChecked} />
            </div>
          ) : (
            <IntegrationsPane />
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
