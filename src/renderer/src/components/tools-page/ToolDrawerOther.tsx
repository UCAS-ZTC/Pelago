// The drawers of what is no tool of the company's own: an online service with its card, and a login that is only stored.
import { AzureDevOpsIntegrationCard, GiteaIntegrationCard } from '@/components/integrations/source-control/token-source-control-integration-cards'
import { BitbucketIntegrationCard } from '@/components/integrations/source-control/bitbucket-integration-card'
import { GitHubIntegrationCard, GitLabIntegrationCard } from '@/components/integrations/source-control/cli-source-control-integration-cards'
import { IntegrationCardPresentationProvider } from '@/components/integrations/presentation/integration-card-presentation'
import { JiraIntegrationCard } from '@/components/integrations/task-trackers/jira-integration-card'
import { LinearIntegrationCard } from '@/components/integrations/task-trackers/linear-integration-card'
import { PelagoCredentialVaultEntryCard } from '@/components/settings/bots/ztc-shared/PelagoCredentialVaultEntryCard'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { OnlineProvider } from './online-service-rows'
import type { LoginToolsRow, OnlineToolsRow } from './tools-list-rows'
import { ToolDrawerFrame } from './ToolDrawerFrame'
import { FactLine } from './ToolDrawerParts'
import { useToolsRowState } from './ToolSign'

const CARDS: Record<OnlineProvider, React.ComponentType> = {
  github: GitHubIntegrationCard,
  gitlab: GitLabIntegrationCard,
  bitbucket: BitbucketIntegrationCard,
  azureDevOps: AzureDevOpsIntegrationCard,
  gitea: GiteaIntegrationCard,
  linear: LinearIntegrationCard,
  jira: JiraIntegrationCard
}

function openSettings(pane: 'tasks' | 'linear'): void {
  const store = useAppStore.getState()
  store.openSettingsTarget({ pane, repoId: null })
  store.openSettingsPage()
}

export function ToolDrawerOnline({
  row,
  work,
  isBeside,
  onClose
}: {
  row: OnlineToolsRow
  work: string | null
  isBeside: boolean
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { service } = row
  const state = useToolsRowState(row, work, false)
  const Card = CARDS[service.provider]
  const hasTasks = service.provider === 'linear' || service.provider === 'jira'
  return (
    <ToolDrawerFrame row={row} state={state} isBeside={isBeside} onClose={onClose}>
      {service.detail ? (
        <p role="alert" className="border-l-2 border-destructive pl-4 text-sm">
          {service.detail}
        </p>
      ) : null}
      <dl className="flex flex-col">
        {service.account ? (
          <FactLine label={t('pelago.companyTool.fact.account', 'Account')}>{service.account}</FactLine>
        ) : null}
        <FactLine label={t('pelago.tools.column.approval', 'Approval')}>
          {t('pelago.tools.approval.byRules', 'By approval rules')}
        </FactLine>
      </dl>
      <div className="border-t border-border/70 pt-2 [&>*]:-mx-4">
        <IntegrationCardPresentationProvider value="setup-guide">
          <Card />
        </IntegrationCardPresentationProvider>
      </div>
      {hasTasks ? (
        <div className="flex gap-5 border-t border-border/70 pt-4">
          <Button type="button" variant="link" size="inline" onClick={() => openSettings('tasks')}>
            {t('ztc.hub.integrations.taskSourcesBtn', 'Task filters')}
          </Button>
          {service.provider === 'linear' ? (
            <Button type="button" variant="link" size="inline" onClick={() => openSettings('linear')}>
              {t('ztc.hub.integrations.linearSkillBtn', 'Linear skill')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </ToolDrawerFrame>
  )
}

export function ToolDrawerLogin({
  row,
  work,
  isBeside,
  bots,
  departments,
  onEdit,
  onRemove,
  onClose
}: {
  row: LoginToolsRow
  work: string | null
  isBeside: boolean
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[] | null
  onEdit: () => void
  onRemove: () => Promise<unknown>
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const state = useToolsRowState(row, work, false)
  return (
    <ToolDrawerFrame row={row} state={state} isBeside={isBeside} onClose={onClose}>
      <p className="text-[13px] text-muted-foreground">
        {t('pelago.companyTool.logins.desc', 'Employees cannot use these for anything; they are kept for you.')}
      </p>
      <div className="[&>*]:border-0 [&>*]:bg-transparent [&>*]:p-0 [&>*]:shadow-none">
        <PelagoCredentialVaultEntryCard
          entry={row.entry}
          deptNameById={new Map((departments ?? []).map(({ deptId, name }) => [deptId, name]))}
          botNameById={new Map(bots.map(({ id, name }) => [id, name]))}
          onEdit={onEdit}
          onDelete={async () => void (await onRemove())}
        />
      </div>
    </ToolDrawerFrame>
  )
}
