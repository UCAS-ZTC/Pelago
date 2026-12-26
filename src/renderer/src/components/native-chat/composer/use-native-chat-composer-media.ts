// Bundles attachment chips + file-drop orchestration for `NativeChatComposerPane`.
import { useNativeChatComposerAttachments } from '../attachments/chips/use-native-chat-composer-attachments'
import { useNativeChatFileDrops } from '../attachments/intake/use-native-chat-file-drops'

type AttachmentsArgs = Parameters<typeof useNativeChatComposerAttachments>[0]
type FileDropsArgs = Parameters<typeof useNativeChatFileDrops>[0]

export function useNativeChatComposerMedia(args: {
  paneKey: string
  draftScopeKey: string
  targetPtyId: string | null
  structuredTransport: FileDropsArgs['structuredTransport']
  terminalTabId: string
  caret: number
  disabled: boolean
  isComposing: AttachmentsArgs['isComposing']
  resolveTarget: AttachmentsArgs['resolveTarget']
  textareaRef: AttachmentsArgs['textareaRef']
  setCaret: AttachmentsArgs['setCaret']
  setDraft: AttachmentsArgs['setDraft']
  setNotice: AttachmentsArgs['setNotice']
}) {
  const attachments = useNativeChatComposerAttachments({
    attachmentScopeKey: args.draftScopeKey,
    allowWithoutTarget: Boolean(args.structuredTransport),
    acceptsImages: args.structuredTransport?.acceptsImages !== false,
    imageReferences: Boolean(args.structuredTransport),
    caret: args.caret,
    disabled: args.disabled,
    isComposing: args.isComposing,
    resolveTarget: args.resolveTarget,
    textareaRef: args.textareaRef,
    setCaret: args.setCaret,
    setDraft: args.setDraft,
    setNotice: args.setNotice
  })
  const fileDrops = useNativeChatFileDrops({
    paneKey: args.paneKey,
    draftScopeKey: args.draftScopeKey,
    targetPtyId: args.targetPtyId,
    structuredTransport: args.structuredTransport,
    terminalTabId: args.terminalTabId,
    structuredWorktreeId: args.structuredTransport?.worktreeId,
    structuredSession: args.structuredTransport,
    disabled: args.disabled,
    attachResolvedPaths: attachments.attachResolvedPaths,
    pendingChips: attachments.pendingChips,
    setNotice: args.setNotice
  })
  const targetKey = JSON.stringify([
    args.paneKey,
    args.targetPtyId,
    args.structuredTransport?.sessionId,
    args.structuredTransport?.worktreeId,
    args.structuredTransport?.runtimeEnvironmentId
  ])
  return { attachments, fileDrops, targetKey }
}
