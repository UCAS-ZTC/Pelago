// Electron-free Windows HKCU Explorer folder context menu manager ("Open with Pelago").
// Strictly writes ONLY HKCU\Software\Classes\Directory\shell\Pelago and
// HKCU\Software\Classes\Directory\Background\shell\Pelago via System32 reg.exe — NEVER HKLM
// and NEVER file associations. Cleaned up automatically by config/nsis/pelago-explorer-context-menu.nsh.
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { runProcess } from '@orca/process-host'
import type { PelagoWindowsExplorerContextMenuStatus } from '../../shared/ztc-bots/pelago-windows-explorer-context-menu-contract'
import { getRegExePath } from './windows-command-paths'

export const PELAGO_EXPLORER_DIRECTORY_KEY = 'HKCU\\Software\\Classes\\Directory\\shell\\Pelago'
export const PELAGO_EXPLORER_BACKGROUND_KEY =
  'HKCU\\Software\\Classes\\Directory\\Background\\shell\\Pelago'

const REG_TIMEOUT_MS = 5_000
const DISALLOWED_CLI_HOSTS = new Set(['node.exe', 'bun.exe', 'deno.exe'])
const UNSAFE_EXE_CHARS_RE = /["\r\n\0]/

// ASCII-safe Unicode escapes keep headless orcad server bundles 100% ASCII-clean.
const LABEL_EN = 'Open with Pelago'
const LABEL_ZH_CN = '\u7528 Pelago \u6253\u5f00'
const LABEL_ZH_TW = '\u4ee5 Pelago \u958b\u555f'

export type WindowsExplorerContextMenuOptions = {
  platform?: NodeJS.Platform
  executablePath?: string
  locale?: string
  env?: NodeJS.ProcessEnv
  runCommand?: typeof runProcess
  verifyExecutableExists?: (exePath: string) => Promise<boolean>
}

export function resolveExplorerContextMenuLabel(locale?: string): string {
  const normalized = (locale ?? '').trim().toLowerCase().replaceAll('_', '-')
  if (
    normalized === 'zh-hant' ||
    normalized.startsWith('zh-hant-') ||
    normalized === 'zh-tw' ||
    normalized === 'zh-hk' ||
    normalized === 'zh-mo'
  ) {
    return LABEL_ZH_TW
  }
  if (normalized === 'zh' || normalized.startsWith('zh-')) {
    return LABEL_ZH_CN
  }
  return LABEL_EN
}

/**
 * Formats the Explorer shell command using trailing `\.` inside quotes so Windows drive roots
 * (`D:\` -> `"D:\\."`) never trigger CommandLineToArgvW quote-escaping while regular folders
 * (`C:\My Folder` -> `"C:\My Folder\."`) resolve identically via `path.win32.normalize`.
 */
export function buildExplorerContextMenuCommand(
  executablePath: string,
  placeholder: '%1' | '%V'
): string {
  return `"${executablePath}" "${placeholder}\\."`
}

async function defaultVerifyExecutableExists(exePath: string): Promise<boolean> {
  try {
    return (await stat(exePath)).isFile()
  } catch {
    return false
  }
}

async function resolveUsableExecutablePath(
  options: WindowsExplorerContextMenuOptions
): Promise<string | null> {
  const rawPath = (options.executablePath ?? process.execPath).trim()
  if (!rawPath || UNSAFE_EXE_CHARS_RE.test(rawPath)) {
    return null
  }
  const base = path.win32.basename(rawPath).toLowerCase()
  if (!base.endsWith('.exe') || DISALLOWED_CLI_HOSTS.has(base)) {
    return null
  }
  const verify = options.verifyExecutableExists ?? defaultVerifyExecutableExists
  return (await verify(rawPath)) ? rawPath : null
}

async function queryRegDefaultValueExists(
  regExe: string,
  keyPath: string,
  runCommand: typeof runProcess
): Promise<{ exists: boolean; unavailable: boolean }> {
  try {
    const result = await runCommand({
      program: regExe,
      args: ['query', keyPath, '/ve'],
      timeoutMs: REG_TIMEOUT_MS
    })
    if (result.code === 0) {
      return { exists: /\bREG_(?:EXPAND_)?SZ\b/i.test(result.stdout), unavailable: false }
    }
    return { exists: false, unavailable: false }
  } catch {
    return { exists: false, unavailable: true }
  }
}

async function writeRegSzValue(
  regExe: string,
  keyPath: string,
  valueName: string | null,
  data: string,
  runCommand: typeof runProcess
): Promise<void> {
  const args =
    valueName === null
      ? ['add', keyPath, '/ve', '/t', 'REG_SZ', '/d', data, '/f']
      : ['add', keyPath, '/v', valueName, '/t', 'REG_SZ', '/d', data, '/f']
  const result = await runCommand({
    program: regExe,
    args,
    timeoutMs: REG_TIMEOUT_MS
  })
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout || `exit ${result.code}`).trim()
    throw new Error(`Failed to update Windows Explorer context menu registry key: ${detail}`)
  }
}

async function deleteRegKeyIfPresent(
  regExe: string,
  keyPath: string,
  runCommand: typeof runProcess
): Promise<void> {
  const probe = await queryRegDefaultValueExists(regExe, keyPath, runCommand)
  if (probe.unavailable) {
    throw new Error('Windows registry utility reg.exe is unavailable.')
  }
  const result = await runCommand({
    program: regExe,
    args: ['delete', keyPath, '/f'],
    timeoutMs: REG_TIMEOUT_MS
  })
  if (result.code !== 0 && probe.exists) {
    const detail = (result.stderr || result.stdout || `exit ${result.code}`).trim()
    throw new Error(`Failed to remove Windows Explorer context menu registry key: ${detail}`)
  }
}

/** Reads whether the per-user HKCU Explorer folder context menu is currently registered. */
export async function getWindowsExplorerContextMenuStatus(
  options: WindowsExplorerContextMenuOptions = {}
): Promise<PelagoWindowsExplorerContextMenuStatus> {
  const platform = options.platform ?? process.platform
  if (platform !== 'win32') {
    return {
      supported: false,
      enabled: false,
      directoryMenuRegistered: false,
      backgroundMenuRegistered: false,
      executablePath: null,
      reason: 'non-windows'
    }
  }
  const executablePath = await resolveUsableExecutablePath(options)
  const regExe = getRegExePath(options.env)
  const runCommand = options.runCommand ?? runProcess
  const [directoryProbe, backgroundProbe] = await Promise.all([
    queryRegDefaultValueExists(regExe, `${PELAGO_EXPLORER_DIRECTORY_KEY}\\command`, runCommand),
    queryRegDefaultValueExists(regExe, `${PELAGO_EXPLORER_BACKGROUND_KEY}\\command`, runCommand)
  ])
  if (directoryProbe.unavailable || backgroundProbe.unavailable) {
    return {
      supported: false,
      enabled: false,
      directoryMenuRegistered: false,
      backgroundMenuRegistered: false,
      executablePath,
      reason: 'registry-unavailable'
    }
  }
  const directoryMenuRegistered = directoryProbe.exists
  const backgroundMenuRegistered = backgroundProbe.exists
  return {
    supported: executablePath !== null,
    enabled: directoryMenuRegistered && backgroundMenuRegistered,
    directoryMenuRegistered,
    backgroundMenuRegistered,
    executablePath,
    ...(executablePath === null ? { reason: 'unpackaged-or-missing-exe' as const } : {})
  }
}

/** Registers or removes the per-user HKCU "Open with Pelago" Explorer folder context menu. */
export async function setWindowsExplorerContextMenuEnabled(
  enabled: boolean,
  options: WindowsExplorerContextMenuOptions = {}
): Promise<PelagoWindowsExplorerContextMenuStatus> {
  const platform = options.platform ?? process.platform
  if (platform !== 'win32') {
    throw new Error('Windows Explorer context menu integration is only available on Windows.')
  }
  const regExe = getRegExePath(options.env)
  const runCommand = options.runCommand ?? runProcess

  if (!enabled) {
    await deleteRegKeyIfPresent(regExe, PELAGO_EXPLORER_DIRECTORY_KEY, runCommand)
    await deleteRegKeyIfPresent(regExe, PELAGO_EXPLORER_BACKGROUND_KEY, runCommand)
    return getWindowsExplorerContextMenuStatus(options)
  }

  const executablePath = await resolveUsableExecutablePath(options)
  if (!executablePath) {
    throw new Error(
      'Cannot register Explorer context menu because the Pelago Windows desktop executable could not be resolved.'
    )
  }
  const label = resolveExplorerContextMenuLabel(options.locale)
  const icon = `${executablePath},0`

  await writeRegSzValue(regExe, PELAGO_EXPLORER_DIRECTORY_KEY, null, label, runCommand)
  await writeRegSzValue(regExe, PELAGO_EXPLORER_DIRECTORY_KEY, 'Icon', icon, runCommand)
  await writeRegSzValue(
    regExe,
    `${PELAGO_EXPLORER_DIRECTORY_KEY}\\command`,
    null,
    buildExplorerContextMenuCommand(executablePath, '%1'),
    runCommand
  )

  await writeRegSzValue(regExe, PELAGO_EXPLORER_BACKGROUND_KEY, null, label, runCommand)
  await writeRegSzValue(regExe, PELAGO_EXPLORER_BACKGROUND_KEY, 'Icon', icon, runCommand)
  await writeRegSzValue(
    regExe,
    `${PELAGO_EXPLORER_BACKGROUND_KEY}\\command`,
    null,
    buildExplorerContextMenuCommand(executablePath, '%V'),
    runCommand
  )

  return getWindowsExplorerContextMenuStatus(options)
}
