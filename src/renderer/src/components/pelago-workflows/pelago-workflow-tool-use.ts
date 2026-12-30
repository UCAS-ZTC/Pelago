// What the steps of a run really called, as the host counted it.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelineNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoWorkflowTool,
  PelagoWorkflowToolUse
} from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { mustUseToolsOf, type MustUseTool } from './pelago-workflow-own-tools'
import { workflowToolWords } from './pelago-workflow-plan-words'

/** What the lines need; the report of a run counts without times and reasons. */
export type CountedTool = Pick<
  PelagoWorkflowToolUse,
  'kind' | 'name' | 'operation' | 'calls' | 'failed'
> & { lastError?: string | null }

function isToolUse(value: unknown): value is PelagoWorkflowToolUse {
  return (
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof value.name === 'string' &&
    'calls' in value &&
    typeof value.calls === 'number'
  )
}

/** Null when the host did not count, which is not the same as a step that called nothing. */
export function toolUsesOfStep(step: { stepExecId: string }): PelagoWorkflowToolUse[] | null {
  return 'toolUses' in step && Array.isArray(step.toolUses) ? step.toolUses.filter(isToolUse) : null
}

/** What a built-in tool is for, in the words of the plan; null for one a reader need not know about. */
function builtInKind(name: string): PelagoWorkflowTool | null {
  if (name.startsWith('web_')) {
    return 'web'
  }
  if (name.startsWith('browser_')) {
    return 'browser'
  }
  if (/^(?:office|docx?|xlsx?|pptx?|document)_|^(?:create_(?:document|spreadsheet)|(?:generate|verify)_presentation)$/.test(name)) {
    return 'documents'
  }
  if (/^(?:run_shell|code_)/.test(name)) {
    return 'programs'
  }
  return /file|^grep$/.test(name) ? 'files' : null
}

export type ToolUseLine = {
  key: string
  name: string
  own: boolean
  kind: PelagoWorkflowToolUse['kind']
  operations: { name: string; calls: number }[]
  calls: number
  failed: number
  lastError: string | null
}

/** One line for each tool, the owner's own first; built-in ones under what they are for. */
export function toolUseLines(uses: readonly CountedTool[], t: Translate): ToolUseLine[] {
  const lines = new Map<string, ToolUseLine>()
  for (const use of uses) {
    const builtIn = use.kind === 'built_in' ? builtInKind(use.name) : null
    if (use.kind === 'built_in' && !builtIn) {
      continue
    }
    const name = builtIn ? workflowToolWords(builtIn, t) : use.name
    const key = `${use.kind}:${name}`
    const line = lines.get(key) ?? {
      key,
      name,
      own: use.kind !== 'built_in',
      kind: use.kind,
      operations: [],
      calls: 0,
      failed: 0,
      lastError: null
    }
    line.calls += use.calls
    // A look that found nothing says nothing about the result; a failed call to the owner's tool does.
    if (line.own) {
      line.failed += use.failed
      line.lastError = use.lastError ?? line.lastError
    }
    if (line.own && use.operation) {
      const known = line.operations.find((entry) => entry.name === use.operation)
      if (known) {
        known.calls += use.calls
      } else {
        line.operations.push({ name: use.operation, calls: use.calls })
      }
    }
    lines.set(key, line)
  }
  return [...lines.values()].toSorted((a, b) => Number(b.own) - Number(a.own))
}

function findNode(node: PelagoPipelineNode, nodeId: string): PelagoPipelineNode | null {
  if (node.id === nodeId) {
    return node
  }
  const inner =
    node.kind === 'sequence'
      ? node.steps
      : node.kind === 'parallel'
        ? node.branches
        : node.kind === 'loop'
          ? node.body
          : node.kind === 'branch'
            ? [...node.thenSteps, ...(node.elseSteps ?? [])]
            : []
  for (const child of inner) {
    const found = findNode(child, nodeId)
    if (found) {
      return found
    }
  }
  return null
}

/** Programs write the name of a tool server in their own way: `my.shop` is `my_shop` in some. */
const plainName = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '_')

/** The own tools a finished step had to use and never used successfully. */
export function toolsNotUsed(
  root: PelagoPipelineNode | null,
  nodeId: string,
  uses: readonly CountedTool[] | null
): MustUseTool[] {
  const node = root && uses ? findNode(root, nodeId) : null
  return node
    ? mustUseToolsOf(node).filter(
        (tool) =>
          !uses?.some(
            (use) =>
              use.kind === tool.kind &&
              use.calls > use.failed &&
              plainName(use.name) === plainName(tool.name) &&
              (tool.operations.length === 0 ||
                tool.operations.some(
                  (operation) => plainName(operation) === plainName(use.operation ?? '')
                ))
          )
      )
    : []
}
