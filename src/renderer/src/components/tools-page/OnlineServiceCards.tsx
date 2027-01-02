// The cards of all online services, where one is connected or looked after.
import {
  AzureDevOpsIntegrationCard,
  GiteaIntegrationCard
} from '../integrations/source-control/token-source-control-integration-cards'
import { BitbucketIntegrationCard } from '../integrations/source-control/bitbucket-integration-card'
import {
  GitHubIntegrationCard,
  GitLabIntegrationCard
} from '../integrations/source-control/cli-source-control-integration-cards'
import { JiraIntegrationCard } from '../integrations/task-trackers/jira-integration-card'
import { LinearIntegrationCard } from '../integrations/task-trackers/linear-integration-card'
import { IntegrationCardPresentationProvider } from '../integrations/presentation/integration-card-presentation'
import { useIntegrationProviderStatusRefresh } from '@/runtime/hosts/observations/use-integration-provider-status-refresh'
import { SettingsGroup } from '@/components/settings/section-layout/SettingsGroup'
import { ONLINE_SERVICE_ANCHORS } from './online-services-search'
import { useTranslate } from '@/i18n/use-translate'

// Flat presentation turns each provider into one row: -mx-4 cancels its inset, and inner rules are dropped so only rows divide.
function ProviderRow({
  id,
  children
}: {
  /** Search anchor; task-provider cards carry their own. */
  id?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div id={id} data-settings-row="" className="scroll-mt-6 [&_.border-t]:border-t-0 [&>*]:-mx-4">
      {children}
    </div>
  )
}

export function OnlineServiceCards(): React.JSX.Element {
  const t = useTranslate()
  useIntegrationProviderStatusRefresh()

  return (
    <IntegrationCardPresentationProvider value="setup-guide">
      <div className="space-y-8">
        <SettingsGroup
          title={t('auto.components.settings.IntegrationsPane.298c65ecac', 'Code & Review Services')}
          description={t(
            'auto.components.settings.IntegrationsPane.1683acbac4',
            'Connect code hosting services (like GitHub or GitLab) so employees can read pull requests, checks, and review status.'
          )}
        >
          <ProviderRow id={ONLINE_SERVICE_ANCHORS.github}>
            <GitHubIntegrationCard />
          </ProviderRow>
          <ProviderRow id={ONLINE_SERVICE_ANCHORS.gitlab}>
            <GitLabIntegrationCard />
          </ProviderRow>
          <ProviderRow id={ONLINE_SERVICE_ANCHORS.bitbucket}>
            <BitbucketIntegrationCard />
          </ProviderRow>
          <ProviderRow id={ONLINE_SERVICE_ANCHORS.azureDevOps}>
            <AzureDevOpsIntegrationCard />
          </ProviderRow>
          <ProviderRow id={ONLINE_SERVICE_ANCHORS.gitea}>
            <GiteaIntegrationCard />
          </ProviderRow>
        </SettingsGroup>

        <SettingsGroup
          title={t('auto.components.settings.IntegrationsPane.70e885705b', 'Task & Issue Services')}
          description={t(
            'auto.components.settings.IntegrationsPane.3ba07f933b',
            'Connect task tools (like Linear or Jira) so employees can browse tasks and start work with context.'
          )}
        >
          <ProviderRow>
            <LinearIntegrationCard />
          </ProviderRow>
          <ProviderRow>
            <JiraIntegrationCard />
          </ProviderRow>
        </SettingsGroup>
      </div>
    </IntegrationCardPresentationProvider>
  )
}
