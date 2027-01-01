import type { PelagoToolSharedCard } from '../tool-card-types'

export const CODE_BRANCH_INSPECT_SHARED_CARD = {
  name: 'code_branch_inspect',
  command: 'orchestration worker-show',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: 'fileChange',
    activityName: 'Branch Diff',
    toolWords: {
      key: 'pelago.toolWords.codeBranchInspect',
      defaultValue: 'Look at the changes on a branch'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
