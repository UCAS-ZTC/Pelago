import { removeAppImageRuntimeEnv } from '../pty/shell-startup/appimage-terminal-env'

export type ProviderProcessLaunch = {
  command: string
  args: string[]
  /** Workspace directory used by the provider process itself. */
  cwd?: string
  /** Overlay on the inherited environment. */
  env?: Record<string, string>
  /** Keys stripped after the overlay. */
  envToDelete?: readonly string[]
}

export function resolveProviderChildEnv(
  launch: Pick<ProviderProcessLaunch, 'env' | 'envToDelete'>,
  baseEnv: NodeJS.ProcessEnv,
  platform: NodeJS.Platform = process.platform
): NodeJS.ProcessEnv {
  const childEnv: NodeJS.ProcessEnv = { ...baseEnv }
  if (platform === 'win32' && launch.env) {
    const shadowed = new Set(Object.keys(launch.env).map((k) => k.toUpperCase()))
    for (const existingKey of Object.keys(childEnv)) {
      if (shadowed.has(existingKey.toUpperCase())) {
        delete childEnv[existingKey]
      }
    }
  }
  Object.assign(childEnv, launch.env)
  removeAppImageRuntimeEnv(childEnv)
  const toDelete = launch.envToDelete ?? []
  if (platform === 'win32' && toDelete.length > 0) {
    const delSet = new Set(toDelete.map((k) => k.toUpperCase()))
    for (const existingKey of Object.keys(childEnv)) {
      if (delSet.has(existingKey.toUpperCase())) {
        delete childEnv[existingKey]
      }
    }
  } else {
    for (const key of toDelete) {
      delete childEnv[key]
    }
  }
  return childEnv
}
