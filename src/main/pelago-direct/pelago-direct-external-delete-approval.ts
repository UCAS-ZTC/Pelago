// Shared balanced-mode matter-grant & owner-said-so resolver for external permanent deletes (Direct, AGY, Codex).
import type {
  PelagoExternalReadGrant,
  PelagoExternalWriteGrant
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { isActiveAutomationTrialSession } from '../automations/run-history/automation-run-result-registry'
import { normalizeComparablePath } from '../bots/owner-named-places/owner-named-write-policy'
import type { OwnerSaidSoApproval } from '../bots/pelago-org/pelago-owner-said-so'
import type { PelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance-helpers'
import type { MatterScope } from './pelago-direct-matter-scope'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'

export async function resolveExternalDeletePreApproval(input: {
  isDelete: boolean
  canonicalPath: string
  displayPath: string
  ctx: DirectToolDispatchContext
  bridge: PelagoDirectExecutionGovernanceBridge
  governancePolicy: PelagoGovernancePolicy
}): Promise<{
  deleteMatter: MatterScope | null
  priorProposalId: string | null
  ownerSaidSo: OwnerSaidSoApproval | null
}> {
  if (
    !input.isDelete ||
    input.governancePolicy !== 'balanced' ||
    input.ctx.actsForOwner !== true ||
    isActiveAutomationTrialSession(input.ctx.sessionId)
  ) {
    return { deleteMatter: null, priorProposalId: null, ownerSaidSo: null }
  }
  const deleteMatter: MatterScope = {
    kind: 'lasting_delete',
    key: `lasting_delete:path:${normalizeComparablePath(input.canonicalPath)}`
  }
  const priorProposalId =
    (await input.bridge
      .approvedMatterProposalId?.({
        sessionId: input.ctx.sessionId,
        matterScope: deleteMatter,
        governancePolicy: input.governancePolicy
      })
      .catch(() => null)) ?? null
  if (priorProposalId) {
    return { deleteMatter, priorProposalId, ownerSaidSo: null }
  }
  const parts = input.displayPath.replaceAll('\\', '/').split('/').filter(Boolean)
  const base = parts.at(-1) ?? ''
  const parentDirName = parts.length >= 2 ? parts.at(-2) : undefined
  const ownerSaidSo =
    (await input.bridge
      .ownerSaidSoOf?.({
        sessionId: input.ctx.sessionId,
        turnId: input.ctx.turnId,
        governancePolicy: input.governancePolicy,
        actsForOwner: true,
        readOnlyMode: input.ctx.readOnlyMode,
        request: {
          boundary: 'lasting_delete',
          actionKind: 'lasting_delete',
          destination: input.displayPath,
          destinationAliases: [input.displayPath, input.canonicalPath].filter(Boolean),
          requiredDestinations: [
            {
              primary: input.canonicalPath,
              aliases: [input.displayPath],
              insideWorkspace: false,
              fileName: base,
              parentDirName
            }
          ],
          isLastingDelete: true
        }
      })
      .catch(() => null)) ?? null
  return { deleteMatter, priorProposalId: null, ownerSaidSo }
}

/** Formats summary & impact copy for chat-scoped `externalReadGrant` / `externalWriteGrant` proposals. */
export function formatExternalGrantProposalCopy(
  extRead?: PelagoExternalReadGrant | null,
  extWrite?: PelagoExternalWriteGrant | null
): {
  extGrant: PelagoExternalReadGrant | undefined
  extWriteGrant: PelagoExternalWriteGrant | undefined
  hasExtGrant: boolean
  summary: string | null
  impact: string | null
} {
  const extGrant = extRead ?? undefined
  const extWriteGrant = !extGrant ? (extWrite ?? undefined) : undefined
  const summary = extGrant
    ? extGrant.kind === 'file'
      ? `View file ${extGrant.path} (read-only)`
      : `View folder ${extGrant.path} (read-only)`
    : extWriteGrant
      ? extWriteGrant.kind === 'file'
        ? `Edit file ${extWriteGrant.path}`
        : `Edit files in ${extWriteGrant.path}`
      : null
  const impact = extGrant
    ? extGrant.kind === 'file'
      ? `View file ${extGrant.path} (read-only), and won't ask again in this chat.`
      : `View contents of ${extGrant.path} (read-only), and won't ask again in this chat.`
    : extWriteGrant
      ? extWriteGrant.kind === 'file'
        ? `Edit file ${extWriteGrant.path}. Every change can be undone, and won't ask again in this chat.`
        : `Edit files in ${extWriteGrant.path}. Every change can be undone, and won't ask again in this chat.`
      : null
  return { extGrant, extWriteGrant, hasExtGrant: Boolean(extGrant || extWriteGrant), summary, impact }
}
