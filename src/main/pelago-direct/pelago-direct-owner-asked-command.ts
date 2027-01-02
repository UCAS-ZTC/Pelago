// A plain command that is no work in the employee's own folder and that nobody can judge from outside: `terraform plan`,
// `gh secret set`, `git config --global`. The owner is asked once, under the kind of matter it comes nearest to.
import { posix } from 'node:path'
import { withoutPelagoDataDir } from '../../shared/app-lifecycle/pelago-data-places'
import type {
  PelagoApprovalBoundary,
  PelagoBoundaryActionKind
} from '../../shared/ztc-bots/pelago-approval-boundary'
import type { OwnerSaidSoActionRequest } from '../bots/pelago-org/pelago-owner-said-so-rules'
import type { PlainCommand } from './pelago-direct-plain-command'
import { isOrdinaryDatabaseName, sqliteNeedsAnswer } from './pelago-direct-program-classes'
import { EMPLOYEE_IDENTITY_PATH_RE, EMPLOYEE_MEMORY_PATH_RE } from './pelago-direct-script-boundary'
import { isUnsafeShellSearch } from './pelago-direct-shell-search'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'

export type OwnerAskedCommand = {
  boundary: PelagoApprovalBoundary
  actionKind: PelagoBoundaryActionKind
  target: string
  ownerRequest: OwnerSaidSoActionRequest
}

const LONGEST_TARGET = 120

/** These bring a password or a key into the chat. Nobody is asked about it; it stays closed. */
const SHOWS_KEY_RE =
  /\b(?:print-(?:access|identity)-token|get-access-token|get-session-token|get-secret-value|get-login-password|get-credentials|assume-role\S*|export-credentials|--show-token|auth\s+token|config\s+view\s+.*--raw)\b|\b(?:gh|glab|npm|pnpm|yarn|vercel|netlify)\s+token\b|\b(?:get|describe)\s+secrets?\b|\bsecrets?\s+(?:show|get|view|download|versions\s+access)\b|\bconfigure\s+get\b|\bheroku\s+config\b(?!:set)|\benv\s+(?:pull|ls|list)\b|\benv:(?:list|get)\b|\bkeys?\s+(?:show|list)\b|\bcredential\s+fill\b|\bcurl\s+file:/i
export function showsKey(line: string): boolean {
  const isDatabaseWork = /^sqlite3\s/i.test(line)
  const namesKey = (word: string): boolean => {
    // Whose folder it is in Pelago's data folder is judged by its place, not by that name.
    const path = withoutPelagoDataDir(word)
    return isDatabaseWork && isOrdinaryDatabaseName(posix.basename(path))
      ? false
      : isSensitiveWorkspaceSecretPath(path)
  }
  return SHOWS_KEY_RE.test(line) || line.replaceAll('\\', '/').split(/[\s:=]+/).some(namesKey)
}
/** It puts a key somewhere and shows none. */
export const storesKey = (line: string): boolean =>
  /^(?:gh|glab)\s+(?:secret|variable)\s+(?:set|delete|remove)\b/i.test(line)

/** They hide what will run later behind another name, or read it from a file nobody sees. */
const HIDES_RE =
  /^(?:git\s+(?:.*\s)?config\s+(?:.*\s)?alias\.|git\s+submodule\s+foreach|gh\s+alias\b|glab\s+alias\b|(?:curl|wget)\b(?!.*:\/\/)|ln\b|new-item\b.*link|sqlite3\b.*["'\s;]\.(?:shell|system|read|load|excel|sh|once|output|import)\b)|\s-exec\b|^base64\b.*\s(?:-d|-D|--decode)\b|^certutil\b.*[-/]decode|^fd\s(?:.*\s)?(?:-x|--exec\S*)(?=\s|$)/i
/** `-c` gives git a setting for this once, such as a program to start; `-C` is only a folder. */
const SETS_ONCE_RE = /^git\s+(?:-C\s+(?:"[^"]*"|\S+)\s+)?(?:-c|--config-env\S*|--exec-path\S*)\s/
/** A look that did not run by itself was stopped for what it could show or start; the file tools do it instead. */
const LOOKS_RE =
  /^(?:ls|dir|gci|get-childitem|get-item|gi|tree|cat|type|gc|get-content|head|tail|wc|stat|du|file)\b|^git\s+(?:-C\s+(?:"[^"]*"|\S+)\s+)?(?:diff|show|log|status|blame|grep|cat-file|ls-files|rev-parse|branch)\b|^(?:gh|glab)\s+search\b|^(?:gh|glab)\s+(?:pr|mr|issue|repo|run|release|workflow|label)\s+(?:list|view|status|diff|checks)\b/i
/** Its memory an employee changes with the file tools, so that it stays readable for its next turn. */
const MOVES_RE = /^(?:mv|move|move-item|mi|ren|rename-item|cp|copy|copy-item)$/
/** Signing in is the owner's own business, and what a page shows is read with the tools for pages. */
const HAS_ITS_OWN_WAY_RE =
  /^(?:(?:gh|glab)\s+auth\b|(?:npm|pnpm|yarn|docker|podman|az|vercel|netlify|wrangler|hf|huggingface-cli)\s+(?:login|adduser)\b|gcloud\s+auth\b|aws\s+(?:configure|sso)\b|(?:pelago|orca|orca-dev|orcad)\b|(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|rg|e?grep|ag|ack|findstr|select-string|sls)\b|git\s+config\s+(?:--global\s+|--local\s+|--system\s+)?(?:--list|-l)\b)/i

const COSTS_RE =
  /\b(?:run-instances|instances?\s+create|vm\s+create|create-(?:db-instance|cluster|stack|function|bucket)|clusters?\s+create|droplet\s+create|codespace\s+create|purchase\S*|bq\s+query)\b/i
const DELETES_RE =
  /^git\s+(?:-C\s+(?:"[^"]*"|\S+)\s+)?(?:stash\s+(?:drop|clear)|tag\s+(?:-d|--delete)|update-ref|filter-branch|filter-repo|remote\s+(?:remove|rm|set-url|rename)|reset|clean|restore|checkout|reflog)\b|\b(?:drop|truncate)\s+(?:table|database|schema)\b|\bdelete\s+from\b|\bdropDatabase\b|\bflush(?:all|db)\b|^dropdb\b|\s-delete\b|^(?:mv|move|move-item|mi|ren|rename-item|rm|rmdir|rd|del|erase|dd|robocopy|truncate|clear-content|clc|shred|format)\b/i
/** They put something new where the employee may only read. */
const PUTS_RE = /^(?:cp|copy|copy-item|cpi|xcopy|mkdir|md|new-item|ni|touch|tar|unzip|7z)$/
const INSTALLS_RE = /^(?:uvx|bunx|pnpx|pipx\s+run|deno\s+run)\b/i
const OUTSIDE = new Set(
  (
    'gh glab terraform pulumi heroku kubectl helm ansible ansible-playbook gcloud gsutil aws az azcopy fly flyctl vercel ' +
    'netlify wrangler firebase surge doctl aliyun tccli s3cmd stripe rclone sftp ftp nc ncat netcat socat telnet rsync ' +
    'scp xh httpie wscat websocat grpcurl certutil bitsadmin mail mailx mutt msmtp sendmail psql mysql mongosh redis-cli ' +
    'openssl yt-dlp aria2c degit giget'
  ).split(' ')
)

function kindOf({ program, args, line }: PlainCommand): [PelagoApprovalBoundary, PelagoBoundaryActionKind] {
  if (COSTS_RE.test(line)) {
    return ['outward', 'pay']
  }
  if (DELETES_RE.test(line)) {
    return ['lasting_delete', 'lasting_delete']
  }
  if (PUTS_RE.test(program)) {
    return ['outside_folder', 'outside_folder_write']
  }
  if (program === 'sqlite3' && /\b(?:insert|update|create|alter|replace|vacuum|pragma)\b/i.test(line)) {
    return ['outside_folder', 'outside_folder_write']
  }
  if (program === 'sqlite3') {
    return ['outside_folder', 'outside_folder_read']
  }
  if (INSTALLS_RE.test(line)) {
    return ['system', 'install_package']
  }
  if (program === 'git' && args.includes('send-email')) {
    return ['outward', 'send_mail']
  }
  if (OUTSIDE.has(program) || (program === 'git' && /\b(?:submodule|ls-remote|remote\s+add)\b/.test(line))) {
    return ['outward', 'service_call']
  }
  // What is not in its own copy is somebody else's project.
  return program === 'git' && args[0] === '-C'
    ? ['lasting_delete', 'lasting_delete']
    : ['system', 'system_change']
}

export function ownerAskedCommand(plain: PlainCommand): OwnerAskedCommand | null {
  const { line, cmd } = plain
  if (
    (showsKey(line) && !storesKey(line)) ||
    HIDES_RE.test(line) ||
    SETS_ONCE_RE.test(line) ||
    HAS_ITS_OWN_WAY_RE.test(line) ||
    LOOKS_RE.test(line) ||
    (MOVES_RE.test(plain.program) && plain.args.some((word) => EMPLOYEE_MEMORY_PATH_RE.test(word))) ||
    isUnsafeShellSearch(cmd) ||
    (plain.program === 'sqlite3' && sqliteNeedsAnswer(plain.args)) ||
    (plain.args.some((word) => EMPLOYEE_IDENTITY_PATH_RE.test(word)) &&
      !/^(?:rm|del|erase|remove-item)$/.test(plain.program))
  ) {
    return null
  }
  const [boundary, actionKind] = kindOf(plain)
  return askedAs(line, boundary, actionKind)
}

/** What the sheet says and which words of the owner are the yes to it: an order that names this very command. */
export function askedAs(
  line: string,
  boundary: PelagoApprovalBoundary,
  actionKind: PelagoBoundaryActionKind
): OwnerAskedCommand {
  const shown = storesKey(line) ? line.split(' ').slice(0, 4).join(' ') : line
  return {
    boundary,
    actionKind,
    target: shown.length > LONGEST_TARGET ? `${shown.slice(0, LONGEST_TARGET - 3)}...` : shown,
    ownerRequest: {
      boundary,
      actionKind,
      destination: line,
      destinationAliases: [line],
      commandLine: line
    }
  }
}
