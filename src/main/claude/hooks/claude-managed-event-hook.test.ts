import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  getInstalledManagedEventHookForms,
  getManagedEventHook,
  getPosixManagedEventHook
} from './claude-managed-event-hook'
import { CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS } from './claude-hook-decision-script'
import { CLAUDE_HOOK_SETTINGS } from './hook-settings'
import { getWindowsClaudeHookFileStatus, installWindowsClaudeHookFiles } from './windows-hook-files'

const hostPlatform = Object.getOwnPropertyDescriptor(process, 'platform')

describe('Claude PreToolUse hook timeout & Windows blocking gate routing', () => {
  beforeEach(() => Object.defineProperty(process, 'platform', { value: 'darwin' }))
  afterEach(() => hostPlatform && Object.defineProperty(process, 'platform', hostPlatform))

  // Claude refuses the tool call when the entry times out, so it must outlast the script's wait for Orca.
  it('leaves at least 10 s past the POSIX script wait (>= 125s) for Pelago to answer', () => {
    const scriptPath = '/home/u/.orca/agent-hooks/claude-hook.sh'

    expect(CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS).toBeGreaterThanOrEqual(125)
    expect(getManagedEventHook('PreToolUse', scriptPath).timeout).toBeGreaterThanOrEqual(
      CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS + 10
    )
    expect(getPosixManagedEventHook('PreToolUse', scriptPath).timeout).toBeGreaterThanOrEqual(
      CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS + 10
    )
  })

  it('bypasses pass-through orca-agent-hook.exe on Windows PreToolUse & PermissionRequest while keeping exe for non-blocking events (P0-09, P1-16)', () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    const scriptPath = 'C:\\Users\\dev\\.orca\\agent-hooks\\claude-hook.cmd'
    const exePath = 'C:\\Users\\dev\\.orca\\agent-hooks\\orca-agent-hook.exe'

    const preTool = getManagedEventHook('PreToolUse', scriptPath, CLAUDE_HOOK_SETTINGS, exePath, {
      execForm: true
    })
    expect(preTool.command).toContain('claude-hook.cmd')
    expect(preTool.command).not.toContain('orca-agent-hook.exe')
    expect(preTool.timeout).toBeGreaterThanOrEqual(135)

    const permReq = getManagedEventHook(
      'PermissionRequest',
      scriptPath,
      CLAUDE_HOOK_SETTINGS,
      exePath,
      { execForm: true }
    )
    expect(permReq.command).toContain('claude-hook.cmd')
    expect(permReq.command).not.toContain('orca-agent-hook.exe')
    expect(permReq.timeout).toBeGreaterThanOrEqual(130)

    // Non-blocking events keep the fast native exe launcher (direct or via cmd guard args).
    const postTool = getManagedEventHook('PostToolUse', scriptPath, CLAUDE_HOOK_SETTINGS, exePath, {
      execForm: true
    })
    expect(JSON.stringify(postTool)).toContain('orca-agent-hook.exe')
    expect(JSON.stringify(preTool)).not.toContain('orca-agent-hook.exe')

    // Legacy exe registrations on PreToolUse are no longer accepted as valid installed forms.
    const preForms = getInstalledManagedEventHookForms(
      'PreToolUse',
      scriptPath,
      CLAUDE_HOOK_SETTINGS,
      exePath
    )
    expect(preForms).toHaveLength(1)
    expect(preForms[0]?.command).not.toContain('orca-agent-hook.exe')

    // Missing pelago-gate.ps1 marks Windows Claude hook status as partial.
    const dir = mkdtempSync(join(tmpdir(), 'pelago-win-claude-status-'))
    try {
      const entry = join(dir, 'claude-hook.cmd')
      installWindowsClaudeHookFiles(entry, '@echo off\r\n')
      writeFileSync(join(dir, 'orca-agent-hook.exe'), 'stub')
      const baseStatus = {
        agent: 'claude' as const,
        state: 'installed' as const,
        configPath: join(dir, 'settings.json'),
        managedHooksPresent: true,
        detail: null
      }
      expect(getWindowsClaudeHookFileStatus(baseStatus, entry, true).state).toBe('installed')
      rmSync(join(dir, 'pelago-gate.ps1'), { force: true })
      expect(getWindowsClaudeHookFileStatus(baseStatus, entry, true).state).toBe('partial')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
