// Reads the arguments of a manager's `approval_decide` call.
import type { ManagerAnswer } from '../bots/pelago-org/pelago-approval-manager-answer'
import { optBoundedStr, optEnum, reqBoundedStr } from './pelago-direct-collab-executor-dev'

function noteNumbers(value: unknown): number[] | undefined {
  if (value === undefined || value === null) {
    return undefined
  }
  const listed = Array.isArray(value) ? value.map(Number) : null
  if (!listed || listed.length > 20 || listed.some((number) => !Number.isInteger(number))) {
    throw new Error('Argument "keep" must be a list of note numbers, for example [1, 3].')
  }
  return listed
}

export function parseManagerAnswer(args: Record<string, unknown>): ManagerAnswer {
  const decision = optEnum(args, 'decision', ['approve', 'reject', 'pass_up'] as const)
  if (!decision) {
    throw new Error('Argument "decision" must be "approve", "reject" or "pass_up".')
  }
  return {
    proposalId: reqBoundedStr(args, 'proposal_id', 80),
    decision,
    keep: noteNumbers(args.keep),
    wholeTask: args.whole_task === true,
    note: optBoundedStr(args, 'note', 400)
  }
}
