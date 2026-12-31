// The one rule of the everyday mode, for every engine: only five kinds of matter are the owner's to decide. They
// are to publish or send to people outside, to spend money, to delete or change what belongs to others or cannot be
// brought back, to change a server or this computer, and to use a tool, folder or right that was not given.
// Nothing else raises a sheet: it runs, or it is handed back with how to write it plainly.
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { isPathWithinFolderCaseAware } from '../bots/pelago-registered-project-filter'
import type { ExecutionApprovalRequestInput } from './pelago-direct-exec-approval-request'
import {
  handBackWords,
  othersFilesWords,
  outsidePlaceWords,
  UNSEEN_AFTER_READING_OUTSIDE
} from './pelago-direct-hand-back-words'
import { assessOrdinaryWorkShellCommand } from './pelago-direct-ordinary-work'
import type { DirectReadScope } from './pelago-direct-plain-read'
import { namesServerSecret, serverWorkKind } from './pelago-direct-server-looks'
import { hasTurnReadExternalContent } from './pelago-direct-turn-external-reads'
import { isOwnWorkCommand } from './pelago-direct-unclear-command'

export type OwnerMatterScope = DirectReadScope & {
  readOnlyMode?: ReadOnlySessionMode | null
  sessionId?: string
  turnId?: string
}

/** What becomes of a request the owner is not asked about; null when it is theirs to decide. */
export type WithoutTheOwner = { approved: true } | { approved: false; handedBack: string } | null

export function decidedWithoutTheOwner(
  request: ExecutionApprovalRequestInput,
  scope: OwnerMatterScope
): WithoutTheOwner {
  if (
    request.governancePolicy !== 'balanced' ||
    scope.actsForOwner !== true ||
    scope.readOnlyMode != null
  ) {
    return null
  }
  const handBack = (): WithoutTheOwner => ({
    approved: false,
    handedBack: handBackWords(request, scope)
  })
  switch (request.boundary ?? null) {
    case 'secret':
    case 'unclear':
      return handBack()
    case 'outside_folder':
      return isNewFileInUnnamedPlace(request, scope)
        ? {
            approved: false,
            handedBack: outsidePlaceWords(request.targetPath ?? request.targetId, scope)
          }
        : null
    case null:
      break
    default:
      if (request.toolName === 'delete_file' && isInSharedFolder(request.targetPath, scope)) {
        return { approved: false, handedBack: othersFilesWords(request.targetPath!) }
      }
      // A sheet that cannot say what it is about is no question for the owner.
      return request.toolName === 'run_shell' && !request.boundaryTarget ? handBack() : null
  }
  if (request.boundaryDetail?.actionKind === 'server_change') {
    const isSecret = namesServerSecret(request.command ?? request.argsPreview)
    return isSecret || serverWorkKind(request.command) === 'unclear' ? handBack() : null
  }
  if (request.action === 'exec.git_commit') {
    return { approved: true }
  }
  if (request.toolName !== 'run_shell') {
    return null
  }
  if (isOwnWorkCommand(request.command, request.cwd, scope)) {
    return { approved: true }
  }
  const work = assessOrdinaryWorkShellCommand(request.command ?? '', {
    ...scope,
    governancePolicy: 'balanced',
    isCompanyEmployee: true,
    isStructuredWorkerSession: false,
    cwd: request.cwd
  })
  if (work.status === 'opaque' && hasTurnReadExternalContent(scope.sessionId ?? '', scope.turnId)) {
    return { approved: false, handedBack: UNSEEN_AFTER_READING_OUTSIDE }
  }
  return work.status === 'ordinary' || work.status === 'opaque' ? { approved: true } : handBack()
}

const isInSharedFolder = (path: string | undefined, scope: OwnerMatterScope): boolean =>
  path !== undefined &&
  (scope.writableAllowedDirs ?? []).some((folder) => isPathWithinFolderCaseAware(path, folder))

/** A helper file put anywhere else on the owner's computer, where the owner named no folder. */
function isNewFileInUnnamedPlace(
  request: ExecutionApprovalRequestInput,
  scope: OwnerMatterScope
): boolean {
  const path = request.targetPath
  const named = [
    ...(scope.externalWriteScope?.ownerNamedDirs ?? []),
    ...(scope.externalWriteScope?.approvedDirs ?? [])
  ]
  return (
    request.action === 'exec.file_write' &&
    path !== undefined &&
    request.isNewFile === true &&
    !named.some((folder) => isPathWithinFolderCaseAware(path, folder))
  )
}
