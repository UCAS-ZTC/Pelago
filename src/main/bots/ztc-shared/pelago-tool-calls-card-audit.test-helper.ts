// Card-validity audit helper verifying every backticked tool name in Antigravity/Codex ON prompts has a tool card.
import { expect } from 'vitest'
import { SHARED_TOOL_CARDS } from '../../../shared/pelago-tools'
import { FIND_TOOLS, TOOL_ENTRANCE_TOOLS, USE_TOOL } from '../../../shared/ztc-bots/pelago-tool-entrance'
import { PELAGO_DIRECT_TOOLS } from '../../pelago-direct/pelago-direct-tool-definitions'
import { TOOL_CARDS } from '../../pelago-tools'
import { updatedToolInstructions } from '../../pelago-tools/entrance/tool-entrance-instructions'

function collectAllStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value)
  } else if (Array.isArray(value)) {
    for (const item of value) {
      collectAllStrings(item, out)
    }
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) {
      collectAllStrings(child, out)
    }
  }
  return out
}

function collectSchemaParamTokens(): Set<string> {
  const tokens = new Set<string>([
    'staged_approval',
    'pass_up',
    'dept_head',
    'manage_own_rules',
    'manage_own_soul',
    'fail_fast_cancel',
    'batch_all',
    'private_memory',
    'private_skill',
    'expected_base_sha256',
    'dry_run',
    'include_memory',
    'include_skills',
    'whole_task',
    'new_chat',
    'to_bot',
    'message_id',
    'question_id',
    'proposal_id',
    'delegation_id',
    'batch_id',
    'expected_count',
    'notify_policy',
    'acceptance_criteria',
    'shared_files',
    'deliverable_paths',
    'artifact_ids',
    'base_branch',
    'department_id',
    'card_id'
  ])
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') {
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        visit(item)
      }
      return
    }
    const obj = node as Record<string, unknown>
    if (obj.properties && typeof obj.properties === 'object' && !Array.isArray(obj.properties)) {
      for (const [k, v] of Object.entries(obj.properties as Record<string, unknown>)) {
        tokens.add(k)
        visit(v)
      }
    }
    if (Array.isArray(obj.enum)) {
      for (const val of obj.enum) {
        if (typeof val === 'string') {
          tokens.add(val)
        }
      }
    }
    if (obj.items) {
      visit(obj.items)
    }
  }
  for (const card of TOOL_CARDS) {
    visit(card.model.inputSchema)
  }
  return tokens
}

function extractBacktickedToolCandidates(texts: readonly string[]): string[] {
  const found = new Set<string>()
  const backtickRe = /`([^`\n]+)`/g
  for (const text of texts) {
    for (const match of text.matchAll(backtickRe)) {
      const inner = match[1]?.trim() ?? ''
      if (!inner || inner.startsWith('-')) {
        continue
      }
      const callHead = /^([a-z][a-z0-9_]*)\s*\(/.exec(inner)?.[1]
      if (callHead) {
        found.add(callHead)
        continue
      }
      if (/^[a-z][a-z0-9]*(?:_[a-z0-9*]+)+$/.test(inner)) {
        found.add(inner)
        continue
      }
      if (inner === 'grep') {
        found.add(inner)
      }
    }
  }
  return [...found].toSorted()
}

export function assertOnlyCardedToolsInOnSnapshot(engines: Record<string, unknown>): void {
  const cardedSet = new Set<string>(TOOL_ENTRANCE_TOOLS)
  const sharedCardNames = new Set<string>(SHARED_TOOL_CARDS.map((card) => card.name))
  expect([...cardedSet].toSorted()).toEqual([...sharedCardNames].toSorted())

  const directOnlyTools = new Set<string>([
    ...PELAGO_DIRECT_TOOLS.map((t) => t.name).filter((name) => !cardedSet.has(name)),
    'run_batch_script',
    'enable_tools',
    'write_file',
    'edit_file',
    'delete_file',
    'run_shell',
    'list_files',
    'grep',
    'ask_user_question'
  ])
  const schemaParams = collectSchemaParamTokens()
  const codexOwnTools = new Set<string>(['request_user_input', 'apply_patch'])
  const forbiddenBareTokens = [
    'run_shell',
    'run_batch_script',
    'enable_tools',
    'ask_user_question',
    'list_files',
    'delete_file',
    'edit_file',
    'tool category "files_extra"',
    'tool category "vault"'
  ]

  for (const engine of ['antigravity', 'codex'] as const) {
    const texts = [...collectAllStrings(engines[engine]), updatedToolInstructions()]
    const backticked = extractBacktickedToolCandidates(texts)
    const matchedCarded = new Set<string>()
    for (const token of backticked) {
      expect(directOnlyTools.has(token), `${engine}: forbidden non-carded tool \`${token}\``).toBe(
        false
      )
      if (engine === 'codex' && codexOwnTools.has(token)) {
        continue
      }
      if (schemaParams.has(token) || token === FIND_TOOLS || token === USE_TOOL) {
        continue
      }
      if (token.endsWith('_*')) {
        const prefix = token.slice(0, -1)
        const hasFamily = [...cardedSet].some((name) => name.startsWith(prefix))
        expect(hasFamily, `${engine}: unknown wildcard tool family \`${token}\``).toBe(true)
        continue
      }
      expect(cardedSet.has(token), `${engine}: backticked tool \`${token}\` lacks a tool card`).toBe(
        true
      )
      matchedCarded.add(token)
    }
    expect(matchedCarded.size).toBeGreaterThanOrEqual(40)

    const joined = texts.join('\n')
    for (const forbidden of forbiddenBareTokens) {
      expect(joined, `${engine}: must not contain "${forbidden}"`).not.toContain(forbidden)
    }
  }
}
