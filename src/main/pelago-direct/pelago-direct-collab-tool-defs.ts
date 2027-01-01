// Flat 4-dialect-safe JSON Schemas (Anthropic / OpenAI / Responses / Gemini) for Pelago Direct native collaboration tools.
import { mergeOrderedItems, mergeOrderedNames } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  cardIrToolsForGroup,
  cardToolNamesForGroup,
  isPelagoDirectA2aToolName,
  isPelagoDirectDevAndArtifactToolName,
  isPelagoDirectSubordinateToolName,
  type CardToolNameInGroup
} from '../pelago-tools'
import { defaultDirectToolRegistry } from './pelago-direct-tool-registry'
import {
  isPelagoDirectAutomationToolName,
  selectDirectCollabTools
} from './pelago-direct-collab-tool-defs-automation'
export {
  isPelagoDirectA2aToolName,
  isPelagoDirectAutomationToolName,
  isPelagoDirectDevAndArtifactToolName,
  isPelagoDirectSubordinateToolName
}

export const HANDWRITTEN_COLLAB_TOOL_NAMES = [] as const

export type PelagoDirectCollabToolName =
  | CardToolNameInGroup<'collab'>
  | (typeof HANDWRITTEN_COLLAB_TOOL_NAMES)[number]

export const PELAGO_DIRECT_COLLAB_TOOL_NAMES = mergeOrderedNames<PelagoDirectCollabToolName>({
  tableName: 'PELAGO_DIRECT_COLLAB_TOOL_NAMES',
  generated: cardToolNamesForGroup('collab'),
  handwritten: HANDWRITTEN_COLLAB_TOOL_NAMES,
  insertBefore: {
    draft_email: 'company_tool_add',
    company_tool_add: 'workspace_list',
    company_overview: 'workspace_list',
    company_checkup: 'workspace_list'
  }
})

const COLLAB_TOOL_NAME_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_COLLAB_TOOL_NAMES)
const READ_ONLY_COLLAB_TOOLS = defaultDirectToolRegistry.namesByPredicate(
  (d) => d.readOnlyCollab === true
)

export function isPelagoDirectCollabToolName(name: string): name is PelagoDirectCollabToolName {
  return COLLAB_TOOL_NAME_SET.has(name)
}

export function isReadOnlyDirectCollabToolName(name: string): boolean {
  return isPelagoDirectCollabToolName(name) && READ_ONLY_COLLAB_TOOLS.has(name)
}

/** Hand-written native collaboration tools not yet migrated to tool cards (empty: all collab tools are cards). */
export const HANDWRITTEN_COLLAB_TOOLS: readonly ModelFabricIrTool[] = []

export const PELAGO_DIRECT_COLLAB_TOOLS: readonly ModelFabricIrTool[] = mergeOrderedItems({
  tableName: 'PELAGO_DIRECT_COLLAB_TOOLS',
  generated: cardIrToolsForGroup('collab'),
  handwritten: HANDWRITTEN_COLLAB_TOOLS,
  getKey: (tool) => tool.name,
  insertBefore: {
    draft_email: 'workspace_list'
  }
})

/** Selects role- and mode-scoped native collaboration tools for a bot-home or workspace-bound persona session. */
export function selectDirectCollabToolsForSession(
  input: Parameters<typeof selectDirectCollabTools>[1]
): readonly ModelFabricIrTool[] {
  return selectDirectCollabTools(PELAGO_DIRECT_COLLAB_TOOLS, input)
}
