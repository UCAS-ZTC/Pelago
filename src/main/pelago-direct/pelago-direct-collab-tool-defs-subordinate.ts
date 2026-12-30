// Flat 4-dialect-safe JSON Schemas for hierarchical subordinate inspect/write and governance matrix tools.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES = [
  'subordinate_inspect',
  'subordinate_write',
  'governance_matrix'
] as const

export type PelagoDirectSubordinateToolName = (typeof PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES)[number]

const SUBORDINATE_TOOL_SET: ReadonlySet<string> = new Set(PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES)

export function isPelagoDirectSubordinateToolName(
  name: string
): name is PelagoDirectSubordinateToolName {
  return SUBORDINATE_TOOL_SET.has(name)
}

export const PELAGO_DIRECT_SUBORDINATE_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'subordinate_inspect',
    description:
      'Directly inspect an authorized subordinate employee profile, SOUL.md (with soulSha256), scrubbed private MEMORY.md / topics, and private skills (strictly denied for peers, superiors, or unrelated departments).',
    inputSchema: {
      type: 'object',
      properties: {
        bot: {
          type: 'string',
          description: 'Subordinate employee name or bot ID.'
        },
        include_memory: {
          type: 'boolean',
          description: 'Include scrubbed private MEMORY.md and memory/*.md topic slugs.'
        },
        include_skills: {
          type: 'boolean',
          description: 'Include list of private skills under skills/.'
        },
        skill: {
          type: 'string',
          description: 'Optional private skill slug to read full skills/<slug>/SKILL.md.'
        },
        topic: {
          type: 'string',
          description: 'Optional private memory topic slug to read memory/<slug>.md.'
        }
      },
      required: ['bot']
    }
  },
  {
    name: 'subordinate_write',
    description:
      'Update a subordinate SOUL.md, one-line roster description, private MEMORY.md/topic, or private SKILL.md. For the Chief of Staff on a direct owner chat turn without external reads (in balanced or autonomous mode), `soul` and `description` apply directly with 1-click audit rollback; otherwise (scheduled/delegated/after external reads, Team Leads, approval mode, or `private_memory`/`private_skill`) the version is staged for founder approval. Supports dry_run preview.',
    inputSchema: {
      type: 'object',
      properties: {
        bot: {
          type: 'string',
          description: 'Subordinate employee name or bot ID.'
        },
        target: {
          type: 'string',
          enum: ['soul', 'description', 'private_memory', 'private_skill'],
          description: 'Target subordinate artifact to stage.'
        },
        mode: {
          type: 'string',
          enum: ['replace', 'append'],
          description: 'Write mode (`replace` default; `append` supported for soul and private_memory).'
        },
        content: {
          type: 'string',
          description: 'Full replacement text or appended content (DLP-checked; secrets rejected).'
        },
        topic: {
          type: 'string',
          description: 'Optional slug for memory/<topic>.md when target is private_memory.'
        },
        skill: {
          type: 'string',
          description: 'Required slug for skills/<skill>/SKILL.md when target is private_skill.'
        },
        reason: {
          type: 'string',
          description: 'Short rationale shown to the founder in the approval queue.'
        },
        dry_run: {
          type: 'boolean',
          description: 'Preview exact diff and predicted governance effect without queueing a proposal.'
        },
        expected_base_sha256: {
          type: 'string',
          description: 'Optional CAS baseSha256 from subordinate_inspect to prevent stale overwrites.'
        }
      },
      required: ['bot', 'target', 'content']
    }
  },
  {
    name: 'governance_matrix',
    description:
      'Inspect the live explainable Pelago governance permission matrix showing whether each action executes directly, stages for approval, requires approval, or is denied.',
    inputSchema: {
      type: 'object',
      properties: {
        bot: {
          type: 'string',
          description: 'Optional subordinate bot name or ID; omit to inspect your own live permissions.'
        }
      }
    }
  }
]
