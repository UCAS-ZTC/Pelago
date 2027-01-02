// CLI command specifications for delegation Q&A (`ask`, `answer`) and live progress (`progress`).
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'
import type { CommandSpec } from '../discovery/command-spec'

export const PELAGO_ORG_QUESTION_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'delegation', 'ask'],
    summary: 'Ask a clarifying question on your active task (or follow up on a task you issued)',
    usage:
      'pelago bot delegation ask [<D-xxx|Q-xxx>] (--question <sentence> | --question-file <path>) [--option <choice>]... [--delegation <D-xxx>] [--question-id <Q-xxx>] [--json]',
    positionalArgs: ['id'],
    repeatableFlags: ['option'],
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'id',
      'delegation',
      'question-id',
      'question',
      'question-file',
      'option'
    ]
  },
  {
    path: ['bot', 'delegation', 'answer'],
    summary: 'Answer an open delegation or workflow question so the employee continues',
    usage:
      'pelago bot delegation answer <Q-xxx> (--text <answer> | --text-file <path>) [--id <Q-xxx>] [--question-id <Q-xxx>] [--json]',
    positionalArgs: ['id'],
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'question-id', 'text', 'text-file']
  },
  {
    path: ['bot', 'delegation', 'progress'],
    summary:
      'Record one short sentence of current progress without waking anyone, or with --tells-everyone tell everybody at work on the same order what they must do differently now; --agreement: what holds now on the whole matter, from whoever is responsible for it',
    usage:
      'pelago bot delegation progress [<D-xxx>] (--note <sentence> | --note-file <path>) [--tells-everyone] [--agreement <text> | --agreement-file <path>] [--delegation <D-xxx>] [--id <D-xxx>] [--json]',
    positionalArgs: ['id'],
    allowedFlags: [...GLOBAL_FLAGS, 'id', 'delegation', 'note', 'note-file', 'tells-everyone', 'agreement', 'agreement-file'],
    booleanFlags: ['tells-everyone']
  }
]
