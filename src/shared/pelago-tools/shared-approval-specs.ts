// Shared approval ask/effect specs reused across tool cards that trigger the same approval kind.
import type { PelagoToolApprovalSpec } from './tool-card-types'

export const SHARED_APPROVAL_SPECS = {
  sensitive_read: {
    kind: 'sensitive_read',
    askCopy: '{{actor}} wants to read a protected file',
    effectCopy:
      'The file content goes to the AI model {{actor}} uses. Any password or key in the file may go with it and cannot be taken back.'
  },
  file_write: {
    kind: 'file_write',
    askCopy: '{{actor}} wants to change a file',
    effectCopy:
      'The file is changed. A snapshot is saved first, so you can restore it from the audit log.'
  },
  web_access: {
    kind: 'web_access',
    askCopy: '{{actor}} wants to access the web',
    effectCopy:
      'A request goes to an external site and cannot be taken back. Local and intranet addresses stay blocked.'
  },
  vault_proxy: {
    kind: 'vault_proxy',
    askCopy: '{{actor}} wants to use a saved credential with an external service',
    effectCopy:
      'Your saved credential is used to call this external service. The call cannot be taken back. The credential is not shown to the AI model.'
  },
  server_run: {
    kind: 'server_run',
    askCopy: '{{actor}} wants to run a command on a server',
    effectCopy:
      'The command runs on the server right away, with your saved sign-in. Pelago cannot undo what it changes there. The password or key is not shown to the AI model.'
  },
  browser_action: {
    kind: 'browser_action',
    askCopy: '{{actor}} wants to act on a web page',
    effectCopy:
      'It clicks or submits on the web page. This can change data on that site and cannot be undone automatically.'
  },
  automation_limits: {
    kind: 'automation_limits',
    askCopy: '{{actor}} asks to relax limits on a scheduled task',
    effectCopy:
      'The scheduled task limits are updated as requested. You can undo this from the audit log.'
  }
} as const satisfies Record<string, PelagoToolApprovalSpec>
