import {
  readBrowserAttachmentFile,
  releaseBrowserAttachmentFiles
} from '@/lib/files/drop/browser-attachment-files'
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import {
  nativeChatAttachmentOwnerChangedNotice,
  nativeChatAttachmentUnreadableNotice
} from './native-chat-attachment-notices'
import type { NativeChatAttachmentOwner } from '../uploads/native-chat-attachment-owner'
import { stageNativeChatDraftFile } from '../../drafts/native-chat-draft-attachment-staging'
import {
  detectLegacyOfficeFormat,
  formatLegacyOfficeConversionHint
} from '../../../../../../shared/ztc-bots/pelago-legacy-office'
import { isAgentInlineImagePath } from '../../../../../../shared/native-chat/input/composer/agent-inline-image-types'
import { nativeChatPendingAttachmentScope } from '../chips/native-chat-pending-attachment-scopes'
import type {
  NativeChatAttachmentFocusOptions,
  NativeChatResolvedPathOptions
} from '../uploads/native-chat-resolved-path-ownership'
import type {
  NativeChatPendingAttachmentChips,
  NativeChatReservedAttachment
} from './native-chat-session-attachment-drop'

export async function attachNativeChatLocalAttachmentPaths(args: {
  reserved: NativeChatReservedAttachment[]
  owner: NativeChatAttachmentOwner
  chips: NativeChatPendingAttachmentChips
  options?: NativeChatAttachmentFocusOptions
  claimedPaths: Set<string>
  isAbandoned: () => boolean
  ownerStillCurrent: () => boolean
  attachResolvedPaths: (
    paths: string[],
    connectionId?: string | null,
    options?: NativeChatResolvedPathOptions
  ) => void
  setNotice: (notice: string | null) => void
}): Promise<void> {
  const {
    reserved,
    owner,
    chips,
    options,
    claimedPaths,
    isAbandoned,
    ownerStillCurrent,
    attachResolvedPaths,
    setNotice
  } = args
  const pending = [...reserved]
  const keptFailedIds = new Set<string>()
  try {
    if (pending.length === 0) {
      return
    }
    const readable: typeof pending = []
    let legacyOfficeNotice: string | null = null
    for (const entry of pending) {
      if (isAbandoned()) {
        return
      }
      if (!ownerStillCurrent()) {
        setNotice(nativeChatAttachmentOwnerChangedNotice())
        return
      }
      const lowerDot = entry.path.lastIndexOf('.')
      const ext = lowerDot !== -1 ? entry.path.slice(lowerDot) : ''
      const legacyKind = detectLegacyOfficeFormat({ ext })
      if (legacyKind) {
        chips.drop(entry.chipId)
        const baseName = entry.path.split(/[\\/]/).pop() || entry.path
        legacyOfficeNotice ??= formatLegacyOfficeConversionHint(baseName, legacyKind, 'bilingual')
        continue
      }
      try {
        if (!readBrowserAttachmentFile(entry.path)) {
          await window.api.fs.stat({ filePath: entry.path, access: userNamedFileAccess() })
        }
        readable.push(entry)
      } catch {
        const baseName = entry.path.split(/[\\/]/).pop() || entry.path
        const reason = nativeChatAttachmentUnreadableNotice()
        if (
          chips.fail?.(entry.chipId, {
            name: baseName,
            reason,
            retry: () => attachNativeChatLocalAttachmentPaths({ ...args, reserved: [entry] })
          })
        ) {
          keptFailedIds.add(entry.chipId)
          claimedPaths.add(entry.path)
        } else {
          chips.drop(entry.chipId)
        }
      }
    }
    if (isAbandoned()) {
      return
    }
    if (!ownerStillCurrent()) {
      setNotice(nativeChatAttachmentOwnerChangedNotice())
      return
    }
    if (readable.length === 0) {
      setNotice(legacyOfficeNotice ?? nativeChatAttachmentUnreadableNotice())
      return
    }
    if (legacyOfficeNotice) {
      setNotice(legacyOfficeNotice)
    }
    const prepared = pending.splice(0).filter(({ chipId }) => !keptFailedIds.has(chipId))
    const retainedPaths = new Set<string>()
    readable.forEach(({ path }) => claimedPaths.add(path))
    attachResolvedPaths(
      readable.map(({ path }) => path),
      undefined,
      {
        ...options,
        destinationIsCurrent: ownerStillCurrent,
        operation: {
          apply: (insertReferences) => {
            const completion = { focus: false, insertReferences }
            let attached = false
            for (const { path, chipId } of readable) {
              const scope =
                owner.kind === 'local' && owner.stagingScope
                  ? nativeChatPendingAttachmentScope(owner.stagingScope, chipId)
                  : null
              const retained = isAgentInlineImagePath(path)
                ? chips.resolve(chipId, path, undefined, completion)
                : chips.attachReferences([{ id: chipId, path }], completion)
              if (retained && scope) {
                retainedPaths.add(path)
                stageNativeChatDraftFile(scope, path)
              }
              attached = retained || attached
            }
            return attached
          },
          cancel: () => {
            prepared.forEach(({ chipId }) => chips.drop(chipId))
            releaseBrowserAttachmentFiles(
              readable.filter(({ path }) => !retainedPaths.has(path)).map(({ path }) => path)
            )
          }
        }
      }
    )
  } catch {
    setNotice(nativeChatAttachmentUnreadableNotice())
  } finally {
    for (const { chipId } of pending) {
      if (!keptFailedIds.has(chipId)) {
        chips.drop(chipId)
      }
    }
  }
}
