import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  describeLatestToolCall,
  HANDWRITTEN_FRIENDLY_BUILTIN_TOOL_NAMES
} from '../../shared/native-chat/tools/native-chat-tool-activity'
import {
  HANDWRITTEN_CATEGORY_BY_ROW_WORD,
  nativeChatToolCategory
} from '../../shared/native-chat/tools/native-chat-tool-icon'
import {
  HANDWRITTEN_LINE_LABEL_TOOLS,
  nativeChatToolLineLabel
} from '../../shared/native-chat/tools/native-chat-tool-line-label'
import {
  mergeOrderedItems,
  mergeOrderedNames,
  mergeOrderedRecord,
  SHARED_APPROVAL_SPECS,
  SHARED_CARD_BROWSER_TOOL_NAMES,
  SHARED_CARD_EMPLOYEE_TOOL_NAMES,
  SHARED_TOOL_CARDS,
  type PelagoToolSharedCard
} from '../../shared/pelago-tools'
import {
  HANDWRITTEN_APPROVAL_ASK_COPY,
  PELAGO_APPROVAL_ASK_COPY,
  pelagoApprovalRequestKind
} from '../../shared/ztc-bots/pelago-approval-request-kind'
import { PELAGO_CONTROLLED_BROWSER_TOOL_NAMES } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import {
  HANDWRITTEN_PELAGO_EMPLOYEE_TOOLS,
  PELAGO_EMPLOYEE_TOOLS
} from '../../shared/ztc-bots/pelago-employee-tool-contract'
import {
  HANDWRITTEN_NATIVE_TOOL_COMMANDS,
  PELAGO_NATIVE_TOOL_COMMANDS
} from '../../shared/ztc-bots/pelago-native-tool-commands'
import {
  describeJournalToolActivity,
  HANDWRITTEN_DELEGATION_SET_TOOLS,
  HANDWRITTEN_DIRECT_DELEGATION_ACTIVITY
} from '../bots/pelago-org/pelago-delegation-tool-activity'
import {
  argsFromFile,
  HANDWRITTEN_ARGS_FROM_FILE_TOOLS
} from '../employee-actions/employee-native-tool-run'
import {
  HANDWRITTEN_CLI_COMMAND_TIERS,
  PELAGO_CLI_COMMAND_TIERS
} from '../pelago-direct/pelago-cli-command-tiers'
import {
  HANDWRITTEN_PROMOTABLE_DIRECT_TOOLS,
  isPromotableDirectTool
} from '../pelago-direct/pelago-direct-background-promotion-format'
import { PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS } from '../pelago-direct/pelago-direct-collab-tool-defs-ops'
import {
  PELAGO_DIRECT_AUTOMATION_TOOL_NAMES,
  PELAGO_DIRECT_AUTOMATION_TOOLS
} from '../pelago-direct/pelago-direct-collab-tool-defs-automation'
import {
  PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES,
  PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS
} from '../pelago-direct/pelago-direct-collab-tool-defs-automation-manage'
import {
  HANDWRITTEN_DEV_AND_ARTIFACT_TOOL_NAMES,
  HANDWRITTEN_DEV_AND_ARTIFACT_TOOLS,
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES,
  PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS
} from '../pelago-direct/pelago-direct-collab-tool-defs-dev'
import {
  HANDWRITTEN_COLLAB_TOOL_NAMES,
  HANDWRITTEN_COLLAB_TOOLS,
  PELAGO_DIRECT_COLLAB_TOOL_NAMES,
  PELAGO_DIRECT_COLLAB_TOOLS
} from '../pelago-direct/pelago-direct-collab-tool-defs'
import {
  buildCompactIrTool,
  classifyCompactToolCategory,
  HANDWRITTEN_COMPACT_CORE_DESCRIPTIONS,
  HANDWRITTEN_COMPACT_CORE_TOOL_NAMES
} from '../pelago-direct/pelago-direct-compact-tool-catalog'
import {
  HANDWRITTEN_DIRECT_TOOL_KEYWORDS,
  matchesDirectToolKeyword
} from '../pelago-direct/pelago-direct-compact-tool-keywords'
import {
  HANDWRITTEN_NO_FUZZY_TOOL_TARGETS,
  HANDWRITTEN_SAFE_TOOL_NAME_ALIASES,
  NO_FUZZY_TOOL_TARGETS,
  resolveDirectToolName,
  SAFE_TOOL_NAME_ALIASES
} from '../pelago-direct/pelago-direct-tool-aliases'
import {
  PELAGO_DIRECT_TOOL_NAMES,
  PELAGO_DIRECT_TOOLS
} from '../pelago-direct/pelago-direct-tool-definitions'
import {
  BUILTIN_DIRECT_TOOL_DESCRIPTORS,
  HANDWRITTEN_DIRECT_TOOL_DESCRIPTORS
} from '../pelago-direct/pelago-direct-tool-descriptors'
import { defaultDirectToolRegistry } from '../pelago-direct/pelago-direct-tool-registry'
import {
  cardCliCommandTierEntries,
  cardToolAliasEntries,
  PELAGO_DIRECT_A2A_TOOL_NAMES,
  PELAGO_DIRECT_A2A_TOOLS,
  PELAGO_DIRECT_APPROVAL_REQUEST_TOOL,
  PELAGO_DIRECT_BROWSER_TOOLS,
  PELAGO_DIRECT_DASHBOARD_CARD_TOOL,
  PELAGO_DIRECT_OFFICE_TOOL_NAMES,
  PELAGO_DIRECT_OFFICE_TOOLS,
  PELAGO_DIRECT_PRESENTATION_TOOL_NAMES,
  PELAGO_DIRECT_PRESENTATION_TOOLS,
  PELAGO_DIRECT_QUESTION_TOOL_NAMES,
  PELAGO_DIRECT_QUESTION_TOOLS,
  PELAGO_DIRECT_RUN_RESULT_TOOL,
  PELAGO_DIRECT_SERVER_TOOL_NAMES,
  PELAGO_DIRECT_SERVER_TOOLS,
  PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES,
  PELAGO_DIRECT_SUBORDINATE_TOOLS,
  PELAGO_DIRECT_TEAMMATE_TOOLS,
  PELAGO_DIRECT_VAULT_TOOL_NAMES,
  PELAGO_DIRECT_VAULT_TOOLS,
  PELAGO_DIRECT_WEB_TOOL_NAMES,
  PELAGO_DIRECT_WEB_TOOLS,
  TOOL_CARDS,
  type PelagoToolCard
} from './index'
import {
  findCardTableOverlapViolations,
  findConflictingApprovalCopyViolations,
  findMissingGeneratedViolations
} from './tool-cards-integrity'

type PelagoToolWordsModule = {
  HANDWRITTEN_PELAGO_TOOL_WORDS: Readonly<Record<string, { key: string; defaultValue: string }>>
  pelagoToolWords: (toolName: string, t: (key: string, fallback: string) => string) => string | null
}

type PelagoApprovalEffectModule = {
  HANDWRITTEN_APPROVAL_EFFECT_COPY: Readonly<Record<string, string>>
  APPROVAL_EFFECT_COPY: Readonly<Record<string, string>>
}

const CARD_NAMES = TOOL_CARDS.map((card) => card.name)
const SHARED_DIR = path.resolve(import.meta.dirname, '../../shared/pelago-tools')
const MAIN_CARDS_DIR = path.resolve(import.meta.dirname, 'cards')

function listTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...listTsFiles(full))
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      out.push(full)
    }
  }
  return out
}

function readCatalogToolWords(locale: 'en' | 'zh' | 'zh-Hant'): Record<string, string> {
  const p = path.resolve(import.meta.dirname, `../../shared/i18n/pelago-${locale}.json`)
  const parsed = JSON.parse(readFileSync(p, 'utf8')) as {
    pelago: { toolWords: Record<string, string> }
  }
  return parsed.pelago.toolWords
}

describe('tool cards integrity: zero overlap and complete generation', () => {
  it('keeps SHARED_TOOL_CARDS and TOOL_CARDS aligned in names and order', () => {
    expect(SHARED_TOOL_CARDS.map((card) => card.name)).toEqual(CARD_NAMES)
    expect(CARD_NAMES).toEqual([
      'read_file',
      'create_document',
      'edit_document',
      'create_spreadsheet',
      'edit_spreadsheet',
      'generate_presentation',
      'edit_presentation',
      'verify_presentation',
      'undo_file_change',
      'draft_email',
      'web_search',
      'web_fetch',
      'browser_open',
      'browser_snapshot',
      'browser_click',
      'browser_type',
      'browser_scroll',
      'browser_screenshot',
      'resolve_reference',
      'vault_list_credentials',
      'vault_http_request',
      'server_run',
      'server_copy',
      'delegation_dispatch',
      'delegation_report',
      'delegation_escalate',
      'delegation_action',
      'delegation_list',
      'delegation_ask',
      'delegation_answer',
      'delegation_progress',
      'approval_decide',
      'approval_request',
      'company_tool_add',
      'company_overview',
      'teammate_send',
      'teammate_reply',
      'dashboard_card_upsert',
      'shared_memory_read',
      'shared_memory_write',
      'im_send_file',
      'workspace_list',
      'artifact_inspect',
      'a2a_list_peers',
      'a2a_delegate',
      'subordinate_inspect',
      'subordinate_write',
      'governance_matrix',
      'run_result',
      'run_history',
      'automation_emergency_stop'
    ])
  })

  it('treats JavaScript Object.prototype property names as unknown tools in every plain-object lookup', async () => {
    const { pelagoToolWords } = await vi.importActual<PelagoToolWordsModule>(
      '../../renderer/src/components/native-chat/tools/runs/pelago-tool-words'
    )
    for (const tricky of ['constructor', 'toString', 'valueOf', '__proto__']) {
      expect(pelagoToolWords(tricky, (_key, fallback) => fallback)).toBeNull()
      expect(nativeChatToolCategory(tricky)).toBeNull()
      expect(
        nativeChatToolLineLabel({
          type: 'tool-call',
          name: 'im_send_file',
          input: { path: 'report.pdf', channel: tricky },
          state: 'completed'
        }).target
      ).toBe('report.pdf \u2192 IM')
      expect(
        pelagoApprovalRequestKind({
          // oxlint-disable-next-line typescript/consistent-type-assertions -- intentionally testing untrusted runtime action string.
          action: tricky as never
        })
      ).toBe('org_change')
      expect(
        describeLatestToolCall({ type: 'tool-call', name: tricky, input: undefined, state: 'running' })
      ).toBe(tricky)
      expect(
        describeJournalToolActivity(
          { kind: 'tool-call', name: tricky, input: {}, state: 'running', observedAt: 1 },
          'en'
        )
      ).toBe(`Using ${tricky}`)
      expect(
        buildCompactIrTool({
          name: tricky,
          description: 'Custom description.',
          inputSchema: { type: 'object', properties: {} }
        }).description
      ).toBe('Custom description.')
      expect(matchesDirectToolKeyword(tricky, 'word')).toBe(false)
      expect(resolveDirectToolName(tricky, [{ name: 'read_file' }])).toBeNull()
    }
    expect(
      mergeOrderedNames({
        tableName: 'PROTO_SAFE_TEST',
        generated: ['constructor'],
        handwritten: ['alpha'],
        insertBefore: {}
      })
    ).toEqual(['alpha', 'constructor'])
  })

  it('has zero overlap between tool cards and every hand-written table', async () => {
    const toolWordsPath = '../../renderer/src/components/native-chat/tools/runs/pelago-tool-words'
    const approvalEffectPath =
      '../../renderer/src/components/pelago-org/pelago-approval-effect-copy'
    const { HANDWRITTEN_PELAGO_TOOL_WORDS } =
      await vi.importActual<PelagoToolWordsModule>(toolWordsPath)
    const { HANDWRITTEN_APPROVAL_EFFECT_COPY } =
      await vi.importActual<PelagoApprovalEffectModule>(approvalEffectPath)

    const cardAliases = cardToolAliasEntries().map(([alias]) => alias)
    const cardCliCommands = cardCliCommandTierEntries().map(([cmd]) => cmd)
    const cardApprovalKinds = SHARED_TOOL_CARDS.flatMap((card) =>
      card.approval ? [card.approval.kind] : []
    )

    const checks: readonly [string, readonly string[], readonly string[]][] = [
      ['HANDWRITTEN_COLLAB_TOOL_NAMES', CARD_NAMES, HANDWRITTEN_COLLAB_TOOL_NAMES],
      ['HANDWRITTEN_COLLAB_TOOLS', CARD_NAMES, HANDWRITTEN_COLLAB_TOOLS.map((t) => t.name)],
      [
        'PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS',
        CARD_NAMES,
        PELAGO_DIRECT_PIPELINE_AND_MEMORY_TOOLS.map((t) => t.name)
      ],
      [
        'HANDWRITTEN_DEV_AND_ARTIFACT_TOOL_NAMES',
        CARD_NAMES,
        HANDWRITTEN_DEV_AND_ARTIFACT_TOOL_NAMES
      ],
      [
        'HANDWRITTEN_DEV_AND_ARTIFACT_TOOLS',
        CARD_NAMES,
        HANDWRITTEN_DEV_AND_ARTIFACT_TOOLS.map((t) => t.name)
      ],
      [
        'PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES',
        CARD_NAMES,
        PELAGO_DIRECT_AUTOMATION_MANAGE_TOOL_NAMES
      ],
      [
        'PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS',
        CARD_NAMES,
        PELAGO_DIRECT_AUTOMATION_MANAGE_TOOLS.map((t) => t.name)
      ],
      ['HANDWRITTEN_COMPACT_CORE_TOOL_NAMES', CARD_NAMES, HANDWRITTEN_COMPACT_CORE_TOOL_NAMES],
      [
        'HANDWRITTEN_COMPACT_CORE_DESCRIPTIONS',
        CARD_NAMES,
        Object.keys(HANDWRITTEN_COMPACT_CORE_DESCRIPTIONS)
      ],
      [
        'HANDWRITTEN_DIRECT_TOOL_KEYWORDS',
        CARD_NAMES,
        Object.keys(HANDWRITTEN_DIRECT_TOOL_KEYWORDS)
      ],
      [
        'HANDWRITTEN_DIRECT_TOOL_DESCRIPTORS',
        CARD_NAMES,
        HANDWRITTEN_DIRECT_TOOL_DESCRIPTORS.map((d) => d.name)
      ],
      ['HANDWRITTEN_NO_FUZZY_TOOL_TARGETS', CARD_NAMES, HANDWRITTEN_NO_FUZZY_TOOL_TARGETS],
      [
        'HANDWRITTEN_SAFE_TOOL_NAME_ALIASES',
        cardAliases,
        Object.keys(HANDWRITTEN_SAFE_TOOL_NAME_ALIASES)
      ],
      [
        'HANDWRITTEN_NATIVE_TOOL_COMMANDS',
        CARD_NAMES,
        Object.keys(HANDWRITTEN_NATIVE_TOOL_COMMANDS)
      ],
      ['HANDWRITTEN_CLI_COMMAND_TIERS', cardCliCommands, Object.keys(HANDWRITTEN_CLI_COMMAND_TIERS)],
      [
        'HANDWRITTEN_CATEGORY_BY_ROW_WORD',
        CARD_NAMES,
        HANDWRITTEN_CATEGORY_BY_ROW_WORD.map(([word]) => word)
      ],
      [
        'HANDWRITTEN_FRIENDLY_BUILTIN_TOOL_NAMES',
        CARD_NAMES,
        Object.keys(HANDWRITTEN_FRIENDLY_BUILTIN_TOOL_NAMES)
      ],
      ['HANDWRITTEN_LINE_LABEL_TOOLS', CARD_NAMES, HANDWRITTEN_LINE_LABEL_TOOLS],
      ['HANDWRITTEN_PELAGO_TOOL_WORDS', CARD_NAMES, Object.keys(HANDWRITTEN_PELAGO_TOOL_WORDS)],
      [
        'HANDWRITTEN_DIRECT_DELEGATION_ACTIVITY',
        CARD_NAMES,
        Object.keys(HANDWRITTEN_DIRECT_DELEGATION_ACTIVITY)
      ],
      ['HANDWRITTEN_DELEGATION_SET_TOOLS', CARD_NAMES, HANDWRITTEN_DELEGATION_SET_TOOLS],
      ['HANDWRITTEN_PROMOTABLE_DIRECT_TOOLS', CARD_NAMES, HANDWRITTEN_PROMOTABLE_DIRECT_TOOLS],
      ['HANDWRITTEN_APPROVAL_ASK_COPY', cardApprovalKinds, Object.keys(HANDWRITTEN_APPROVAL_ASK_COPY)],
      [
        'HANDWRITTEN_APPROVAL_EFFECT_COPY',
        cardApprovalKinds,
        Object.keys(HANDWRITTEN_APPROVAL_EFFECT_COPY)
      ],
      ['HANDWRITTEN_ARGS_FROM_FILE_TOOLS', CARD_NAMES, HANDWRITTEN_ARGS_FROM_FILE_TOOLS],
      ['HANDWRITTEN_PELAGO_EMPLOYEE_TOOLS', CARD_NAMES, HANDWRITTEN_PELAGO_EMPLOYEE_TOOLS]
    ]

    const violations = checks.flatMap(([tableName, cardKeys, handwrittenKeys]) =>
      findCardTableOverlapViolations(tableName, cardKeys, handwrittenKeys)
    )
    expect(violations).toEqual([])
  })

  it('generates every card into every table that applies to it', async () => {
    const toolWordsPath = '../../renderer/src/components/native-chat/tools/runs/pelago-tool-words'
    const approvalEffectPath =
      '../../renderer/src/components/pelago-org/pelago-approval-effect-copy'
    const { pelagoToolWords } = await vi.importActual<PelagoToolWordsModule>(toolWordsPath)
    const { APPROVAL_EFFECT_COPY } =
      await vi.importActual<PelagoApprovalEffectModule>(approvalEffectPath)

    const allModelToolNames = [
      ...PELAGO_DIRECT_TOOLS,
      ...PELAGO_DIRECT_OFFICE_TOOLS,
      ...PELAGO_DIRECT_PRESENTATION_TOOLS,
      ...PELAGO_DIRECT_WEB_TOOLS,
      ...PELAGO_DIRECT_BROWSER_TOOLS,
      ...PELAGO_DIRECT_SERVER_TOOLS,
      ...PELAGO_DIRECT_VAULT_TOOLS,
      ...PELAGO_DIRECT_COLLAB_TOOLS
    ].map((t) => t.name)
    const allGroupNameLists = [
      ...PELAGO_DIRECT_TOOL_NAMES,
      ...PELAGO_DIRECT_OFFICE_TOOL_NAMES,
      ...PELAGO_DIRECT_PRESENTATION_TOOL_NAMES,
      ...PELAGO_DIRECT_WEB_TOOL_NAMES,
      ...PELAGO_CONTROLLED_BROWSER_TOOL_NAMES,
      ...PELAGO_DIRECT_SERVER_TOOL_NAMES,
      ...PELAGO_DIRECT_VAULT_TOOL_NAMES,
      ...PELAGO_DIRECT_COLLAB_TOOL_NAMES
    ]

    const violations: string[] = [
      ...findMissingGeneratedViolations('MODEL_TOOL_DEFINITIONS', CARD_NAMES, allModelToolNames),
      ...findMissingGeneratedViolations('MODEL_TOOL_NAMES', CARD_NAMES, allGroupNameLists),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_TOOL_NAMES',
        TOOL_CARDS.filter((c) => c.group !== 'collab').map((c) => c.name),
        PELAGO_DIRECT_TOOL_NAMES
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_A2A_TOOLS',
        PELAGO_DIRECT_A2A_TOOL_NAMES,
        PELAGO_DIRECT_A2A_TOOLS.map((t) => t.name)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_APPROVAL_REQUEST_TOOL',
        ['approval_request'],
        [PELAGO_DIRECT_APPROVAL_REQUEST_TOOL.name]
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_QUESTION_TOOLS',
        PELAGO_DIRECT_QUESTION_TOOL_NAMES,
        PELAGO_DIRECT_QUESTION_TOOLS.map((t) => t.name)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_TEAMMATE_TOOLS',
        ['teammate_send', 'teammate_reply'],
        PELAGO_DIRECT_TEAMMATE_TOOLS.map((t) => t.name)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_SUBORDINATE_TOOLS',
        PELAGO_DIRECT_SUBORDINATE_TOOL_NAMES,
        PELAGO_DIRECT_SUBORDINATE_TOOLS.map((t) => t.name)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_DASHBOARD_CARD_TOOL',
        ['dashboard_card_upsert'],
        [PELAGO_DIRECT_DASHBOARD_CARD_TOOL.name]
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_RUN_RESULT_TOOL',
        ['run_result'],
        [PELAGO_DIRECT_RUN_RESULT_TOOL.name]
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS',
        PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOL_NAMES,
        PELAGO_DIRECT_DEV_AND_ARTIFACT_TOOLS.map((t) => t.name)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_AUTOMATION_TOOLS',
        PELAGO_DIRECT_AUTOMATION_TOOL_NAMES,
        PELAGO_DIRECT_AUTOMATION_TOOLS.map((t) => t.name)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_SERVER_TOOLS',
        TOOL_CARDS.filter((c) => c.group === 'server').map((c) => c.name),
        PELAGO_DIRECT_SERVER_TOOLS.map((t) => t.name)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_DIRECT_VAULT_TOOLS',
        TOOL_CARDS.filter((c) => c.group === 'vault' || c.group === 'server').map((c) => c.name),
        PELAGO_DIRECT_VAULT_TOOLS.map((t) => t.name)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_CONTROLLED_BROWSER_TOOL_NAMES',
        SHARED_CARD_BROWSER_TOOL_NAMES,
        PELAGO_CONTROLLED_BROWSER_TOOL_NAMES
      ),
      ...findMissingGeneratedViolations(
        'BUILTIN_DIRECT_TOOL_DESCRIPTORS',
        CARD_NAMES,
        BUILTIN_DIRECT_TOOL_DESCRIPTORS.map((d) => d.name)
      ),
      ...findMissingGeneratedViolations(
        'DirectToolRegistry',
        CARD_NAMES,
        defaultDirectToolRegistry.list().map((d) => d.name)
      ),
      ...findMissingGeneratedViolations(
        'NO_FUZZY_TOOL_TARGETS',
        TOOL_CARDS.filter((c) => c.aliases.noFuzzyTarget).map((c) => c.name),
        [...NO_FUZZY_TOOL_TARGETS]
      ),
      ...findMissingGeneratedViolations(
        'SAFE_TOOL_NAME_ALIASES',
        cardToolAliasEntries().map(([alias]) => alias),
        Object.keys(SAFE_TOOL_NAME_ALIASES)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_NATIVE_TOOL_COMMANDS',
        TOOL_CARDS.filter((c) => c.command !== null).map((c) => c.name),
        Object.keys(PELAGO_NATIVE_TOOL_COMMANDS)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_CLI_COMMAND_TIERS',
        cardCliCommandTierEntries().map(([cmd]) => cmd),
        Object.keys(PELAGO_CLI_COMMAND_TIERS)
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_EMPLOYEE_TOOLS',
        SHARED_CARD_EMPLOYEE_TOOL_NAMES,
        PELAGO_EMPLOYEE_TOOLS
      ),
      ...findMissingGeneratedViolations(
        'PELAGO_APPROVAL_ASK_COPY',
        SHARED_TOOL_CARDS.flatMap((c) => (c.approval ? [c.approval.kind] : [])),
        Object.keys(PELAGO_APPROVAL_ASK_COPY)
      ),
      ...findMissingGeneratedViolations(
        'APPROVAL_EFFECT_COPY',
        SHARED_TOOL_CARDS.flatMap((c) => (c.approval ? [c.approval.kind] : [])),
        Object.keys(APPROVAL_EFFECT_COPY)
      ),
      ...findConflictingApprovalCopyViolations(SHARED_TOOL_CARDS)
    ]

    const enWords = readCatalogToolWords('en')
    const zhWords = readCatalogToolWords('zh')
    const zhHantWords = readCatalogToolWords('zh-Hant')

    for (const card of TOOL_CARDS) {
      if (card.command !== null) {
        expect(card.cliTier, `cliTier missing for "${card.name}"`).not.toBeNull()
      }
      expect(classifyCompactToolCategory(card.name), `compactCategory "${card.name}"`).toBe(
        card.descriptor.compactCategory
      )
      if (card.model.compactDescription !== null) {
        const compact = buildCompactIrTool({
          name: card.name,
          description: card.model.description,
          inputSchema: card.model.inputSchema
        })
        expect(compact.description, `COMPACT_CORE_DESCRIPTIONS "${card.name}"`).toBe(
          card.model.compactDescription
        )
      }
      for (const kw of card.model.searchKeywords) {
        expect(matchesDirectToolKeyword(card.name, kw), `KEYWORDS_BY_TOOL "${card.name}" (${kw})`).toBe(
          true
        )
      }
      expect(nativeChatToolCategory(card.name), `CATEGORY_BY_ROW_WORD "${card.name}"`).toBe(
        card.display.iconCategory
      )
      expect(isPromotableDirectTool(card.name), `PROMOTABLE_DIRECT_TOOLS "${card.name}"`).toBe(
        card.backgroundPromotion.promotable
      )
      if (card.display.activityName !== null) {
        expect(
          describeLatestToolCall({ type: 'tool-call', name: card.name, input: undefined, state: 'running' }),
          `FRIENDLY_BUILTIN_TOOL_NAMES "${card.name}"`
        ).toBe(card.display.activityName)
      }
      if (card.display.toolWords !== null) {
        expect(card.toolWordsTranslations, `toolWordsTranslations "${card.name}"`).not.toBeNull()
        const resolved = pelagoToolWords(card.name, (_k, fallback) => fallback)
        expect(resolved, `pelagoToolWords "${card.name}"`).toBe(card.display.toolWords.defaultValue)
        const shortKey = card.display.toolWords.key.replace('pelago.toolWords.', '')
        expect(enWords[shortKey], `en catalog "${card.name}"`).toBe(card.toolWordsTranslations?.en)
        expect(zhWords[shortKey], `zh catalog "${card.name}"`).toBe(card.toolWordsTranslations?.zh)
        expect(zhHantWords[shortKey], `zh-Hant catalog "${card.name}"`).toBe(
          card.toolWordsTranslations?.['zh-Hant']
        )
      }
      if (card.delegationActivity !== null) {
        const phrase = describeJournalToolActivity(
          { kind: 'tool-call', name: card.name, input: {}, state: 'running', observedAt: 1 },
          'en'
        )
        expect(phrase, `delegationActivity "${card.name}"`).not.toBe(`Using ${card.name}`)
      }
      if (card.display.lineLabel.kind === 'server_command') {
        const line = nativeChatToolLineLabel({
          type: 'tool-call',
          name: card.name,
          input: { server: 'box', command: 'uptime' },
          state: 'completed'
        })
        expect(line.target, `lineLabel "${card.name}"`).toBe('box: uptime')
      }
      if (card.display.lineLabel.kind === 'server_copy') {
        const line = nativeChatToolLineLabel({
          type: 'tool-call',
          name: card.name,
          input: { server: 'box', from: 'a.csv', to: '/srv/a.csv' },
          state: 'completed'
        })
        expect(line.target, `lineLabel "${card.name}"`).toBe('box: a.csv \u2192 /srv/a.csv')
      }
      if (card.display.lineLabel.kind === 'basename_channel') {
        const line = nativeChatToolLineLabel({
          type: 'tool-call',
          name: card.name,
          input: { path: 'out/report.pdf', channel: 'feishu' },
          state: 'completed'
        })
        expect(line.target, `lineLabel "${card.name}"`).toBe('report.pdf \u2192 Feishu')
      }
      if (card.display.lineLabel.kind === 'peer_skill') {
        const line = nativeChatToolLineLabel({
          type: 'tool-call',
          name: card.name,
          input: { peer_id: 'partner-1', skill_id: 'summarize' },
          state: 'completed'
        })
        expect(line.target, `lineLabel "${card.name}"`).toBe('A2A \u00b7 partner-1 (summarize)')
      }
      if (card.display.lineLabel.kind === 'static_target') {
        const line = nativeChatToolLineLabel({
          type: 'tool-call',
          name: card.name,
          input: {},
          state: 'completed'
        })
        expect(line.target, `lineLabel "${card.name}"`).toBe(card.display.lineLabel.target)
      }
      if (card.employeeTool && card.fromFile !== null) {
        const sample =
          card.fromFile.kind === 'json_object' ||
          card.fromFile.kind === 'json_array_or_field' ||
          card.fromFile.kind === 'json_object_or_wrap'
            ? '{"ok":true}'
            : 'sample text'
        expect(() =>
          argsFromFile(card.name as (typeof PELAGO_EMPLOYEE_TOOLS)[number], sample)
        ).not.toThrow()
      }
    }

    expect(violations).toEqual([])
    expect(HANDWRITTEN_PELAGO_EMPLOYEE_TOOLS).toEqual([])
    expect(HANDWRITTEN_ARGS_FROM_FILE_TOOLS).toEqual([])
    expect(new Set(PELAGO_DIRECT_TOOL_NAMES).size).toBe(PELAGO_DIRECT_TOOL_NAMES.length)
  })

  it('fails with tool name and table name on overlap, missing entry, or conflicting shared approval copy', () => {
    const overlap = findCardTableOverlapViolations(
      'BUILTIN_DIRECT_TOOL_DESCRIPTORS',
      ['web_search'],
      ['web_search', 'web_fetch']
    )
    expect(overlap).toHaveLength(1)
    expect(overlap[0]).toContain('web_search')
    expect(overlap[0]).toContain('BUILTIN_DIRECT_TOOL_DESCRIPTORS')

    const missing = findMissingGeneratedViolations(
      'PELAGO_NATIVE_TOOL_COMMANDS',
      ['web_search', 'server_run'],
      ['web_search']
    )
    expect(missing).toHaveLength(1)
    expect(missing[0]).toContain('server_run')
    expect(missing[0]).toContain('PELAGO_NATIVE_TOOL_COMMANDS')

    const conflictAsk = findConflictingApprovalCopyViolations([
      { name: 'create_document', approval: SHARED_APPROVAL_SPECS.file_write },
      {
        name: 'edit_document',
        approval: { ...SHARED_APPROVAL_SPECS.file_write, askCopy: 'Different ask copy' }
      }
    ])
    expect(conflictAsk).toHaveLength(1)
    expect(conflictAsk[0]).toContain('file_write')
    expect(conflictAsk[0]).toContain('create_document')
    expect(conflictAsk[0]).toContain('edit_document')

    const conflictEffect = findConflictingApprovalCopyViolations([
      { name: 'browser_click', approval: SHARED_APPROVAL_SPECS.browser_action },
      {
        name: 'browser_type',
        approval: { ...SHARED_APPROVAL_SPECS.browser_action, effectCopy: 'Different effect copy' }
      }
    ])
    expect(conflictEffect).toHaveLength(1)
    expect(conflictEffect[0]).toContain('browser_action')
    expect(conflictEffect[0]).toContain('browser_click')
    expect(conflictEffect[0]).toContain('browser_type')

    expect(() =>
      mergeOrderedRecord({
        tableName: 'PELAGO_APPROVAL_ASK_COPY',
        generated: [
          ['file_write', 'A'],
          ['file_write', 'B']
        ],
        handwritten: [],
        allowSharedGeneratedKeys: true
      })
    ).toThrow(/Conflicting.*file_write.*PELAGO_APPROVAL_ASK_COPY/)

    expect(() =>
      mergeOrderedRecord({
        tableName: 'PELAGO_NATIVE_TOOL_COMMANDS',
        generated: [['web_search', 'bot web search']],
        handwritten: [['web_search', 'bot web search']]
      })
    ).toThrow(/web_search.*PELAGO_NATIVE_TOOL_COMMANDS/)

    expect(() =>
      mergeOrderedItems({
        tableName: 'BUILTIN_DIRECT_TOOL_DESCRIPTORS',
        generated: [{ name: 'server_run' }],
        handwritten: [{ name: 'server_run' }],
        getKey: (item) => item.name
      })
    ).toThrow(/server_run.*BUILTIN_DIRECT_TOOL_DESCRIPTORS/)

    expect(() =>
      mergeOrderedNames({
        tableName: 'PELAGO_EMPLOYEE_TOOLS',
        generated: ['create_document'],
        handwritten: ['create_document']
      })
    ).toThrow(/create_document.*PELAGO_EMPLOYEE_TOOLS/)
  })

  it('enforces required card fields at compile time', () => {
    const incompleteShared = {
      name: 'bad_tool',
      command: null,
      employeeTool: false,
      approval: null
      // @ts-expect-error -- missing required `display` field on PelagoToolSharedCard must not compile.
    } satisfies PelagoToolSharedCard

    const incompleteMain = {
      ...SHARED_TOOL_CARDS[0],
      group: 'web' as const,
      model: { description: 'x', compactDescription: null, inputSchema: { type: 'object', properties: {} }, searchKeywords: [] },
      descriptor: { accessKind: 'web' as const, compactCategory: 'core' as const, untrustedOutput: true, managerOnly: false, readOnlyCollab: false },
      aliases: { names: [], noFuzzyTarget: false },
      delegationActivity: null,
      backgroundPromotion: { promotable: false, labelMode: 'default' as const },
      toolWordsTranslations: null
      // @ts-expect-error -- missing required `fromFile` and `cliTier` on PelagoToolCard must not compile.
    } satisfies PelagoToolCard

    expect(incompleteShared.name).toBe('bad_tool')
    expect(incompleteMain.name).toBe('read_file')
  })

  it('keeps src/shared/pelago-tools free of main/electron/zod imports and non-ASCII characters', () => {
    const hasNonAscii = (text: string): boolean => {
      for (let i = 0; i < text.length; i += 1) {
        if (text.charCodeAt(i) > 0x7f) {
          return true
        }
      }
      return false
    }

    for (const file of listTsFiles(SHARED_DIR)) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${file} must not import src/main`).not.toMatch(/from\s+['"][^'"]*\/main\//)
      expect(source, `${file} must not import electron`).not.toMatch(/from\s+['"]electron(?:\/|['"])/)
      expect(source, `${file} must not import zod`).not.toMatch(/from\s+['"]zod['"]/)
      expect(hasNonAscii(source), `${file} must stay ASCII-clean`).toBe(false)
    }
    for (const file of listTsFiles(MAIN_CARDS_DIR)) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${file} must not import electron`).not.toMatch(/from\s+['"]electron(?:\/|['"])/)
      expect(source, `${file} must not runtime-import zod`).not.toMatch(/from\s+['"]zod['"]/)
      expect(hasNonAscii(source), `${file} must stay ASCII-clean`).toBe(false)
    }
  })
})
