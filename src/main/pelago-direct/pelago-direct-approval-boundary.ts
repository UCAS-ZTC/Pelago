// Host-only classifier deriving approval boundary, plain-language action detail, matter scope, and owner-said-so request.
import type {
  PelagoApprovalBoundary,
  PelagoApprovalBoundaryDetail,
  PelagoBoundaryActionKind
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type {
  PelagoExecutionGovernanceAction,
  PelagoExternalReadGrant,
  PelagoExternalWriteGrant
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { OwnerSaidSoActionRequest } from '../bots/pelago-org/pelago-owner-said-so-rules'
import { isPathInsideWorkspace, normalizeBoundaryPathKey } from './pelago-direct-boundary-git-delete'
import { classifyBrowserActionApprovalBoundary } from './pelago-direct-browser-boundary'
import type { GitPushRepoContext } from './pelago-direct-git-push-context'
import { classifyMcpApprovalBoundary } from './pelago-direct-mcp-boundary'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import type { MatterScope } from './pelago-direct-matter-scope'
import { isPlainOwnHomeFile } from './pelago-direct-own-delete-parse'
import { type DirectReadScope, isEmployeeHome, isProtectedPlace } from './pelago-direct-plain-read'
import type { InspectCommandScriptsFn, InspectedCommandScript } from './pelago-direct-shell-boundary'
import { classifyShellMatter } from './pelago-direct-unclear-command'

export type { InspectCommandScriptsFn, InspectedCommandScript }

const EMPLOYEE_IDENTITY_FILE_RE = /(?:^|[\\/])(?:bot\.json|(?:soul|agents|claude|memory|user)\.md)$/i

export type ClassifiedApprovalBoundary = {
  /** Null only for ordinary workspace work (e.g. strict-mode checks that cross no boundary). */
  boundary: PelagoApprovalBoundary | null
  boundaryTarget?: string
  boundaryDetail: PelagoApprovalBoundaryDetail
  matterScope: MatterScope | null
  ownerSaidSoRequest: OwnerSaidSoActionRequest | null
}

/** During a pre-launch trial, outward publishing, spending money, and irreversible deletes ALWAYS ask. */
export function isTrialAlwaysAskBoundary(classified: {
  boundary: PelagoApprovalBoundary | null
  boundaryDetail?: { actionKind?: PelagoBoundaryActionKind } | null
}): boolean {
  return (
    classified.boundary === 'outward' ||
    classified.boundary === 'lasting_delete' ||
    classified.boundaryDetail?.actionKind === 'pay'
  )
}

/** Classifies any execution approval request into boundary, plain-language detail, matterScope, and owner-said-so spec. */
export function classifyApprovalBoundary(input: {
  toolName: string
  action: PelagoExecutionGovernanceAction
  args?: Record<string, unknown>
  command?: string
  cwd?: string
  domain?: string
  url?: string
  browserElementLabel?: string
  browserElementRole?: string
  isMoneyPlace?: boolean
  channel?: string
  peerId?: string
  peerName?: string
  vaultEntryLabel?: string
  mcpMeta?: PelagoDirectMcpToolMeta
  vaultMatterKey?: string
  serverMatterKey?: string
  serverLabel?: string
  /** The file that is sent, and where to. */
  serverDetail?: string
  serverOwnerRequest?: OwnerSaidSoActionRequest | null
  filePath: string | null
  displayPath?: string
  fileIrreversible: boolean
  externalReadGrant?: PelagoExternalReadGrant | null
  externalWriteGrant?: PelagoExternalWriteGrant | null
  isAskAsIs?: boolean
  governancePolicy: PelagoGovernancePolicy
  scope: DirectReadScope
  gitContext?: GitPushRepoContext | null
  inspectCommandScripts?: InspectCommandScriptsFn
}): ClassifiedApprovalBoundary {
  const { scope, governancePolicy } = input
  const balanced = governancePolicy === 'balanced' && scope.actsForOwner === true
  if (input.externalReadGrant) {
    return {
      boundary: 'outside_folder',
      boundaryTarget: input.externalReadGrant.path,
      boundaryDetail: { actionKind: 'outside_folder_read', target: input.externalReadGrant.path },
      matterScope: null,
      ownerSaidSoRequest: null
    }
  }
  if (input.externalWriteGrant) {
    return {
      boundary: 'outside_folder',
      boundaryTarget: input.externalWriteGrant.path,
      boundaryDetail: { actionKind: 'outside_folder_write', target: input.externalWriteGrant.path },
      matterScope: null,
      ownerSaidSoRequest: null
    }
  }
  if (input.isAskAsIs) {
    return {
      boundary: 'unclear',
      boundaryDetail: { actionKind: 'unclear' },
      matterScope: null,
      ownerSaidSoRequest: null
    }
  }
  if (input.action === 'exec.vault_proxy' && (input.toolName === 'read_file' || input.toolName === 'extract_grounded')) {
    return {
      boundary: 'secret',
      ...(input.displayPath ? { boundaryTarget: input.displayPath } : {}),
      boundaryDetail: { actionKind: 'secret_read', ...(input.displayPath ? { target: input.displayPath } : {}) },
      matterScope: null,
      ownerSaidSoRequest: null
    }
  }
  if (input.action === 'exec.mcp_tool' && input.toolName === 'im_send_file') {
    const ch = input.channel?.trim().toLowerCase() || 'auto'
    const label = ch === 'feishu' ? 'Feishu' : ch === 'telegram' ? 'Telegram' : input.displayPath || ch
    return {
      boundary: 'outward',
      boundaryTarget: label,
      boundaryDetail: { actionKind: 'send_im', target: label },
      matterScope: balanced ? { kind: 'outward', key: `outward:im:${ch}` } : null,
      ownerSaidSoRequest: balanced && ch !== 'auto'
        ? {
            boundary: 'outward',
            actionKind: 'send_im',
            destination: ch,
            destinationAliases:
              ch === 'feishu'
                ? ['feishu', '\u98de\u4e66', '\u98db\u66f8']
                : ch === 'telegram'
                  ? ['telegram', '\u7535\u62a5', '\u96fb\u5831']
                  : [],
            isSingleDefaultDestination: false
          }
        : null
    }
  }
  if (input.mcpMeta) {
    return classifyMcpApprovalBoundary({
      mcpMeta: input.mcpMeta,
      args: input.args,
      actsForOwner: scope.actsForOwner === true,
      balanced
    })
  }
  if (input.action === 'exec.shell' || input.action === 'exec.git_commit') {
    if (input.toolName === 'code_task_start') {
      return {
        boundary: null,
        boundaryDetail: { actionKind: 'workspace_work', target: 'code_task_start' },
        matterScope: scope.actsForOwner === true ? { kind: 'work', key: 'work' } : null,
        ownerSaidSoRequest: null
      }
    }
    if (input.toolName !== 'run_shell') {
      return { boundary: 'unclear', boundaryDetail: { actionKind: 'unclear' }, matterScope: null, ownerSaidSoRequest: null }
    }
    return classifyShellMatter({
      command: input.command ?? '',
      cwd: input.cwd,
      scope,
      governancePolicy,
      gitContext: input.gitContext,
      inspectCommandScripts: input.inspectCommandScripts
    })
  }
  if (input.action === 'exec.file_delete' || input.action === 'exec.file_write') {
    const target = input.displayPath ?? input.filePath ?? undefined
    const isProtected = input.filePath !== null && isProtectedPlace(input.filePath, scope)
    const isIdentity = input.filePath !== null && EMPLOYEE_IDENTITY_FILE_RE.test(input.filePath)
    if (isProtected) {
      return {
        boundary: 'secret',
        ...(target ? { boundaryTarget: target } : {}),
        boundaryDetail: { actionKind: 'secret_read', ...(target ? { target } : {}) },
        matterScope: null,
        ownerSaidSoRequest: null
      }
    }
    const isSharedOrOutsideDelete =
      input.action === 'exec.file_delete' &&
      isEmployeeHome(scope.launchDirectory) &&
      input.filePath !== null &&
      !isPlainOwnHomeFile(input.filePath, scope)
    if (input.action === 'exec.file_delete' && (input.fileIrreversible || isIdentity || isSharedOrOutsideDelete)) {
      const normPath = input.filePath ? normalizeBoundaryPathKey(input.filePath, scope.launchDirectory) : null
      const insideWorkspace = normPath ? isPathInsideWorkspace(normPath, scope.launchDirectory) : false
      const parts = normPath ? normPath.split('/') : []
      return {
        boundary: 'lasting_delete',
        ...(target ? { boundaryTarget: target } : {}),
        boundaryDetail: { actionKind: 'lasting_delete', ...(target ? { target } : {}) },
        matterScope:
          balanced && normPath && !isIdentity ? { kind: 'lasting_delete', key: `lasting_delete:path:${normPath}` } : null,
        ownerSaidSoRequest:
          balanced && target && normPath && !isIdentity
            ? {
                boundary: 'lasting_delete',
                actionKind: 'lasting_delete',
                destination: target,
                destinationAliases: insideWorkspace ? [target, parts.at(-1) ?? ''].filter(Boolean) : [target, normPath],
                requiredDestinations: [
                  {
                    primary: normPath,
                    aliases: [target],
                    insideWorkspace,
                    fileName: parts.at(-1),
                    parentDirName: parts.length >= 2 ? parts.at(-2) : undefined
                  }
                ],
                isLastingDelete: true
              }
            : null
      }
    }
    return {
      boundary: null,
      ...(target ? { boundaryTarget: target } : {}),
      boundaryDetail: { actionKind: 'workspace_work', ...(target ? { target } : {}) },
      matterScope:
        scope.actsForOwner === true && input.filePath !== null && !input.fileIrreversible && !isIdentity
          ? { kind: 'work', key: 'work' }
          : null,
      ownerSaidSoRequest: null
    }
  }
  if (input.action === 'exec.web_access') {
    const domain = input.domain?.trim().toLowerCase()
    return {
      boundary: 'outward',
      ...(domain ? { boundaryTarget: domain } : {}),
      boundaryDetail: { actionKind: 'web_send', ...(domain ? { target: domain } : {}) },
      matterScope:
        scope.actsForOwner !== true
          ? null
          : input.toolName === 'web_search'
            ? { kind: 'search', key: 'search' }
            : domain
              ? { kind: 'site', key: `site:${domain}` }
              : null,
      ownerSaidSoRequest: null
    }
  }
  if (input.action === 'exec.vault_proxy') {
    const label = [input.vaultEntryLabel, input.domain].filter(Boolean).join(' · ') || undefined
    return {
      boundary: 'outward',
      ...(label ? { boundaryTarget: label } : {}),
      boundaryDetail: { actionKind: 'service_call', ...(label ? { target: label } : {}) },
      matterScope: scope.actsForOwner === true && input.vaultMatterKey ? { kind: 'service', key: input.vaultMatterKey } : null,
      ownerSaidSoRequest: null
    }
  }
  if (input.action === 'exec.server') {
    const label = input.serverLabel || input.domain || undefined
    return {
      boundary: null,
      ...(label ? { boundaryTarget: label } : {}),
      boundaryDetail: { actionKind: 'server_change', ...(label ? { target: label } : {}), ...(input.serverDetail ? { detail: input.serverDetail } : {}) },
      matterScope: scope.actsForOwner === true && input.serverMatterKey ? { kind: 'server', key: input.serverMatterKey } : null,
      ownerSaidSoRequest: balanced ? (input.serverOwnerRequest ?? null) : null
    }
  }
  if (input.action === 'exec.browser_action') {
    return classifyBrowserActionApprovalBoundary({
      toolName: input.toolName,
      args: input.args,
      domain: input.domain,
      url: input.url,
      elementLabel: input.browserElementLabel,
      elementRole: input.browserElementRole,
      isMoneyPlace: input.isMoneyPlace,
      balanced
    })
  }
  if (input.action === 'exec.a2a_invoke') {
    const peer = input.peerName?.trim() || input.peerId?.trim()
    return {
      boundary: 'outward',
      ...(peer ? { boundaryTarget: peer } : {}),
      boundaryDetail: { actionKind: 'a2a_send', ...(peer ? { target: peer } : {}) },
      matterScope: balanced && input.peerId?.trim() ? { kind: 'outward', key: `outward:a2a:${input.peerId.trim()}` } : null,
      ownerSaidSoRequest:
        balanced && peer
          ? { boundary: 'outward', actionKind: 'a2a_send', destination: peer, destinationAliases: [peer, ...(input.peerId ? [input.peerId] : [])] }
          : null
    }
  }
  return { boundary: 'unclear', boundaryDetail: { actionKind: 'unclear' }, matterScope: null, ownerSaidSoRequest: null }
}
