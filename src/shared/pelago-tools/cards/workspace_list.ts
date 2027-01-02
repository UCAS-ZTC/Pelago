import type { PelagoToolSharedCard } from '../tool-card-types'

export const WORKSPACE_LIST_SHARED_CARD = {
  name: 'workspace_list',
  command: 'repo list',
  employeeTool: false,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: 'listFiles',
    activityName: 'Workspaces',
    toolWords: {
      key: 'pelago.toolWords.workspaceList',
      defaultValue: 'Look at the workspaces'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
