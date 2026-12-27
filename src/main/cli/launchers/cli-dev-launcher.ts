import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { DEV_COMMAND_NAME, DEV_LAUNCHER_DIR } from '../installation/cli-install-constants'
import {
  escapeWindowsBatchValue,
  isAbsoluteForPlatform
} from '../command-paths/cli-install-path-format'
import { quotePosixShellDoubleQuotedApostrophe } from '../../../shared/shell/launch/shell-argument-quoting'

const SAFE_LAUNCHER_COMMAND_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const UNSAFE_WINDOWS_BATCH_CHARS = /[\r\n\0"&|<>^!]/

function assertSafeWindowsBatchPath(value: string, label: string): string {
  if (UNSAFE_WINDOWS_BATCH_CHARS.test(value)) {
    throw new Error(`Unsafe character in ${label} for Windows batch launcher.`)
  }
  return escapeWindowsBatchValue(value).replaceAll('%', '%%')
}

function assertNotSymlinkIfExists(targetPath: string): void {
  try {
    const st = lstatSync(targetPath)
    if (st.isSymbolicLink() || st.isDirectory()) {
      throw new Error(`Refusing to overwrite symlink or directory at ${targetPath}.`)
    }
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err
    }
  }
}

function writeLauncherAtomicSync(
  targetPath: string,
  content: string,
  platform: NodeJS.Platform
): void {
  assertNotSymlinkIfExists(targetPath)
  const tmpPath = `${targetPath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  try {
    writeFileSync(tmpPath, content, {
      encoding: 'utf8',
      flag: 'wx',
      mode: platform === 'win32' ? undefined : 0o755
    })
    if (platform !== 'win32') {
      chmodSync(tmpPath, 0o755)
    }
    renameSync(tmpPath, targetPath)
  } catch (err) {
    try {
      unlinkSync(tmpPath)
    } catch {
      // Ignore cleanup errors.
    }
    throw err
  }
}

const syncedDevLauncherKeys = new Set<string>()

/** Best-effort synchronous dev launcher provisioning so fresh dev profiles always have local `orca-dev`, `orca`, and `pelago` shims on PATH. */
export function ensureDevLauncherSync(args: {
  platform: NodeJS.Platform
  userDataPath: string
  execPath: string
  cliEntryPath: string
  commandName?: string
}): string | null {
  const commandName = args.commandName ?? DEV_COMMAND_NAME
  if (
    !SAFE_LAUNCHER_COMMAND_PATTERN.test(commandName) ||
    !isAbsoluteForPlatform(args.platform, args.execPath) ||
    !isAbsolute(args.cliEntryPath) ||
    !existsSync(args.cliEntryPath)
  ) {
    return null
  }
  const binDir = join(args.userDataPath, ...DEV_LAUNCHER_DIR)
  const launcherPath = join(
    binDir,
    args.platform === 'win32' ? `${commandName}.cmd` : commandName
  )
  const aliases =
    commandName === DEV_COMMAND_NAME
      ? args.platform === 'win32'
        ? ['orca.cmd', 'pelago.cmd']
        : ['orca', 'pelago']
      : []
  const cacheKey = `${args.platform}|${args.userDataPath}|${args.execPath}|${args.cliEntryPath}|${commandName}`
  if (
    syncedDevLauncherKeys.has(cacheKey) &&
    existsSync(launcherPath) &&
    aliases.every((alias) => existsSync(join(binDir, alias)))
  ) {
    return launcherPath
  }
  mkdirSync(binDir, { recursive: true })
  if (lstatSync(binDir).isSymbolicLink()) {
    return null
  }
  const content =
    args.platform === 'win32'
      ? buildWindowsDevLauncher(args.execPath, args.cliEntryPath, args.userDataPath)
      : buildUnixCliLauncher(args.execPath, args.cliEntryPath, args.userDataPath)
  writeLauncherAtomicSync(launcherPath, content, args.platform)
  for (const alias of aliases) {
    writeLauncherAtomicSync(join(binDir, alias), content, args.platform)
  }
  syncedDevLauncherKeys.add(cacheKey)
  return launcherPath
}

export async function ensureDevLauncher(args: {
  platform: NodeJS.Platform
  userDataPath: string
  execPath: string
  cliEntryPath: string
  commandName: string
}): Promise<string | null> {
  if (
    !SAFE_LAUNCHER_COMMAND_PATTERN.test(args.commandName) ||
    !isAbsoluteForPlatform(args.platform, args.execPath) ||
    !isAbsolute(args.cliEntryPath) ||
    !existsSync(args.cliEntryPath)
  ) {
    return null
  }

  const launcherPath = join(
    args.userDataPath,
    ...DEV_LAUNCHER_DIR,
    args.platform === 'win32' ? `${args.commandName}.cmd` : args.commandName
  )
  await mkdir(dirname(launcherPath), { recursive: true })

  // Why: dev builds lack the packaged resources/bin launcher, so generate one in userData to validate the flow.
  const content =
    args.platform === 'win32'
      ? buildWindowsDevLauncher(args.execPath, args.cliEntryPath, args.userDataPath)
      : buildUnixCliLauncher(args.execPath, args.cliEntryPath, args.userDataPath)
  await writeFile(launcherPath, content, {
    encoding: 'utf8',
    mode: args.platform === 'win32' ? undefined : 0o755
  })
  if (args.commandName === DEV_COMMAND_NAME) {
    // Why: dev PTYs and structured child sessions prepend this dir to PATH; expose both `orca` and
    // `pelago` local shims so dev builds never fall through to an older globally installed release.
    const binDir = dirname(launcherPath)
    const aliases = args.platform === 'win32' ? ['orca.cmd', 'pelago.cmd'] : ['orca', 'pelago']
    for (const alias of aliases) {
      await writeFile(join(binDir, alias), content, {
        encoding: 'utf8',
        mode: args.platform === 'win32' ? undefined : 0o755
      })
    }
  }
  return launcherPath
}

export function buildUnixCliLauncher(
  execPathValue: string,
  cliEntryPath: string,
  userDataPath: string,
  runtime: 'electron' | 'node' | 'bun-compiled' = 'electron'
): string {
  if (runtime === 'node' || runtime === 'bun-compiled') {
    const bunModeLine = runtime === 'bun-compiled' ? '\nexport BUN_BE_BUN=1' : ''
    // Prevent BUN_BE_BUN interpreter mode from autoloading cwd bunfig.toml preloads or .env files.
    const bunSecurityFlags = runtime === 'bun-compiled' ? ' --config=/dev/null --no-env-file' : ''
    return `#!/usr/bin/env sh
set -eu
if [ -z "\${ORCA_USER_DATA_PATH:-}" ]; then
  if [ "\${ORCA_STRUCTURED_SESSION:-}" = "1" ]; then
    echo "Refusing to fall back to owner runtime profile from a structured session." >&2
    exit 1
  fi
  export ORCA_USER_DATA_PATH=${quotePosixShellDoubleQuotedApostrophe(userDataPath)}
fi${bunModeLine}
unset BUN_OPTIONS NODE_OPTIONS NODE_REPL_EXTERNAL_MODULE ELECTRON_RUN_AS_NODE
exec ${quotePosixShellDoubleQuotedApostrophe(execPathValue)}${bunSecurityFlags} ${quotePosixShellDoubleQuotedApostrophe(cliEntryPath)} "$@"
`
  }
  return `#!/usr/bin/env bash
set -euo pipefail
ELECTRON=${quotePosixShellDoubleQuotedApostrophe(execPathValue)}
CLI=${quotePosixShellDoubleQuotedApostrophe(cliEntryPath)}
if [ -z "\${ORCA_USER_DATA_PATH:-}" ]; then
  if [ "\${ORCA_STRUCTURED_SESSION:-}" = "1" ]; then
    echo "Refusing to fall back to owner runtime profile from a structured session." >&2
    exit 1
  fi
  export ORCA_USER_DATA_PATH=${quotePosixShellDoubleQuotedApostrophe(userDataPath)}
fi
if [ -z "\${ORCA_APP_EXECUTABLE:-}" ]; then
  export ORCA_APP_EXECUTABLE="$ELECTRON"
  export ORCA_APP_EXECUTABLE_NEEDS_APP_ROOT=1
fi
export ORCA_NODE_OPTIONS="\${NODE_OPTIONS-}"
export ORCA_NODE_REPL_EXTERNAL_MODULE="\${NODE_REPL_EXTERNAL_MODULE-}"
unset NODE_OPTIONS
unset NODE_REPL_EXTERNAL_MODULE
ELECTRON_RUN_AS_NODE=1 exec "$ELECTRON" "$CLI" "$@"
`
}

export function buildWindowsDevLauncher(
  execPathValue: string,
  cliEntryPath: string,
  userDataPath: string
): string {
  // Delayed expansion copies env values without reparsing them, but it also eats `!` and `^` from
  // %*, so the nested setlocal turns it off (keeping the variables) for the line that forwards args.
  const safeExec = assertSafeWindowsBatchPath(execPathValue, 'execPath')
  const safeCli = assertSafeWindowsBatchPath(cliEntryPath, 'cliEntryPath')
  const safeUserData = assertSafeWindowsBatchPath(userDataPath, 'userDataPath')
  return `@echo off
setlocal EnableDelayedExpansion
set "ELECTRON=${safeExec}"
set "CLI=${safeCli}"
if not defined ORCA_USER_DATA_PATH (
  if "!ORCA_STRUCTURED_SESSION!"=="1" (
    echo Refusing to fall back to owner runtime profile from a structured session. 1>&2
    exit /b 1
  )
  set "ORCA_USER_DATA_PATH=${safeUserData}"
)
if not defined ORCA_APP_EXECUTABLE (
  set "ORCA_APP_EXECUTABLE=!ELECTRON!"
  set "ORCA_APP_EXECUTABLE_NEEDS_APP_ROOT=1"
)
set "ORCA_NODE_OPTIONS=!NODE_OPTIONS!"
set "ORCA_NODE_REPL_EXTERNAL_MODULE=!NODE_REPL_EXTERNAL_MODULE!"
set NODE_OPTIONS=
set NODE_REPL_EXTERNAL_MODULE=
set ELECTRON_RUN_AS_NODE=1
setlocal DisableDelayedExpansion
"%ELECTRON%" "%CLI%" %*
`
}

export function buildWindowsForwarder(launcherPath: string): string {
  return `@echo off
setlocal
set "ORCA_LAUNCHER=${escapeWindowsBatchValue(launcherPath)}"
"%ORCA_LAUNCHER%" %*
`
}

export function extractManagedUnixLauncherTarget(content: string): string | null {
  if (
    !content.includes('ELECTRON_RUN_AS_NODE=1') ||
    !content.includes('ORCA_NODE_OPTIONS') ||
    !content.includes('NODE_REPL_EXTERNAL_MODULE')
  ) {
    return null
  }

  const cliPath = extractShellAssignment(content, 'CLI')
  if (!cliPath) {
    return null
  }

  // Why: only Orca's compiled CLI entrypoints count as managed; arbitrary Electron-launching scripts stay conflicts.
  return /(?:^|[/\\])(?:out|app\.asar\.unpacked[/\\]out)[/\\]cli[/\\]index\.js$/.test(cliPath)
    ? cliPath
    : null
}

export function extractShellAssignment(content: string, name: string): string | null {
  const match = new RegExp(`^${name}=('([^']*)'|"([^"]*)"|([^\\n]+))$`, 'm').exec(content)
  if (!match) {
    return null
  }
  return (match[2] ?? match[3] ?? match[4] ?? '').trim()
}
