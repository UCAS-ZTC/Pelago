// The online services as rows: one for each account that is connected or was and broke. The others are offered in the
// window for adding a tool, so a new owner does not start with seven rows that ask for something.
import type { PreflightIntegrationStatuses } from '@/components/integrations/source-control/integrations-pane-status'
import type { JiraConnectionStatus } from '../../../../shared/jira/jira-types'
import type { LinearConnectionStatus } from '../../../../shared/linear/workspace-types'

export const ONLINE_PROVIDERS = [
  'github',
  'gitlab',
  'bitbucket',
  'azureDevOps',
  'gitea',
  'linear',
  'jira'
] as const
export type OnlineProvider = (typeof ONLINE_PROVIDERS)[number]

export const ONLINE_PROVIDER_NAMES: Record<OnlineProvider, string> = {
  github: 'GitHub',
  gitlab: 'GitLab',
  bitbucket: 'Bitbucket',
  azureDevOps: 'Azure DevOps',
  gitea: 'Gitea',
  linear: 'Linear',
  jira: 'Jira'
}

export type OnlineService = {
  provider: OnlineProvider
  /** Of a Jira site or a Linear workspace; the others have one account each. */
  accountId: string | null
  name: string
  /** Null where the service does not say it. */
  address: string | null
  account: string | null
  /** `configured`: a key is stored, and nobody knows whether it works. */
  state: 'connected' | 'configured' | 'fails'
  detail: string | null
}

const hostOf = (address: string | null): string | null => {
  try {
    return address ? new URL(address).host : null
  } catch {
    return address
  }
}

/** Null: not asked yet on this computer. */
export function onlineServices(read: {
  preflight: PreflightIntegrationStatuses | null
  linear: LinearConnectionStatus | null
  jira: JiraConnectionStatus | null
}): OnlineService[] {
  const { preflight, linear, jira } = read
  const services: OnlineService[] = []
  const add = (
    provider: OnlineProvider,
    state: OnlineService['state'] | null,
    more: Partial<Omit<OnlineService, 'provider' | 'name' | 'state'>> = {}
  ): void => {
    if (state) {
      const name = ONLINE_PROVIDER_NAMES[provider]
      services.push({ provider, name, state, accountId: null, address: null, account: null, detail: null, ...more })
    }
  }
  if (preflight) {
    add('github', preflight.ghStatus === 'connected' ? 'connected' : null)
    add('gitlab', preflight.glabStatus === 'connected' ? 'connected' : null)
    // "Not signed in" stands for a stored key that was refused; without a key it is "not configured".
    const stored = (status: string, account: string | null): OnlineService['state'] | null =>
      status === 'not-authenticated'
        ? 'fails'
        : status === 'connected' || (status === 'configured' && account)
          ? 'connected'
          : status === 'configured'
            ? 'configured'
            : null
    const { bitbucketAccount, azureDevOpsAccount, azureDevOpsBaseUrl, giteaAccount, giteaBaseUrl } = preflight
    add('bitbucket', stored(preflight.bitbucketStatus, bitbucketAccount), { account: bitbucketAccount })
    add('azureDevOps', stored(preflight.azureDevOpsStatus, azureDevOpsAccount), {
      account: azureDevOpsAccount,
      address: hostOf(azureDevOpsBaseUrl)
    })
    add('gitea', stored(preflight.giteaStatus, giteaAccount), {
      account: giteaAccount,
      address: hostOf(giteaBaseUrl)
    })
  }
  for (const workspace of (linear?.connected && linear.workspaces) || []) {
    add('linear', linear?.credentialError ? 'fails' : 'configured', {
      accountId: workspace.id,
      address: 'linear.app',
      account: workspace.organizationName,
      detail: linear?.credentialError ?? null
    })
  }
  for (const site of (jira?.connected && jira.sites) || []) {
    add('jira', jira?.credentialError ? 'fails' : 'configured', {
      accountId: site.id,
      address: hostOf(site.siteUrl),
      account: site.email || site.displayName,
      detail: jira?.credentialError ?? null
    })
  }
  return services
}
