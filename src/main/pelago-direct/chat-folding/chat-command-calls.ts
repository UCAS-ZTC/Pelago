// Codex and Antigravity hand work out, accept it and report it by typed commands, and change files with tools of their
// own. For an overview these are the same calls as on Pelago Direct. Only read for the telling, never to decide what
// anybody may do.
import { dirname } from 'node:path'
import type { ChatCall } from './chat-turns'

type CommandForm = { tool: string; fixed?: Record<string, string>; flags: Readonly<Record<string, string>> }

const COMMANDS: Readonly<Record<string, CommandForm>> = {
  'bot dispatch': { tool: 'delegation_dispatch', flags: { to: 'to_bot', title: 'title', batch: 'batch_id' } },
  'bot report': {
    tool: 'delegation_report',
    flags: { delegation: 'delegation_id', summary: 'summary', deliverables: 'deliverable_paths' }
  },
  'bot delegation accept': { tool: 'delegation_action', fixed: { action: 'accept' }, flags: { id: 'delegation_id', note: 'note' } },
  'bot delegation reject': { tool: 'delegation_action', fixed: { action: 'reject' }, flags: { id: 'delegation_id', feedback: 'note' } },
  'bot delegation cancel': { tool: 'delegation_action', fixed: { action: 'cancel' }, flags: { id: 'delegation_id' } },
  'bot delegation ask': { tool: 'delegation_ask', flags: { question: 'question', delegation: 'delegation_id' } },
  'bot delegation answer': { tool: 'delegation_answer', flags: { id: 'question_id', 'question-id': 'question_id', text: 'text' } },
  'bot approval decide': { tool: 'approval_decide', flags: { id: 'proposal_id', decision: 'decision', note: 'note' } },
  'bot doc write': { tool: 'create_document', flags: { file: 'path', title: 'title' } },
  'bot doc edit': { tool: 'edit_document', flags: { file: 'path', 'save-as': 'output_path' } }
}
const LISTS: ReadonlySet<string> = new Set(['deliverable_paths'])
const WORD_RE = /"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s"']+)/g
const SCRATCH_RE = /(?:^|[\\/])(?:chat-scratch|tmp|temp)[\\/]/i

function wordsOf(command: string): string[] | null {
  const from = command.search(/\bpelago(?:\.cmd|\.exe)?\s+bot\s/)
  if (from === -1) {
    return null
  }
  // Inside the quotes of the shell that Codex starts, every quote of the command has a stroke before it.
  const typed = command.slice(from).replaceAll('\\"', '"')
  return [...typed.matchAll(WORD_RE)].map(([, double, single, bare]) => double ?? single ?? bare ?? '')
}

function typedCall(call: ChatCall, command: string): ChatCall | null {
  const words = wordsOf(command)
  const name = [3, 2].map((count) => words?.slice(1, count + 1).join(' ') ?? '').find((key) => Object.hasOwn(COMMANDS, key))
  if (!words || !name || words.includes('--help')) {
    return null
  }
  const { tool, fixed, flags } = COMMANDS[name]!
  const input: Record<string, unknown> = { ...fixed }
  for (const [index, word] of words.entries()) {
    const [flag, joined] = word.startsWith('--') ? word.slice(2).split(/=(.*)/s) : []
    const field = flag ? flags[flag] : undefined
    const value = joined ?? words[index + 1]
    if (field && value) {
      input[field] = LISTS.has(field) ? value.split(',').map((part) => part.trim()) : value
    }
  }
  return { ...call, name: tool, input }
}

/** The files a patch changed, each as one change; what was written only to be passed on is left out. */
function patchedFiles(call: ChatCall): ChatCall[] | null {
  const { changes } = call.input
  if (!Array.isArray(changes)) {
    return null
  }
  const paths = changes.flatMap((change) =>
    change && typeof change === 'object' && 'path' in change && typeof change.path === 'string' ? [change.path] : []
  )
  return paths.filter((path) => !SCRATCH_RE.test(`${dirname(path.replaceAll('\\', '/'))}/`)).map((path) => ({
    ...call,
    name: 'edit_file',
    input: { path }
  }))
}

export function asToldCalls(call: ChatCall): ChatCall[] {
  const { command } = call.input
  const typed = Array.isArray(command) ? command.join(' ') : command
  const told = typeof typed === 'string' ? typedCall(call, typed) : null
  return told ? [told] : (patchedFiles(call) ?? [call])
}
