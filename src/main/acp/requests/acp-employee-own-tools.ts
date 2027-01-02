// What an employee on Antigravity does with agy's own tools that act past Pelago: `manage_task` also types into a running
// program, and timers, workflows and swarms of agy's own run where neither the owner's schedules nor a stop reach them.
// agy itself asks nobody about these; the hook in `antigravity-typed-input-hook.ts` makes it ask Pelago. What was typed
// all the same is put on record.
import { asksForPassword, PASSWORD_LEFT_OUT, withoutKeys } from '../../employee-actions/employee-typed-input'
import type { AcpCallFacts } from './acp-employee-action-reader'

const TOOL = 'manage_task'
const LOOKS: ReadonlySet<unknown> = new Set(['list', 'status', 'kill'])
const TASK_ID_RE = /^[\w-]+\/task-\d+$/
/** Programs that take a password as their first answer, when what they show is not known. */
const SIGNS_IN_RE = /\b(?:ssh|sftp|sudo|su|runas|passwd|kinit|gpg|psql|mysql|mariadb|login|ssh-add|ssh-keygen|openssl)\b/i

type TaskUse = { task: string; typed: string | null }

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const TIMER_REFUSAL =
  "No timer was set. A timer of Antigravity's own runs outside Pelago's schedules, where the owner can neither see nor " +
  'stop it. Use `automation_create`, or `pelago automations create --bot <name> ...` (for one time: `--once --in 10m`). ' +
  'A program you started in the background tells you by itself when it has ended.'
const WORKFLOW_REFUSAL =
  "Nothing was started. Workflows and swarms of Antigravity's own run outside Pelago, where a stop does not reach them. " +
  'Do the work yourself or give a part of it to a sub-agent (`invoke_subagent`). For a workflow use `pipeline_create`, ' +
  'or `pelago bot pipeline create`.'
const OUTSIDE_TOOLS: Readonly<Record<string, string | undefined>> = {
  schedule: TIMER_REFUSAL,
  run_workflow: WORKFLOW_REFUSAL,
  swarm: WORKFLOW_REFUSAL
}

/** Why an employee does not use this tool; null for every other tool, also for one of that name on a tool server. */
export function outsideToolRefusal(facts: AcpCallFacts): string | null {
  const isServerTool = facts.inputs.some((input) => isFields(input) && 'ServerName' in input)
  const name = facts.name ?? /^Run (\w+)$/.exec(facts.title ?? '')?.[1] ?? ''
  return isServerTool || !Object.hasOwn(OUTSIDE_TOOLS, name) ? null : (OUTSIDE_TOOLS[name] ?? null)
}

/** `typed` is null for a look at a task or its end; the whole is null when it is another tool or cannot be told. */
export function readTaskUse(facts: AcpCallFacts): TaskUse | null {
  const inputs = facts.inputs.filter(isFields)
  const isTool =
    facts.name === TOOL ||
    (!facts.name && inputs.some(({ TaskId }) => typeof TaskId === 'string' && TASK_ID_RE.test(TaskId)))
  if (!isTool || inputs.length === 0 || inputs.length !== facts.inputs.length || inputs.some((input) => 'ServerName' in input)) {
    return null
  }
  const task = inputs.map(({ TaskId }) => TaskId).findLast((id) => typeof id === 'string')
  if (inputs.every(({ Action, Input }) => LOOKS.has(Action) && !Input)) {
    return { task: typeof task === 'string' ? task : '', typed: null }
  }
  if (!inputs.every(({ Action }) => Action === 'send_input')) {
    return null
  }
  const texts = new Set(inputs.map(({ Input }) => (typeof Input === 'string' ? Input : JSON.stringify(Input ?? ''))))
  return { task: typeof task === 'string' ? task : '', typed: [...texts].join('\n') }
}

const shownBy = (facts: AcpCallFacts): string =>
  (facts.content ?? [])
    .map((entry) => (entry.type === 'content' && entry.content.type === 'text' ? entry.content.text : ''))
    .join('\n')

const commandOf = (facts: AcpCallFacts): string | undefined =>
  facts.inputs
    .filter(isFields)
    .map(({ CommandLine, command }) => CommandLine ?? command)
    .findLast((line) => typeof line === 'string' && line !== '') as string | undefined

/** The record's words for what was typed; null when it was only Enter, an arrow or a key that ends the program. agy names a
 *  task by a number of its own, so a program is known for certain only when its output names the task or it runs alone. */
export function typedForRecord(
  { task, typed }: TaskUse,
  running: readonly AcpCallFacts[],
  lastLook: AcpCallFacts | undefined
): { program: string; text: string } | null {
  const text = withoutKeys(typed ?? '').trim()
  if (text === '') {
    return null
  }
  const programs = running.filter((facts) => commandOf(facts) !== undefined)
  const named = programs.filter((facts) => task !== '' && shownBy(facts).includes(task))
  const candidates = named.length > 0 ? named : programs
  const program = candidates.map((facts) => commandOf(facts)).join(' | ') || task
  const shown = [lastLook, ...(candidates.length === 1 ? candidates : [])].flatMap((facts) =>
    facts ? shownBy(facts).split(/[\r\n]+/).filter((line) => line.trim() !== '') : []
  )
  const isPassword = shown.length > 0 ? shown.slice(-4).some(asksForPassword) : SIGNS_IN_RE.test(program)
  return { program, text: isPassword ? PASSWORD_LEFT_OUT : text }
}
