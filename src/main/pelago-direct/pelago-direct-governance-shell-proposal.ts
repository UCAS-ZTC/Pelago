// Shell governance proposal builder shared by Pelago Direct and non-Direct engine desks.
import type { PelagoExecutionGovernanceAction } from '../../shared/ztc-bots/pelago-governance-contract'
import { ownFileDeleteRedirect } from './pelago-direct-file-delete-command'
import { plainLookRedirectReason, type PlainLookScope } from './pelago-direct-file-read-command'
import { isEmployeeHome, readableFolders } from './pelago-direct-plain-read'
import { publicWebScriptWebFetchHint } from './pelago-direct-public-web-shell'

export type ExecutionGovernanceDecision =
  | { mode: 'pass' }
  | { mode: 'deny'; reason: string }
  | {
      mode: 'governance_proposal'
      action: PelagoExecutionGovernanceAction
      targetId: string
      summary: string
      irreversible: boolean
      impactSummary: string
      preview: string
    }

/** Plain-read or own-file-delete redirect hint for Pelago Direct; null when not redirectable. */
export function shellDirectToolRedirectReason(
  rawCmd: string,
  scope: Omit<PlainLookScope, 'folders'> & {
    onOtherEngine?: boolean
    vaultSecrets?: readonly string[]
  },
  cwd?: string
): string | null {
  if (scope.onOtherEngine) {
    return null
  }
  const redirect = plainLookRedirectReason(rawCmd, {
    ...scope,
    folders: readableFolders(scope),
    secrets: scope.vaultSecrets
  })
  if (redirect) {
    return redirect
  }
  return isEmployeeHome(scope.launchDirectory) ? ownFileDeleteRedirect(rawCmd, cwd, scope) : null
}

export function buildShellGovernanceProposal(
  rawCmd: string,
  isIsolatedCommit: boolean,
  scope: Omit<PlainLookScope, 'folders'> & {
    onOtherEngine?: boolean
    vaultSecrets?: readonly string[]
  },
  cwd?: string
): ExecutionGovernanceDecision {
  const redirect = shellDirectToolRedirectReason(rawCmd, scope, cwd)
  if (redirect) {
    return { mode: 'deny', reason: redirect }
  }
  if (isIsolatedCommit) {
    return {
      mode: 'governance_proposal',
      action: 'exec.git_commit',
      targetId: rawCmd.slice(0, 120),
      summary: 'Commit code changes in isolated branch',
      irreversible: false,
      impactSummary:
        'Creates a local commit on the isolated branch (can be safely reverted via Audit Rollback; never pushes to main).',
      preview: rawCmd
    }
  }
  const webFetchHint = publicWebScriptWebFetchHint(rawCmd, {
    actsForOwner: scope.actsForOwner,
    readOnlyMode: scope.readOnlyMode,
    webAccessPolicy: scope.webAccessPolicy,
    secrets: scope.vaultSecrets
  })
  return shellSheet(rawCmd, webFetchHint)
}

export function shellSheet(rawCmd: string, webFetchHint?: string | null): ExecutionGovernanceDecision {
  return {
    mode: 'governance_proposal',
    action: 'exec.shell',
    targetId: rawCmd.slice(0, 120),
    summary: `Run terminal command: ${rawCmd.slice(0, 96)}`,
    irreversible: true,
    impactSummary: webFetchHint
      ? `Terminal commands may have arbitrary side effects and cannot be automatically rolled back. ${webFetchHint}`
      : 'Terminal commands may have arbitrary side effects and cannot be automatically rolled back.',
    preview: rawCmd
  }
}
