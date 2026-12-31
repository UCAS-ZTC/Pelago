import type { PelagoToolSharedCard } from '../tool-card-types'

export const COMPANY_TOOL_ADD_SHARED_CARD = {
  name: 'company_tool_add',
  command: 'bot company-tool add',
  employeeTool: true,
  approval: {
    kind: 'company_tool',
    askCopy: '{{actor}} asks to add a tool that employees of the company can use',
    effectCopy:
      'It is saved and tried right away. The employees you allow can use it from then on; none of them sees the password or key.'
  },
  display: {
    iconCategory: 'mcpToolCall',
    activityName: 'Company Tool',
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
