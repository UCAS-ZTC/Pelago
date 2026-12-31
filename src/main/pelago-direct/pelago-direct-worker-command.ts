// Strict single-command allowlist validators for governed orchestration/repo/worktree CLI commands.
export { matchIsolatedWorkerCheckTokens } from './pelago-direct-worker-checks'

export type GovernedFlagSpec = {
  valueFlags: ReadonlySet<string>
  boolFlags: ReadonlySet<string>
}

export type GovernedParsedToken = {
  text: string
  wasQuoted: boolean
  firstQuoteOffset: number
}

const REPO_LIST_SPEC: GovernedFlagSpec = {
  valueFlags: new Set([]),
  boolFlags: new Set(['--json'])
}

const WORKTREE_PS_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--repo']),
  boolFlags: new Set(['--json'])
}

const SKILLS_LIST_SPEC: GovernedFlagSpec = {
  valueFlags: new Set([]),
  boolFlags: new Set(['--json'])
}

const SKILLS_GET_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--reference']),
  boolFlags: new Set(['--references', '--full', '--json'])
}

const SKILL_TOPIC_TOKEN_RE = /^[a-z0-9][a-z0-9-]{0,63}$/

// Isolated-worktree-only `orchestration worker-start`: strictly excludes `--spec-file`, `--terminal`,
// `--on`, `--setup`, `--setup-source`, and requires `--worktree new-child|new-top-level` + `--agent pelago-direct`.
const ORCHESTRATION_WORKER_START_SPEC: GovernedFlagSpec = {
  valueFlags: new Set([
    '--worktree',
    '--repo',
    '--spec',
    '--task-title',
    '--name',
    '--base-branch',
    '--display-name',
    '--comment',
    '--agent',
    '--timeout-ms',
    '--run',
    '--from',
    '--deps',
    '--parent',
    '--task',
    '--item',
    '--for',
    '--retry-request'
  ]),
  boolFlags: new Set(['--json', '--full', '--keep-open'])
}

const ORCHESTRATION_WORKER_SHOW_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--dispatch']),
  boolFlags: new Set(['--json', '--full'])
}

// Explicitly excludes `--file`, `--body-file`, `--attach`, `--on`, `--on-client` from auto-allow.
const ORCHESTRATION_SEND_SPEC: GovernedFlagSpec = {
  valueFlags: new Set([
    '--from',
    '--to',
    '--chat',
    '--type',
    '--subject',
    '--body',
    '--task-id',
    '--dispatch-id',
    '--outcome',
    '--files-modified',
    '--report-path',
    '--priority',
    '--thread-id',
    '--run',
    '--item',
    '--phase',
    '--retry-request'
  ]),
  boolFlags: new Set(['--json', '--interrupt'])
}

const ORCHESTRATION_TASK_UPDATE_SPEC: GovernedFlagSpec = {
  valueFlags: new Set([
    '--id',
    '--from',
    '--task',
    '--dispatch',
    '--note',
    '--status',
    '--result',
    '--run',
    '--retry-request'
  ]),
  boolFlags: new Set(['--json'])
}

const ORCHESTRATION_CHECK_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--terminal', '--run']),
  boolFlags: new Set(['--json'])
}

const ORCHESTRATION_ASK_SPEC: GovernedFlagSpec = {
  valueFlags: new Set(['--from', '--question', '--run']),
  boolFlags: new Set(['--json'])
}

const ISOLATED_WORKER_ALLOWED_SEND_TYPES = new Set(['worker_done', 'escalation', 'status'])
const BOT_ORCHESTRATION_ALLOWED_SEND_TYPES = new Set([
  'question',
  'handoff',
  'status',
  'escalation',
  'worker_done'
])
const ISOLATED_WORKTREE_MODES = new Set(['new-child', 'new-top-level'])

type ValidateFlagsFn = (
  tokens: readonly GovernedParsedToken[],
  startIdx: number,
  spec: GovernedFlagSpec,
  allowHelp?: boolean
) => boolean

function extractFlagValues(
  tokens: readonly GovernedParsedToken[],
  startIdx: number,
  flagName: string
): string[] {
  const values: string[] = []
  for (let i = startIdx; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    if (!tok.wasQuoted && tok.text === flagName) {
      const next = tokens[i + 1]
      if (next) {
        values.push(next.text)
        i += 1
      }
      continue
    }
    const prefix = `${flagName}=`
    if (tok.text.startsWith(prefix) && (!tok.wasQuoted || tok.firstQuoteOffset >= prefix.length)) {
      values.push(tok.text.slice(prefix.length))
    }
  }
  return values
}

export function matchGovernedWorkspaceOrOrchestrationCommand(
  tokens: readonly GovernedParsedToken[],
  mode: 'bot' | 'worker',
  validateFlags: ValidateFlagsFn
): boolean {
  const group = tokens[1]
  const sub = tokens[2]
  if (!group || !sub || group.wasQuoted || sub.wasQuoted) {
    return false
  }
  if (mode === 'bot') {
    if (group.text === 'repo' && sub.text === 'list') {
      return validateFlags(tokens, 3, REPO_LIST_SPEC, true)
    }
    if (group.text === 'worktree' && sub.text === 'ps') {
      return validateFlags(tokens, 3, WORKTREE_PS_SPEC, true)
    }
    if (group.text === 'skills' && sub.text === 'list') {
      return validateFlags(tokens, 3, SKILLS_LIST_SPEC, true)
    }
    if (group.text === 'skills' && sub.text === 'get') {
      const topic = tokens[3]
      if (!topic || !SKILL_TOPIC_TOKEN_RE.test(topic.text)) {
        return false
      }
      if (!validateFlags(tokens, 4, SKILLS_GET_SPEC, true)) {
        return false
      }
      return extractFlagValues(tokens, 4, '--reference').every((ref) =>
        SKILL_TOPIC_TOKEN_RE.test(ref)
      )
    }
  }
  if (group.text !== 'orchestration') {
    return false
  }
  if (sub.text === 'worker-start') {
    if (mode !== 'bot' || !validateFlags(tokens, 3, ORCHESTRATION_WORKER_START_SPEC, true)) {
      return false
    }
    const worktreeValues = extractFlagValues(tokens, 3, '--worktree')
    if (worktreeValues.length !== 1 || !ISOLATED_WORKTREE_MODES.has(worktreeValues[0]!)) {
      return false
    }
    const agentValues = extractFlagValues(tokens, 3, '--agent')
    if (agentValues.length !== 1 || agentValues[0] !== 'pelago-direct') {
      return false
    }
    return true
  }
  if (sub.text === 'worker-show') {
    return mode === 'bot' && validateFlags(tokens, 3, ORCHESTRATION_WORKER_SHOW_SPEC, true)
  }
  if (sub.text === 'send') {
    if (!validateFlags(tokens, 3, ORCHESTRATION_SEND_SPEC, true)) {
      return false
    }
    const types = extractFlagValues(tokens, 3, '--type')
    const allowedTypes =
      mode === 'worker' ? ISOLATED_WORKER_ALLOWED_SEND_TYPES : BOT_ORCHESTRATION_ALLOWED_SEND_TYPES
    if (types.length !== 1 || !allowedTypes.has(types[0]!)) {
      return false
    }
    if (mode === 'worker' && extractFlagValues(tokens, 3, '--to').length > 0) {
      return false
    }
    return true
  }
  if (sub.text === 'task-update') {
    return validateFlags(tokens, 3, ORCHESTRATION_TASK_UPDATE_SPEC, true)
  }
  if (sub.text === 'check') {
    return mode === 'worker' && validateFlags(tokens, 3, ORCHESTRATION_CHECK_SPEC, true)
  }
  if (sub.text === 'ask') {
    return mode === 'worker' && validateFlags(tokens, 3, ORCHESTRATION_ASK_SPEC, true)
  }
  return false
}
