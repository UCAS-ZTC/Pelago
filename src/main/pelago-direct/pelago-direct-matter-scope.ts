// Which requests one "approve this matter" answer may cover. Everything not recognized here is asked one by one.
import type {
  PelagoExecutionGovernanceAction,
  PelagoExecFileBeforeSnapshot,
  PelagoMatterScopeKind
} from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { reachesBeyondOwnFolder, runsSingleApprovalGitCommand } from './pelago-direct-command-reach'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import {
  type DirectReadScope,
  isPlainEmployeeFile,
  isProtectedDirectRead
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

const END = String.raw`(?:\.(?:exe|cmd|bat|ps1|com))?(?=$|[\s;&|)"'\x60])`
/** The name anywhere it stands as a word of its own, also after a folder path or inside quotes. */
const anywhere = (names: string): RegExp =>
  new RegExp(String.raw`(?:^|[\s;&|("'\x60/\\])(?:${names})${END}`, 'i')
/** Names that are also everyday words or letters count only where a command starts. */
const asCommand = (names: string): RegExp =>
  new RegExp(
    String.raw`(?:^|[;&|("'\x60\n]|\s(?:xargs|exec|-exec|env|nohup|/c|-c|-command)\s)\s*(?:[^\s;&|"']*[/\\])?(?:${names})${END}|["'][^"'\n]*[/\\](?:${names})(?:\.\w+)?["']`,
    'i'
  )

/**
 * Commands that delete, publish, reach the network, change the system, or hide what they run.
 * This recognizes known forms only; a script can still do any of these without being recognized.
 */
const SINGLE_APPROVAL_COMMANDS: readonly RegExp[] = [
  // Deleting
  anywhere('rm|rmdir|del|remove-item|rimraf|shred|unlink|clear-content'),
  asCommand('rd|ri|erase|truncate|dd|format'),
  /\brmtree\b|\brmsync\b|\bunlinksync\b|\bos\.(?:remove|unlink)\b|\s-delete\b/i,
  /\brobocopy\b[^;&|\n]*\s\/(?:mir|purge|mov|move)\b/i,
  /\bdrop\s+(?:table|database|schema)\b|\bdelete\s+from\b/i,
  // System and other processes
  anywhere('mkfs[.\\w]*|diskpart|sudo|doas|runas|regedit|schtasks|crontab|systemctl|launchctl|setx|netsh'),
  anywhere('icacls|takeown|chown|pkill|killall|taskkill|stop-process|set-executionpolicy'),
  anywhere('new-service|register-scheduledtask|restart-computer|stop-computer'),
  asCommand('su|shutdown|reboot|reg|sc|at|service|kill'),
  // Publishing and remote state
  /\b(?:npm|pnpm|yarn|bun|cargo|twine|poetry|uv|docker|podman|helm|gem|dotnet|nuget|mvn|gradle)\b[^;&|\n]*\s(?:publish|unpublish|push|upload|login|adduser|token)\b/i,
  anywhere('kubectl|terraform|pulumi|ansible-playbook|gcloud|vercel|netlify|wrangler|flyctl|heroku|firebase'),
  asCommand('gh|glab|helm|ansible|aws|az|fly'),
  /\bdeploy\b/i,
  // Network
  anywhere('curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|bitsadmin|certutil'),
  anywhere('scp|sftp|rsync|rclone|ncat|netcat|socat|telnet|sendmail|send-mailmessage'),
  asCommand('ssh|ftp|nc|mail'),
  // Installing packages by name runs code from the network. Installing what the project lists is part of the work.
  /\b(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?\s+(?:-\S+\s+(?:[^-\s]\S*\s+)?)*(?:install|i|add|dlx|create|init)\s+(?:-\S+\s+)*[^-\s;&|<>]/i,
  /\bnpx(?:\.cmd)?\s+(?:-(?:y|p)|--yes|--package\S*|(?:-\S+\s+)*@?[^-\s@]+@\S+)(?=$|\s)/i,
  /\bpip[\d.]*(?:\.exe)?\s+(?:install|download)\s+(?:-(?!r\b|e\b|-requirement\b|-editable\b)\S+\s+)*[^-\s;&|<>.]/i,
  /\buv\s+(?:add|tool)\b|\buv\s+run\s[^;&|\n]*--with\b|\bdotnet\s+(?:add|tool|workload)\b/i,
  /\b(?:cargo|go|gem)\s+(?:install|get|add)\s+(?:-\S+\s+)*[^-\s;&|<>.]/i,
  /\b(?:winget|choco|scoop|brew|apt|apt-get|dnf|yum|conda|mamba)\b[^;&|\n]*\s(?:install|add|upgrade|remove|uninstall)\b/i,
  anywhere('bunx|uvx|pnpx|pipx'),
  // Hidden or generated commands
  anywhere('iex|invoke-expression|mshta|rundll32|regsvr32'),
  asCommand('eval'),
  /\s[-/]e(?:nc|ncodedcommand|c)?\s+[a-z0-9+/=]{16,}/i,
  /\bfrombase64string\b|\bbase64\b[^|\n]*\s(?:-d|--decode)\b/i,
  /\|\s*(?:\S*[\\/])?(?:sh|bash|zsh|dash|cmd|powershell|pwsh|python[\d.]*|node|perl|ruby)(?:\.exe)?(?=$|[\s;&|])/i,
  // Secrets, and Pelago's own command line, which has its own rules
  anywhere('printenv|cmdkey|get-credential|convertfrom-securestring'),
  asCommand('security|vault|op|pass|gpg'),
  asCommand('pelago|orca|orca-dev|orcad')
]

function namesProtectedPath(command: string, scope: DirectReadScope): boolean {
  return command
    .split(/[\s"'`=;|&<>()@,]+/)
    .some((token) => token !== '' && isProtectedDirectRead(token, scope))
}

/** True when a command must be approved on its own even while the rest of the matter is approved. */
export function needsSingleApproval(
  command: string,
  scope: DirectReadScope = {},
  cwd?: string
): boolean {
  const text = command.trim()
  if (text === '' || text.length > MAX_MATTER_COMMAND_LENGTH) {
    return true
  }
  // The shell drops these before it looks for the program: `r""m`, `g^it`.
  const plain = text.replace(/["'`^\\]/g, '')
  return (
    [text, plain].some(
      (form) =>
        SINGLE_APPROVAL_COMMANDS.some((pattern) => pattern.test(form)) ||
        runsSingleApprovalGitCommand(form)
    ) ||
    namesProtectedPath(text, scope) ||
    reachesBeyondOwnFolder(text, scope, cwd)
  )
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
  filePath: string | null
  fileIrreversible: boolean
  scope: DirectReadScope
}): MatterScope | null {
  if (input.scope.actsForOwner !== true) {
    return null
  }
  if (input.mcpMeta) {
    const { serverDigest, serverName, rawToolName, destructiveHint } = input.mcpMeta
    return destructiveHint
      ? null
      : { kind: 'tool', key: JSON.stringify(['tool', serverDigest, serverName, rawToolName]) }
  }
  switch (input.action) {
    case 'exec.shell':
    case 'exec.git_commit':
      if (input.toolName === 'code_task_start') {
        return { kind: 'work', key: 'work' }
      }
      return input.toolName === 'run_shell' &&
        !needsSingleApproval(input.command, input.scope, input.cwd)
        ? { kind: 'work', key: 'work' }
        : null
    case 'exec.file_write':
    case 'exec.file_delete':
      return input.filePath === null ||
        input.fileIrreversible ||
        EMPLOYEE_IDENTITY_FILE_RE.test(input.filePath) ||
        isProtectedDirectRead(input.filePath, input.scope)
        ? null
        : { kind: 'work', key: 'work' }
    case 'exec.web_access':
      if (input.toolName === 'web_search') {
        return { kind: 'search', key: 'search' }
      }
      return input.domain ? { kind: 'site', key: `site:${input.domain.toLowerCase()}` } : null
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
