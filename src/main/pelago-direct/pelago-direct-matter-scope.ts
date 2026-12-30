// Which requests one "approve this matter" answer may cover. Everything not recognized here is asked one by one.
import type {
  PelagoExecutionGovernanceAction,
  PelagoExecFileBeforeSnapshot,
  PelagoMatterScopeKind
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { programNeedsAnswer } from './pelago-direct-command-programs'
import { reachesProtectedPlace } from './pelago-direct-command-reach'
import { commandReadings } from './pelago-direct-command-words'
import { isSensitiveOrDestructiveMcpTool } from './pelago-direct-mcp-readonly'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { isWebPageRead } from './pelago-direct-web-page-read'
import {
  type DirectReadScope,
  isPlainEmployeeFile,
  isProtectedPlace
} from './pelago-direct-plain-read'

export type MatterScope = {
  kind: PelagoMatterScopeKind
  /** Two requests share an approval only when their keys are equal. */
  key: string
}

/** Files that define who the employee is; removing one is never routine. */
const EMPLOYEE_IDENTITY_FILE_RE = /(?:^|[\\/])(?:bot\.json|(?:soul|agents|claude|memory|user)\.md)$/i
/** What a person can still read on the card; a longer command stands alone. */
const MAX_MATTER_COMMAND_LENGTH = 1200

/** The name anywhere it stands as a word of its own, also after a folder path or inside quotes. */
const anywhere = (names: string): RegExp =>
  new RegExp(
    String.raw`(?:^|[\s;&|("'\x60/\\{=])(?:${names})(?:\.(?:exe|cmd|bat|ps1|com))?(?=$|[\s;&|)"'\x60}])`,
    'i'
  )

/**
 * Words that delete, publish, reach the network, change the system, or hide what runs, wherever they stand.
 * Together with the programs in `pelago-direct-command-programs` this recognizes known forms only; a script can
 * still do any of these without being recognized.
 */
export const SINGLE_APPROVAL_WORDS: readonly RegExp[] = [
  // Deleting
  anywhere('rm|rmdir|del|remove-item|rimraf|shred|unlink|clear-content'),
  /\brmtree\b|\brmsync\b|\brmdirsync\b|\bunlinksync\b|\bos\.(?:remove|unlink|rmdir)|\bfs\.(?:promises\.)?rm|\.unlink\s*\(|\.delete\s*\(\s*\)|::delete\s*\(|\s-delete\b/i,
  /\brobocopy\b[^;&|\n]*\s\/(?:mir|purge|mov|move)\b/i,
  /\bdrop\s+(?:table|database|schema)\b|\bdelete\s+from\b/i,
  // System and other processes
  anywhere('mkfs[.\\w]*|diskpart|sudo|doas|runas|regedit|schtasks|crontab|systemctl|launchctl|setx|netsh'),
  anywhere('icacls|takeown|chown|pkill|killall|taskkill|stop-process|set-executionpolicy'),
  anywhere('new-service|register-scheduledtask|restart-computer|stop-computer'),
  /\bsetenvironmentvariable\s*\(|\bhk(?:cu|lm|cr|u|ey_\w+):?\\/i,
  // Publishing, billing, and remote state
  /\bgit\s+push\b/i,
  anywhere('kubectl|terraform|pulumi|ansible-playbook|gcloud|vercel|netlify|wrangler|flyctl|heroku|firebase|stripe|doctl|aliyun|tccli|gsutil|azcopy|s3cmd'),
  // Network and outbound sending
  anywhere('curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|bitsadmin|certutil|xh|httpie|wscat|websocat|grpcurl'),
  anywhere('scp|sftp|rsync|rclone|ncat|netcat|socat|telnet|sendmail|send-mailmessage|mailx|mutt|msmtp'),
  /\bnet\.webclient\b|\bhttpclient\b|\bdownload(?:file|string|data)\s*\(|\burlopen\b|\burlretrieve\b|\bfetch\s*\(/i,
  /\b(?:requests|httpx)\.(?:get|post|put|patch|delete|request|stream|session|client)\b|\bhttps?['"]?\)?\.(?:get|request)\s*\(/i,
  /\b(?:smtplib|paramiko|ftplib|imaplib|poplib|aiohttp|pycurl|nodemailer|ssh2|websockets|urllib3|urllib\.request)\b/i,
  /\b(?:import\s+(?:[\w.,\s]+,\s*)?socket\b|from\s+socket\s+import\b|socket\.(?:socket|create_connection|create_server|connect|sendto)\b|__import__\s*\(\s*['"](?:socket|smtplib|paramiko|ftplib|http|urllib)['"])/i,
  /\b(?:http\.client|xmlrpc\.client|(?:net|tls)['"]?\)?\.(?:connect|createConnection)\s*\(|dgram['"]?\)?\.createSocket\s*\(|new\s+WebSocket\s*\(|webbrowser\.open)\b/i,
  anywhere('install-module|install-package|install-script'),
  // Hidden or generated commands
  anywhere('iex|invoke-expression|mshta|rundll32|regsvr32'),
  /\b(?:powershell|pwsh)\b[^;&|\n]*\s[-/]e(?:c|n\w*)?\s/i,
  /\bfrombase64string\b|\bbase64\b[^|\n]*\s(?:-d|--decode)\b/i,
  // Secrets
  anywhere('printenv|cmdkey|get-credential|convertfrom-securestring'),
  /(?:^|\s)env:(?=$|[\s;|)\\*])|\/proc\/[^\s/]+\/environ\b/i,
  /\$env:\w*(?:api_?key|token|secret|passw(?:or)?d|credential)/i,
  /\$\{?[A-Z0-9_]*(?:API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)(?![A-Za-z])/
]

/** True when a command must be approved on its own even while the rest of the matter is approved. */
export function needsSingleApproval(
  command: string,
  scope: DirectReadScope = {},
  cwd?: string,
  folderExists?: (path: string) => boolean
): boolean {
  if (command.trim() === '' || command.length > MAX_MATTER_COMMAND_LENGTH) {
    return true
  }
  const readings = commandReadings(command.trim())
  return (
    readings.length === 0 ||
    readings.some(({ commands, text }) => {
      // The shell drops these before it looks for the program: `r""m`, `r^m`.
      const plain = text.replace(/["'\x60^\\]/g, '')
      return (
        SINGLE_APPROVAL_WORDS.some((pattern) => pattern.test(text) || pattern.test(plain)) ||
        commands.some((cmd) => programNeedsAnswer(cmd, scope)) ||
        reachesProtectedPlace(commands, scope, cwd, folderExists)
      )
    })
  )
}

/** One operation of one tool server as it is configured now; another configuration is another matter. */
export function mcpMatterKey(
  meta: Pick<PelagoDirectMcpToolMeta, 'serverDigest' | 'serverName' | 'rawToolName'>
): string {
  return JSON.stringify(['tool', meta.serverDigest, meta.serverName, meta.rawToolName])
}

/** The scope one approval of this request may cover, or null when it always stands alone. */
export function matterScopeForRequest(input: {
  toolName: string
  action: PelagoExecutionGovernanceAction
  command: string
  /** Folder the command runs in, when the employee named one. */
  cwd?: string
  domain?: string
  mcpMeta?: PelagoDirectMcpToolMeta
  /** From the check of the saved key; absent for a call that always stands alone. */
  vaultMatterKey?: string
  serverMatterKey?: string
  filePath: string | null
  fileIrreversible: boolean
  scope: DirectReadScope
}): MatterScope | null {
  if (input.scope.actsForOwner !== true) {
    return null
  }
  if (input.mcpMeta) {
    return isSensitiveOrDestructiveMcpTool(input.mcpMeta)
      ? null
      : { kind: 'tool', key: mcpMatterKey(input.mcpMeta) }
  }
  switch (input.action) {
    case 'exec.shell':
    case 'exec.git_commit':
      if (input.toolName === 'code_task_start') {
        return { kind: 'work', key: 'work' }
      }
      if (input.toolName !== 'run_shell') {
        return null
      }
      return !needsSingleApproval(input.command, input.scope, input.cwd)
        ? { kind: 'work', key: 'work' }
        : isWebPageRead(input.command)
          ? { kind: 'pages', key: 'pages' }
          : null
    case 'exec.file_write':
    case 'exec.file_delete':
      return input.filePath === null ||
        input.fileIrreversible ||
        EMPLOYEE_IDENTITY_FILE_RE.test(input.filePath) ||
        isProtectedPlace(input.filePath, input.scope)
        ? null
        : { kind: 'work', key: 'work' }
    case 'exec.web_access':
      if (input.toolName === 'web_search') {
        return { kind: 'search', key: 'search' }
      }
      return input.domain ? { kind: 'site', key: `site:${input.domain.toLowerCase()}` } : null
    case 'exec.vault_proxy':
      return input.vaultMatterKey ? { kind: 'service', key: input.vaultMatterKey } : null
    case 'exec.server':
      return input.serverMatterKey ? { kind: 'server', key: input.serverMatterKey } : null
    default:
      return null
  }
}

/** Deleting an ordinary file the employee may already overwrite, when its content is already saved for undo. */
export function isRestorablePlainDelete(input: {
  toolName: string
  governancePolicy: PelagoGovernancePolicy
  filePath: string | null
  snapshot: PelagoExecFileBeforeSnapshot | null
  scope: DirectReadScope
}): boolean {
  return (
    input.toolName === 'delete_file' &&
    input.governancePolicy === 'balanced' &&
    input.scope.actsForOwner === true &&
    input.filePath !== null &&
    Boolean(input.snapshot?.blobId) &&
    input.snapshot?.irreversible !== true &&
    !EMPLOYEE_IDENTITY_FILE_RE.test(input.filePath) &&
    isPlainEmployeeFile(input.filePath, input.scope)
  )
}
