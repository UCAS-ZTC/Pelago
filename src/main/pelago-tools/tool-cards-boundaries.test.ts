import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  mergeOrderedItems,
  mergeOrderedNames,
  mergeOrderedRecord,
  SHARED_APPROVAL_SPECS,
  SHARED_TOOL_CARDS,
  type PelagoToolSharedCard
} from '../../shared/pelago-tools'
import type { PelagoToolCard } from './index'
import {
  findCardTableOverlapViolations,
  findConflictingApprovalCopyViolations,
  findMissingGeneratedViolations
} from './tool-cards-integrity'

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

describe('tool cards integrity: guard error messages, compile-time schema, and boundaries', () => {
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

    const conflictAutomation = findConflictingApprovalCopyViolations([
      { name: 'automation_create', approval: SHARED_APPROVAL_SPECS.automation_limits },
      {
        name: 'automation_edit',
        approval: { ...SHARED_APPROVAL_SPECS.automation_limits, askCopy: 'Different limits copy' }
      }
    ])
    expect(conflictAutomation).toHaveLength(1)
    expect(conflictAutomation[0]).toContain('automation_limits')
    expect(conflictAutomation[0]).toContain('automation_create')
    expect(conflictAutomation[0]).toContain('automation_edit')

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
      model: {
        description: 'x',
        compactDescription: null,
        inputSchema: { type: 'object', properties: {} },
        searchKeywords: []
      },
      descriptor: {
        accessKind: 'web' as const,
        compactCategory: 'core' as const,
        untrustedOutput: true,
        managerOnly: false,
        readOnlyCollab: false
      },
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
      expect(source, `${file} must not import electron`).not.toMatch(
        /from\s+['"]electron(?:\/|['"])/
      )
      expect(source, `${file} must not import zod`).not.toMatch(/from\s+['"]zod['"]/)
      expect(hasNonAscii(source), `${file} must stay ASCII-clean`).toBe(false)
    }
    for (const file of listTsFiles(MAIN_CARDS_DIR)) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${file} must not import electron`).not.toMatch(
        /from\s+['"]electron(?:\/|['"])/
      )
      expect(source, `${file} must not runtime-import zod`).not.toMatch(/from\s+['"]zod['"]/)
      expect(hasNonAscii(source), `${file} must stay ASCII-clean`).toBe(false)
    }
  })
})
