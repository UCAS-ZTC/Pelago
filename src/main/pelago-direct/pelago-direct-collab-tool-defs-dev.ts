// Coding, Workspace & Verified Artifact flat 4-dialect-safe JSON schemas for Pelago Direct native tools.
import { mergeOrderedItems, mergeOrderedNames } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  PELAGO_DIRECT_ARTIFACT_INSPECT_TOOL,
  PELAGO_DIRECT_WORKSPACE_LIST_TOOL
} from '../pelago-tools'

export const HANDWRITTEN_DEV_AND_ARTIFACT_TOOL_NAMES = [
  'code_task_start',
  'code_branch_inspect'
] as const

export type PelagoDirectDevAndArtifactToolName =
  | 'workspace_list'
  | 'artifact_inspect'
  | (typeof HANDWRITTEN_DEV_AND_ARTIFACT_TOOL_NAMES)[number]

export const PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES =
  mergeOrderedNames<PelagoDirectDevAndArtifactToolName>({
    tableName: 'PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES',
    generated: ['workspace_list', 'artifact_inspect'],
    handwritten: HANDWRITTEN_DEV_AND_ARTIFACT_TOOL_NAMES,
    insertBefore: { workspace_list: 'code_task_start' }
  })

const DEV_AND_ARTIFACT_TOOL_SET: ReadonlySet<string> = new Set(
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES
)

export function isPelagoDirectDevAndArtifactToolName(
  name: string
): name is PelagoDirectDevAndArtifactToolName {
  return DEV_AND_ARTIFACT_TOOL_SET.has(name)
}

/** Hand-written coding tools not yet migrated to tool cards. */
export const HANDWRITTEN_DEV_AND_ARTIFACT_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'code_task_start',
    description:
      'Launch an isolated Git worktree coding worker (`pelago-direct`) on a new child branch of a registered Git repository. Fully supports multi-line Chinese/Unicode specifications without shell escaping. After calling this tool, end your turn; Pelago automatically wakes you when the isolated worker finishes and attaches its branch, diff stats, and check results.',
    inputSchema: {
      type: 'object',
      properties: {
        repo: {
          type: 'string',
          description:
            'Registered Git repository name, ID, or path (discover via `workspace_list` first).'
        },
        spec: {
          type: 'string',
          description:
            'Full multi-line coding specification, acceptance criteria, and test/build verification commands for the isolated worker.'
        },
        title: {
          type: 'string',
          description: 'Optional concise task title shown on the isolated worktree and supervision card (<= 120 chars).'
        },
        base_branch: {
          type: 'string',
          description: 'Optional base branch/ref to branch from (defaults to the repository default branch).'
        },
        branch_name: {
          type: 'string',
          description: 'Optional short worktree/branch name hint.'
        }
      },
      required: ['repo', 'spec']
    }
  },
  {
    name: 'code_branch_inspect',
    description:
      'Inspect an isolated code branch or worker dispatch (status, branch name, base ref, changed files, added/removed lines, verification check results, and optional bounded unified diff preview).',
    inputSchema: {
      type: 'object',
      properties: {
        worktree_id: {
          type: 'string',
          description: 'Optional worktree ID to inspect; omit to inspect the latest isolated branch started by your session.'
        },
        dispatch_id: {
          type: 'string',
          description: 'Optional worker dispatch ID returned by `code_task_start`.'
        },
        include_diff_preview: {
          type: 'boolean',
          description: 'Include a bounded, secret-scrubbed unified diff preview (default false).'
        },
        max_diff_chars: {
          type: 'integer',
          description: 'Maximum characters for the unified diff preview when enabled (default 6000, max 16000).'
        }
      }
    }
  }
]

/** Four flat JSON-schema tools (no oneOf/anyOf/allOf/$ref) for native coding, workspace, and evidence workflows. */
export const PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS: readonly ModelFabricIrTool[] =
  mergeOrderedItems({
    tableName: 'PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS',
    generated: [PELAGO_DIRECT_WORKSPACE_LIST_TOOL, PELAGO_DIRECT_ARTIFACT_INSPECT_TOOL],
    handwritten: HANDWRITTEN_DEV_AND_ARTIFACT_TOOLS,
    getKey: (tool) => tool.name,
    insertBefore: { workspace_list: 'code_task_start' }
  })
