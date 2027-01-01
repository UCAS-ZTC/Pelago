// The tools of an OpenAI Responses request. Codex hands MCP servers and its own helpers over in groups
// (`namespace`), and takes a call back only when the call names the group; other dialects know no groups.
import {
  isJsonRecord,
  type ModelFabricIrTool,
  type ModelFabricToolGroup
} from './model-fabric-ir-types'

/** The shortest limit any upstream puts on a tool's name. */
const MAX_TOOL_NAME_LENGTH = 64

/** One flat name per tool: an MCP tool says its server, as elsewhere; another only where names collide. */
function flatToolName(
  name: string,
  namespace: string | undefined,
  taken: readonly ModelFabricIrTool[]
): string {
  if (namespace === undefined) {
    return name
  }
  const isTaken = (candidate: string): boolean => taken.some((tool) => tool.name === candidate)
  const joined = `${namespace}__${name}`
  if (joined.length <= MAX_TOOL_NAME_LENGTH && (namespace.startsWith('mcp__') || isTaken(name))) {
    return joined
  }
  if (!isTaken(name)) {
    return name
  }
  for (let n = 2; ; n += 1) {
    const numbered = `${joined.slice(0, MAX_TOOL_NAME_LENGTH - 4)}_${n}`
    if (!isTaken(numbered)) {
      return numbered
    }
  }
}

function pushToolList(
  rawTools: readonly unknown[],
  out: ModelFabricIrTool[],
  namespace?: string
): void {
  for (const item of rawTools) {
    if (!isJsonRecord(item) || typeof item.type !== 'string') {
      continue
    }
    if (item.type === 'namespace' && Array.isArray(item.tools)) {
      pushToolList(item.tools, out, typeof item.name === 'string' ? item.name : namespace)
      continue
    }
    if (item.type === 'function' && typeof item.name === 'string' && item.name) {
      out.push({
        name: flatToolName(item.name, namespace, out),
        ...(namespace === undefined ? {} : { group: { namespace, name: item.name } }),
        kind: 'function',
        ...(typeof item.description === 'string' ? { description: item.description } : {}),
        inputSchema: isJsonRecord(item.parameters)
          ? item.parameters
          : { type: 'object', properties: {} },
        ...(typeof item.strict === 'boolean' ? { strict: item.strict } : {})
      })
    } else if (item.type === 'custom' && typeof item.name === 'string' && item.name) {
      out.push({
        name: flatToolName(item.name, namespace, out),
        ...(namespace === undefined ? {} : { group: { namespace, name: item.name } }),
        kind: 'custom',
        ...(typeof item.description === 'string' ? { description: item.description } : {}),
        inputSchema: {
          type: 'object',
          properties: { input: { type: 'string' } },
          required: ['input']
        },
        ...(isJsonRecord(item.format) ? { customFormat: item.format } : {})
      })
    } else if (item.type === 'web_search' || item.type === 'web_search_preview') {
      out.push({ name: 'web_search', kind: 'builtin', builtinKind: 'web_search', inputSchema: {} })
    } else if (item.type === 'code_interpreter') {
      out.push({
        name: 'code_execution',
        kind: 'builtin',
        builtinKind: 'code_execution',
        inputSchema: {}
      })
    } else if (item.type === 'image_generation') {
      out.push({
        name: 'image_generation',
        kind: 'builtin',
        builtinKind: 'image_generation',
        inputSchema: {}
      })
    } else {
      out.push({ name: item.type, kind: 'builtin', builtinKind: 'other', inputSchema: {} })
    }
  }
}

/** Newer Codex models get their tools as an `additional_tools` input item instead of `tools`. Next to `tools` such an
 *  item is history: the chat ran on such a model before, and nothing answers those tools any more. */
export function readResponsesTools(body: Record<string, unknown>): ModelFabricIrTool[] {
  const tools: ModelFabricIrTool[] = []
  if (Array.isArray(body.tools)) {
    pushToolList(body.tools, tools)
  }
  if (tools.length === 0 && Array.isArray(body.input)) {
    for (const item of body.input) {
      if (isJsonRecord(item) && item.type === 'additional_tools' && Array.isArray(item.tools)) {
        pushToolList(item.tools, tools)
      }
    }
  }
  return tools
}

/** The flat name an earlier call in the conversation goes by in this request. */
export function groupedToolNameOf(
  tools: readonly ModelFabricIrTool[],
  namespace: unknown,
  name: string
): string {
  if (typeof namespace !== 'string') {
    return name
  }
  return (
    tools.find((tool) => tool.group?.namespace === namespace && tool.group.name === name)?.name ??
    name
  )
}

export function collectToolGroups(
  tools: readonly ModelFabricIrTool[]
): ReadonlyMap<string, ModelFabricToolGroup> {
  return new Map(tools.flatMap((tool) => (tool.group ? [[tool.name, tool.group] as const] : [])))
}

/** What a call back to Codex says: the tool's own name, and its group where it has one. */
export function responsesToolCallName(
  name: string,
  groups: ReadonlyMap<string, ModelFabricToolGroup> | undefined
): { name: string; namespace?: string } {
  const group = groups?.get(name)
  return group ? { name: group.name, namespace: group.namespace } : { name }
}
