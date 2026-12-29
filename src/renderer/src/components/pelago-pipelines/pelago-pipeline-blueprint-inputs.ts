// The example inputs of the ready-made templates. They are defined in English; a person gets them in their
// language, also in pipelines an earlier version already created with the English ones.
import type { Translate } from '@/i18n/use-translate'

const EXAMPLES: Readonly<Record<string, string>> = {
  'Weekly Product & Market Developments': 'pelago.pipelines.bpInput.researchTopic',
  'Implement the requested change and ensure unit tests pass.': 'pelago.pipelines.bpInput.codeTask',
  'AI Agent Industry & Product Releases': 'pelago.pipelines.bpInput.briefingTopic',
  'Industry & Competitor Releases': 'pelago.pipelines.bpInput.briefingSourceA',
  'Community & Developer Feedback': 'pelago.pipelines.bpInput.briefingSourceB',
  'Key Metrics & Regression Audit': 'pelago.pipelines.bpInput.auditTopic',
  'Daily Operations & Release Risk Check': 'pelago.pipelines.bpInput.riskTopic',
  'Cross-Team Deliverable Audit': 'pelago.pipelines.bpInput.partnerTopic',
  'Executive Status Brief': 'pelago.pipelines.bpInput.statusTopic',
  'Design and implement the optimal solution with clear trade-offs and tests.':
    'pelago.pipelines.bpInput.raceTask'
}

/** The inputs with untouched examples in the reader's language; everything a person wrote stays. */
export function withReadableExamples<T extends Readonly<Record<string, unknown>> | undefined>(
  inputs: T,
  t: Translate
): T {
  if (!inputs) {
    return inputs
  }
  const next = Object.fromEntries(
    Object.entries(inputs).map(([key, value]) => [
      key,
      typeof value === 'string' && Object.hasOwn(EXAMPLES, value) ? t(EXAMPLES[value]!, value) : value
    ])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: same keys, and a string only ever becomes a string.
  return next as T
}
