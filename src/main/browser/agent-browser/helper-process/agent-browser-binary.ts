import { platform, arch } from 'node:os'
import { app } from 'electron'
import { existsSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { agentBrowserDependencyBinaryPath } from '../../../../shared/remote-runtime/orcad-distribution/orcad-agent-browser-name'
import { getAgentBrowserBinaryName } from '../../agent-browser-binary-name'

export const AGENT_BROWSER_UNAVAILABLE_MESSAGE =
  'Agent browser CLI is omitted in this slim build. Install agent-browser on PATH or rebuild with PELAGO_BUNDLE_AGENT_BROWSER=1.'

export function agentBrowserNativeName(): string {
  return getAgentBrowserBinaryName(platform(), arch())
}

/** Resolves an executable on PATH (preferring native .exe over Windows npm .cmd/.bat shims when present). */
export function resolveAgentBrowserExecutableOnPath(
  binaryPath: string,
  pathEnv: string | undefined = process.env.PATH
): string | null {
  if (isAbsolute(binaryPath)) {
    return existsSync(binaryPath) ? binaryPath : null
  }
  if (!pathEnv) {
    return null
  }
  const exts =
    process.platform === 'win32'
      ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean)
      : ['']
  const lowerBin = binaryPath.toLowerCase()
  let firstShim: string | null = null
  for (const dir of pathEnv.split(delimiter).filter(Boolean)) {
    for (const ext of exts) {
      const candidate = join(
        dir,
        ext && lowerBin.endsWith(ext.toLowerCase()) ? binaryPath : `${binaryPath}${ext}`
      )
      if (!existsSync(candidate)) {
        continue
      }
      if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(candidate)) {
        // Resolve the real native binary behind `npm install -g agent-browser` shims so execFile needs no shell.
        const npmNative = join(
          dirname(candidate),
          'node_modules',
          ...agentBrowserDependencyBinaryPath(process.platform, arch())
        )
        if (existsSync(npmNative)) {
          return npmNative
        }
        firstShim ??= candidate
        continue
      }
      return candidate
    }
  }
  return firstShim
}

/** Checks whether the resolved agent-browser path exists on disk or on PATH without spawning a process. */
export function isAgentBrowserExecutableAvailable(
  binaryPath: string,
  pathEnv: string | undefined = process.env.PATH
): boolean {
  return resolveAgentBrowserExecutableOnPath(binaryPath, pathEnv) !== null
}

export function resolveAgentBrowserBinary(): string {
  // resourcesPath preserves the case-sensitive macOS Resources path.
  const bundledResourcesPath =
    process.resourcesPath ??
    (process.platform === 'darwin'
      ? join(app.getPath('exe'), '..', '..', 'Resources')
      : join(app.getPath('exe'), '..', 'resources'))
  const bundled = join(bundledResourcesPath, agentBrowserNativeName())
  if (existsSync(bundled)) {
    return bundled
  }

  // Bundling makes __dirname unreliable for locating development dependencies.
  const nmBin = join(
    app.getAppPath(),
    ...agentBrowserDependencyBinaryPath(process.platform, arch())
  )
  if (existsSync(nmBin)) {
    return nmBin
  }

  return resolveAgentBrowserExecutableOnPath('agent-browser') ?? 'agent-browser'
}
