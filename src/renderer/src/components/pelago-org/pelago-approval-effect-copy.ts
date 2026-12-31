// Plain-language approval-effect copy merged from tool cards and remaining hand-written kinds.
import {
  cardApprovalEffectEntries,
  mergeOrderedRecord,
  type SharedCardApprovalKind
} from '../../../../shared/pelago-tools'
import type { PelagoApprovalRequestKind } from '../../../../shared/ztc-bots/pelago-approval-request-kind'

export type ApprovalEffectKey =
  | PelagoApprovalRequestKind
  | 'external_read_file'
  | 'external_write_file'
  | 'file_write_final'
  | 'file_delete_final'

export const HANDWRITTEN_APPROVAL_EFFECT_COPY: Record<
  Exclude<ApprovalEffectKey, SharedCardApprovalKind>,
  string
> = {
  sensitive_read:
    'The file content goes to the AI model {{actor}} uses. Any password or key in the file may go with it and cannot be taken back.',
  external_read: "View contents of {{path}} (read-only), and won't ask again in this chat.",
  external_read_file: "View file {{path}} (read-only), and won't ask again in this chat.",
  external_write: "Edit files in {{path}}. Every change can be undone, and won't ask again in this chat.",
  external_write_file: "Edit file {{path}}. Every change can be undone, and won't ask again in this chat.",
  im_send_file: 'The file is sent to the IM chat right away. Pelago cannot recall it.',
  code_task:
    'A coding worker edits files and runs tests on a new isolated branch. The main branch is not changed directly.',
  build_script:
    'The script is changed. Scripts like this can run automatically later, so check the change first.',
  file_write_final: 'The file is changed and cannot be restored automatically.',
  file_delete: 'The file is deleted. A snapshot is saved first, so you can restore it from the audit log.',
  file_delete_final: 'The file is deleted and cannot be restored automatically.',
  git_commit:
    'One local commit is made on the isolated branch. Nothing is pushed to main, and you can undo it from the audit log.',
  shell: 'The command runs right away. Its changes cannot be automatically rolled back.',
  mcp_tool: 'The external tool runs right away. Pelago cannot undo what it does.',
  server_copy:
    'The file is copied right away, with your saved sign-in. A file of the same name on the server is replaced.',
  browser_action:
    'It clicks or submits on the web page. This can change data on that site and cannot be undone automatically.',
  a2a_invoke: 'The task, with secrets removed, goes to the external team and cannot be taken back.',
  pipeline_gate: 'The pipeline continues with its next step.',
  memory_notes: 'The notes are added to the memory. You can undo it from the audit log.',
  company_tool:
    'It is saved and tried right away. The employees you allow can use it from then on; none of them sees the password or key.',
  automation_limits:
    'The scheduled task limits are updated as requested. You can undo this from the audit log.',
  skip_step:
    'This single step may be skipped on this task only. The exception ends as soon as the task ends.',
  outside_tool:
    '{{actor}} may use this tool for this task only. The access ends as soon as the task ends; secrets remain protected.',
  org_change: 'The change takes effect right away.'
}

export const APPROVAL_EFFECT_COPY: Record<ApprovalEffectKey, string> = mergeOrderedRecord<
  ApprovalEffectKey,
  string
>({
  tableName: 'APPROVAL_EFFECT_COPY',
  generated: cardApprovalEffectEntries(),
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: keys are Exclude<ApprovalEffectKey, SharedCardApprovalKind>.
  handwritten: Object.entries(HANDWRITTEN_APPROVAL_EFFECT_COPY) as readonly (readonly [
    ApprovalEffectKey,
    string
  ])[],
  allowSharedGeneratedKeys: true,
  insertBefore: {
    file_write: 'file_write_final',
    web_access: 'server_copy',
    vault_proxy: 'server_copy',
    server_run: 'server_copy'
  }
})
