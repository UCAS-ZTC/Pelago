// The one place that knows where a chat line carries a proposed workflow.
import type { NativeChatTextBlock } from '../../../../shared/native-chat/native-chat-types'
import type { PelagoWorkflowDraftNotice } from '../../../../shared/ztc-bots/pelago-workflow-plan'

/** Null for a line without one, also when it does not say which workflow and which version of its plan. */
export function workflowDraftNoticeOf(
  block: NativeChatTextBlock
): PelagoWorkflowDraftNotice | null {
  const carried: unknown = 'workflowDraft' in block ? block.workflowDraft : null
  if (
    typeof carried !== 'object' ||
    carried === null ||
    !('pipelineId' in carried) ||
    typeof carried.pipelineId !== 'string' ||
    !carried.pipelineId ||
    !('revision' in carried) ||
    typeof carried.revision !== 'number'
  ) {
    return null
  }
  const name = 'name' in carried && typeof carried.name === 'string' ? carried.name.trim() : ''
  return { pipelineId: carried.pipelineId, revision: carried.revision, name: name || block.text }
}
