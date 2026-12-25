import { afterEach, describe, expect, it, vi } from 'vitest'
import { isCommandGroup } from '../arguments/args'
import {
  cliErrorJsonResponse,
  formatCliError,
  formatOrchestrationErrorLine
} from '../output/cli-error'
import { writeStdoutLine } from '../output/stdout-line'
import { isLastingShotFailure } from '../plugins/dev-watch/plugin-dev-watch-shot'
import { RuntimeClientError, RuntimeRpcFailureError } from '../runtime/connection/types'
import { loadCanonicalGuides } from '../skills/bundled-skill-guide-table'
import { SKILL_HANDLERS } from '../skills/skills'
import { renderSkillGuideMarkdown, SKILL_GUIDE_GET_HANDLER } from '../skills/skill-guide-get'
import { COMMAND_SPECS } from '../specs'
import { buildAgentContext, formatAgentContextSummary } from './agent-context'
import { specPaths } from './command-spec'
import { formatHelp } from './help'
import { KNOWN_CLI_ROOTS } from './known-cli-roots'

const originalCliCommand = process.env.ORCA_CLI_COMMAND

afterEach(() => {
  vi.restoreAllMocks()
  if (originalCliCommand === undefined) {
    delete process.env.ORCA_CLI_COMMAND
  } else {
    process.env.ORCA_CLI_COMMAND = originalCliCommand
  }
})

// Mask technical compatibility tokens before checking for leaked brand/CLI prose.
const TECHNICAL_ALLOWLIST_RE = new RegExp(
  [
    '[A-Za-z][A-Za-z0-9+.-]*:\\/\\/[^\\s`\'"\\)<>]+',
    '~(?:[/\\\\][^\\s`\'",;()\\[\\]<>]+)+',
    '%[A-Za-z0-9_]+%(?:[/\\\\][^\\s`\'",;()\\[\\]<>]+)+',
    '\\b[A-Za-z]:[/\\\\][^\\s`\'",;()\\[\\]<>]+',
    '\\bcom\\.stablyai\\.orca(?:\\.[A-Za-z0-9_-]+)*',
    '\\bORCA_[A-Z0-9_]+\\b',
    '\\bmagpie\\/[^\\s`\'",;()\\[\\]<>]+',
    '@(?:Orca\\b|orca(?:\\/[A-Za-z0-9._-]+)?\\b)',
    '\\bOrcas?\\.(?:exe|app|cmd|log|json|db|dmg)\\b',
    '\\borca\\.[A-Za-z0-9_]+(?:\\.[A-Za-z0-9_]+)*',
    '\\borca\\/[A-Za-z0-9._*-]+(?:\\/[A-Za-z0-9._*-]+)*',
    '\\borca-[A-Za-z0-9_.-]+',
    '\\borcad\\b',
    '\\.orca(?:[/\\\\][^\\s`\'",;()\\[\\]<>]*|-[A-Za-z0-9_.-]+)?'
  ].join('|'),
  'g'
)
const POSIX_ORCA_PATH_RE = /(^|[\s`'"([,=:])(\/[A-Za-z0-9._~@%+-]*(?:\/[A-Za-z0-9._~@%+-]+)*)/g
const BRAND_ORCA_RE =
  /(^|[^A-Za-z0-9_/.:\\@])Orca(s?)(?![A-Za-z0-9_]|(?:\.(?:yaml|exe|app|cmd|log|json|db|dmg)\b))/g
const MODEL_FABRIC_RE = /\bModel Fabric\b/g
const STANDALONE_MAGPIE_RE = /\bMagpie\b/g
const ZH_MODEL_FABRIC_RE = /\u6a21\u578b(?:\u7ec7[\u7f51\u7269]|\u7e54[\u7db2\u7269])/g
const RAW_ORCA_CLI_RE =
  /(^|[^A-Za-z0-9_/.:\\@-])orca[ \t]+(--help|--version|-h|-v|<command>|[a-z][a-z0-9-]*)(?=$|[^A-Za-z0-9_-])/g
const ALWAYS_CLI_FOLLOWERS = new Set(['--help', '--version', '-h', '-v', '<command>'])

function findBrandViolations(label: string, text: string): string[] {
  const masked = text
    .replace(TECHNICAL_ALLOWLIST_RE, ' ')
    .replace(POSIX_ORCA_PATH_RE, (full, prefix: string, pathToken: string) =>
      /[Oo]rca|[Mm]agpie/.test(pathToken) ? `${prefix} ` : full
    )

  const hits: string[] = []
  for (const match of masked.matchAll(BRAND_ORCA_RE)) {
    hits.push(`${label}: BRAND_ORCA -> ${match[0].trim()}`)
  }
  for (const match of masked.matchAll(MODEL_FABRIC_RE)) {
    hits.push(`${label}: MODEL_FABRIC -> ${match[0]}`)
  }
  for (const match of masked.matchAll(STANDALONE_MAGPIE_RE)) {
    hits.push(`${label}: MAGPIE -> ${match[0]}`)
  }
  for (const match of masked.matchAll(ZH_MODEL_FABRIC_RE)) {
    hits.push(`${label}: ZH_MODEL_FABRIC -> ${match[0]}`)
  }
  for (const match of masked.matchAll(RAW_ORCA_CLI_RE)) {
    const follower = match[2] ?? ''
    if (ALWAYS_CLI_FOLLOWERS.has(follower) || KNOWN_CLI_ROOTS.has(follower)) {
      hits.push(`${label}: RAW_ORCA_CLI -> orca ${follower}`)
    }
  }
  return hits
}

function collectAllGroupPrefixes(): string[][] {
  const seen = new Set<string>()
  const groups: string[][] = []
  for (const spec of COMMAND_SPECS) {
    for (const fullPath of specPaths(spec)) {
      for (let depth = 1; depth < fullPath.length; depth += 1) {
        const prefix = fullPath.slice(0, depth)
        const key = prefix.join(' ')
        if (seen.has(key) || !isCommandGroup(COMMAND_SPECS, prefix)) {
          continue
        }
        seen.add(key)
        groups.push(prefix)
      }
    }
  }
  return groups
}

describe('Pelago CLI help, agent-context, and bundled skill guide brand guardrails', () => {
  it.each([
    ['ORCA_CLI_COMMAND unset', undefined],
    ['ORCA_CLI_COMMAND=/usr/local/bin/pelago', '/usr/local/bin/pelago']
  ])(
    'has zero residual Orca / Model Fabric / Magpie / raw orca CLI leaks across all commands and groups (%s)',
    (_label, cliCommandEnv) => {
      if (cliCommandEnv === undefined) {
        delete process.env.ORCA_CLI_COMMAND
      } else {
        process.env.ORCA_CLI_COMMAND = cliCommandEnv
      }

      const violations: string[] = []

      // 1. Root help
      violations.push(...findBrandViolations('help:root', formatHelp(COMMAND_SPECS, [])))

      // 2. Every spec path and alias (500+ commands)
      let commandCount = 0
      for (const spec of COMMAND_SPECS) {
        for (const cmdPath of specPaths(spec)) {
          commandCount += 1
          violations.push(
            ...findBrandViolations(`help:${cmdPath.join(' ')}`, formatHelp(COMMAND_SPECS, cmdPath))
          )
        }
      }
      expect(commandCount).toBeGreaterThan(100)

      // 3. Every group prefix
      const groups = collectAllGroupPrefixes()
      expect(groups.length).toBeGreaterThan(10)
      for (const group of groups) {
        violations.push(
          ...findBrandViolations(`group:${group.join(' ')}`, formatHelp(COMMAND_SPECS, group))
        )
      }

      // 4. Unknown command recovery path
      violations.push(
        ...findBrandViolations('unknown:pipeline', formatHelp(COMMAND_SPECS, ['pipeline']))
      )

      // 5. agent-context summary and full schema
      const schema = buildAgentContext(COMMAND_SPECS)
      violations.push(
        ...findBrandViolations('agent-context:summary', formatAgentContextSummary(schema))
      )
      for (const cmd of schema.commands) {
        violations.push(
          ...findBrandViolations(`agent-context:${cmd.command}:summary`, cmd.summary),
          ...findBrandViolations(`agent-context:${cmd.command}:usage`, cmd.usage),
          ...cmd.examples.flatMap((ex, idx) =>
            findBrandViolations(`agent-context:${cmd.command}:example[${idx}]`, ex)
          ),
          ...cmd.notes.flatMap((note, idx) =>
            findBrandViolations(`agent-context:${cmd.command}:note[${idx}]`, note)
          )
        )
      }

      expect(violations).toEqual([])
    }
  )

  it('sanitizes every bundled skill guide and reference through skills get and preserves technical tokens', async () => {
    delete process.env.ORCA_CLI_COMMAND
    const guides = await loadCanonicalGuides()
    expect(guides.length).toBeGreaterThan(0)

    const violations: string[] = []
    for (const guide of guides) {
      const renderedGuide = renderSkillGuideMarkdown(guide.markdown)
      violations.push(...findBrandViolations(`skill:${guide.name}`, renderedGuide))
      for (const ref of guide.references) {
        const renderedRef = renderSkillGuideMarkdown(ref.markdown)
        violations.push(...findBrandViolations(`skill:${guide.name}:${ref.name}`, renderedRef))
      }

      // Exercise the real `skills get` handler (both text and --json) on each topic.
      const chunks: string[] = []
      const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
        chunks.push(String(chunk))
        return true
      })
      const handler = SKILL_GUIDE_GET_HANDLER['skills get']!
      await handler({
        flags: new Map<string, string | boolean>([['topic', guide.name]]),
        client: {} as never,
        cwd: process.cwd(),
        json: false
      })
      const textOut = chunks.join('')
      violations.push(...findBrandViolations(`skills-get:text:${guide.name}`, textOut))

      chunks.length = 0
      await handler({
        flags: new Map<string, string | boolean>([['topic', guide.name]]),
        client: {} as never,
        cwd: process.cwd(),
        json: true
      })
      const parsed = JSON.parse(chunks.join('')) as { name: string; markdown: string }
      expect(parsed.name).toBe(guide.name)
      violations.push(...findBrandViolations(`skills-get:json:${guide.name}`, parsed.markdown))
      stdoutSpy.mockRestore()
    }

    // Verify plugin-authoring technical tokens remain intact after sanitization.
    const pluginGuide = guides.find((g) => g.name === 'orca-plugin-authoring')
    expect(pluginGuide).toBeDefined()
    const renderedPluginGuide = renderSkillGuideMarkdown(pluginGuide!.markdown)
    expect(renderedPluginGuide).toContain('orca.panels.handle')
    expect(renderedPluginGuide).toContain('orca/testing')
    expect(renderedPluginGuide).toContain('.orca/')
    expect(renderedPluginGuide).toContain('pelago plugin types')

    expect(violations).toEqual([])
  })

  it('sanitizes CLI error boundaries and human stdout while preserving structured JSON and error codes', () => {
    delete process.env.ORCA_CLI_COMMAND
    const err = new RuntimeClientError(
      'runtime_unavailable',
      'Orca could not reach Model Fabric via local Magpie.',
      {
        customKey: 'Orca-Host-Raw',
        nextSteps: ['Run `orca status --json` or check ~/.orca/config.json and Orca.exe']
      }
    )

    const formatted = formatCliError(err)
    expect(formatted).toContain(
      'Pelago could not reach Model Routing Center via Model Routing Center (Local).'
    )
    expect(formatted).toContain('Run `pelago status --json`')
    expect(formatted).toContain('~/.orca/config.json')
    expect(formatted).toContain('Orca.exe')
    expect(formatted).not.toContain('Model Fabric')
    expect(formatted).not.toContain('Magpie')

    expect(
      formatOrchestrationErrorLine(
        'runtime_unavailable',
        'Orca failed on Model Fabric (`orca status`)'
      )
    ).toBe(
      'error: runtime_unavailable: Pelago failed on Model Routing Center (`pelago status`)'
    )

    const jsonResp = cliErrorJsonResponse(err)
    expect(jsonResp.error.code).toBe('runtime_unavailable')
    expect(jsonResp.error.message).toBe(
      'Pelago could not reach Model Routing Center via Model Routing Center (Local).'
    )
    const data = jsonResp.error.data as { customKey: string; nextSteps: string[] }
    expect(data.customKey).toBe('Orca-Host-Raw')
    expect(data.nextSteps).toEqual([
      'Run `pelago status --json` or check ~/.orca/config.json and Orca.exe'
    ])

    const rpcErr = new RuntimeRpcFailureError({
      id: 'req-1',
      ok: false,
      error: {
        code: 'invalid_argument',
        message: 'Orca rejected Model Fabric provider.',
        data: { nextSteps: ['Run `orca bot model catalog`'] }
      },
      _meta: { runtimeId: 'rt-1' }
    })
    const rpcJson = cliErrorJsonResponse(rpcErr)
    expect(rpcJson.error.code).toBe('invalid_argument')
    expect(rpcJson.error.message).toBe('Pelago rejected Model Routing Center provider.')
    expect((rpcJson.error.data as { nextSteps: string[] }).nextSteps).toEqual([
      'Run `pelago bot model catalog`'
    ])

    // P0 #1: writeStdoutLine is a pure verbatim writer and must never mutate JSON strings,
    // pasteable release-entry JSON, raw plugin logs, or user-owned names/paths.
    const written: string[] = []
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      written.push(String(chunk))
      return true
    })
    const jsonStringPayload = JSON.stringify('Orca ready')
    const releaseEntryJson = JSON.stringify(
      { name: 'Orca Helper', description: 'Connects Model Fabric and local Magpie' },
      null,
      2
    )
    const rawPluginLog = '2026-01-01T00:00:00.000Z info Orca plugin received Magpie event'
    const userBotLine = "Pinned to Orca Bot's current agent"
    writeStdoutLine(jsonStringPayload)
    writeStdoutLine(releaseEntryJson)
    writeStdoutLine(rawPluginLog)
    writeStdoutLine(userBotLine)
    stdoutSpy.mockRestore()
    expect(written[0]).toBe(`${jsonStringPayload}\n`)
    expect(written[1]).toBe(`${releaseEntryJson}\n`)
    expect(written[2]).toBe(`${rawPluginLog}\n`)
    expect(written[3]).toBe(`${userBotLine}\n`)
  })

  it('sanitizes static skills list descriptions explicitly without mutating writeStdoutLine globally', async () => {
    delete process.env.ORCA_CLI_COMMAND
    const chunks: string[] = []
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      chunks.push(String(chunk))
      return true
    })
    await SKILL_HANDLERS['skills list']!({
      flags: new Map(),
      client: {} as never,
      cwd: process.cwd(),
      json: false
    })
    stdoutSpy.mockRestore()
    const output = chunks.join('')
    expect(output).toContain('orca-cli:')
    expect(findBrandViolations('skills-list', output)).toEqual([])
  })

  it('matches both legacy Orca and sanitized Pelago desktop-only errors in isLastingShotFailure (P1 #2)', () => {
    const rpcFailure = (message: string) =>
      new RuntimeRpcFailureError({
        id: 'shot-1',
        ok: false,
        error: { code: 'runtime_error', message },
        _meta: { runtimeId: 'rt-1' }
      })

    expect(
      isLastingShotFailure(
        rpcFailure('Showing plugin panels is only available in the Orca desktop app')
      )
    ).toBe(true)
    expect(
      isLastingShotFailure(
        rpcFailure('Showing plugin panels is only available in the Pelago desktop app')
      )
    ).toBe(true)
    expect(isLastingShotFailure(rpcFailure('Temporary renderer timeout'))).toBe(false)
  })

  it('only substitutes ORCA placeholders followed by flags, angle tokens, or known CLI roots (P2 #12)', () => {
    delete process.env.ORCA_CLI_COMMAND
    expect(renderSkillGuideMarkdown('ORCA is a tool and ORCA makes sense.')).toBe(
      'ORCA is a tool and ORCA makes sense.'
    )
    expect(renderSkillGuideMarkdown('ORCA_CLI_COMMAND=ORCA status')).toBe(
      'ORCA_CLI_COMMAND=ORCA status'
    )
    expect(
      renderSkillGuideMarkdown(
        'Run `ORCA status --json`, `ORCA --help`, `ORCA <command> --help`, and `ORCA is --what visible --element e1`.'
      )
    ).toBe(
      'Run `pelago status --json`, `pelago --help`, `pelago <command> --help`, and `pelago is --what visible --element e1`.'
    )
  })
})
