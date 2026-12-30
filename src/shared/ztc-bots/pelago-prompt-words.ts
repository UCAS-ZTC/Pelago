// The words of a chat's latest message as lists and boards show them, without the header Pelago puts on
// work it passes on. The header itself stays in the stored line: alerts read who sent the work from it.
const WORK_HEADER_RE =
  /^\[Pelago (?:Directive|Rework Request|auto-escalation|Batch Interim Review|Delegation (?:REPORTED|AUTO_CAPTURED|FAILED|STALLED|ESCALATED)|Auto-Captured Report|Corrected Report|Late Batch Recovery|Review Reminder|Review Escalation|Batch Complete|Batch Fail-Fast Aborted|Escalation)\b[^\]]*(?:\]\s*(?:(?:Title|Task|Progress):\s*)?|$)/
const FENCE_LEAD_RE = /^<{3,}\s*/
const AFTER_WORDS_RE = /\s(?:Acceptance Criteria: |Temporary Config Grants |<{3,}(?:\s|$)|>{3,}(?:\s|$))/

/** Any other text comes back unchanged. */
export function pelagoPromptWords(prompt: string): string {
  let words = prompt
  // A rework that moved to a stronger model carries two headers.
  while (WORK_HEADER_RE.test(words)) {
    words = words.replace(WORK_HEADER_RE, '')
  }
  if (words === prompt) {
    return prompt
  }
  words = words.replace(FENCE_LEAD_RE, '')
  const end = words.search(AFTER_WORDS_RE)
  return (end === -1 ? words : words.slice(0, end)).trim()
}
