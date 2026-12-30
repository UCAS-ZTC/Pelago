// Human-readable chat wait/outcome notice formatters for Pelago Direct execution approvals.

/** The chat's line while a manager is asked; the app reads it back in the user's language. */
export function managerWaitNotice(
  managerName: string,
  decision: { action: string; summary: string }
): string {
  const name = managerName.replace(/["\r\n]+/g, ' ').trim()
  return `Waiting for manager "${name}" to approve (${decision.action}): ${decision.summary}.`
}

/** Appended outcome line paired with an earlier wait notice by proposalId (older clients read it directly). */
export function approvalDecisionNotice(input: {
  approved: boolean
  managerName?: string | null
  action: string
  summary: string
  a2aPeer?: { peerName: string; skillId?: string | null } | null
}): string {
  const verb = input.approved ? 'Approved' : 'Rejected'
  const cleanName = input.managerName?.replace(/["\r\n]+/g, ' ').trim()
  const by = cleanName ? ` by "${cleanName}"` : ''
  if (input.a2aPeer) {
    const skill = input.a2aPeer.skillId ? ` (${input.a2aPeer.skillId})` : ''
    return `${verb}${by} delegating to external A2A peer "${input.a2aPeer.peerName}"${skill}.`
  }
  return `${verb}${by} (${input.action}): ${input.summary}.`
}

/** What the employee reads when a request was rejected. */
export function refusalWords(answer: {
  proposalId?: string
  managerName?: string | null
  note?: string | null
}): string {
  const who = answer.managerName ? `Your manager ${answer.managerName}` : 'The owner'
  const id = answer.proposalId ? ` (${answer.proposalId})` : ''
  return `${who} rejected this request${id}${answer.note ? `: ${answer.note}` : ''}.`
}
