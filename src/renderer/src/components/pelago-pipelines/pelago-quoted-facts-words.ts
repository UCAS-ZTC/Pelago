// The list of facts taken from a source is written for the steps after it: "(4/5 grounded)", "[ungrounded: …]",
// "- [kpi] …". For a reader the same list is said in the words of the window.
import type { MessageTranslate } from '../../../../shared/ztc-bots/pelago-message-translate'
import { storedClaimWords } from '../../../../shared/ztc-bots/pelago-pipeline-feedback-words'

const HEADING_RE = /^(.*) \((\d+)\/(\d+) grounded\)$/m
const NOT_FOUND_RE = /^(- (?:\[[^\]\n]*\] )?)\[ungrounded(?:: ([^\]\n]*))?\] ([^\n]*)$/gm

export function quotedFactsWords(text: string, t: MessageTranslate): string {
  if (!HEADING_RE.test(text)) {
    return text
  }
  return text
    .replace(
      HEADING_RE,
      (_line, title: string, found: string, total: string) =>
        `${title} \u00b7 ${t('pelago.pipelines.factsFound', '{{found}} of {{total}} found in the source', { found, total })}`
    )
    .replace(
      NOT_FOUND_RE,
      (_line, start: string, difference: string | undefined, claim: string) =>
        `${start}[${t('pelago.evidence.alignmentUngrounded', 'Not in the source')}] ${difference ? storedClaimWords(t, `${claim} (${difference})`) : claim}`
    )
    .replace(/^- \[[a-z_]+\] /gm, '- ')
}
