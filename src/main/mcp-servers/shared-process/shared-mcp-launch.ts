// How a command server that Pelago runs once for all is started: its program, environment and folder.
import { homedir } from 'node:os'
import { isAbsolute, resolve as resolvePath } from 'node:path'
import { overlayEnvironmentVariables } from '../../../shared/shell/launch/environment-overlay'
import { ToolReasonError } from '../../bots/pelago-company-tools/pelago-tool-reason'
import { commandWithSavedKeys } from '../../bots/tool-relay/bot-tool-relay-saved-keys'
import { resolveCommandOnLocalPath } from '../../ipc/command-path/command-path-resolver'
import { dropInheritedOrcaIdentityEnv } from '../../ipc/pty/host-env/inherited-orca-identity-env'
import {
  hostShellEnvironment,
  structuredAgentBaseEnvironment
} from '../../runtime/agent-session/environment/structured-agent-shell-environment'
import { toolFolder } from '../mcp-server-folder'
import type { McpCommandServer } from '../mcp-shared-process-servers'
import type { SharedMcpLaunch } from './child-stdio-mcp-transport'

/** The user's login-shell environment with the server's own env over it, run from its folder or the home folder. */
export async function prepareSharedMcpLaunch(
  listed: McpCommandServer,
  serverId: string
): Promise<SharedMcpLaunch> {
  const server = await commandWithSavedKeys(listed, serverId)
  const env = structuredAgentBaseEnvironment({
    shellEnv: await hostShellEnvironment(),
    policy: { inheritAll: true, names: [] }
  })
  // It serves every session, so it carries none's identity.
  dropInheritedOrcaIdentityEnv(env)
  // Case-insensitive on Windows, so the server's `Path` replaces the shell's `PATH`.
  const withServer = overlayEnvironmentVariables(env, server.env ?? {}, process.platform)
  const cwd = homedir()
  const expanded =
    server.command.startsWith('~/') ||
    (process.platform === 'win32' && server.command.startsWith('~\\'))
      ? resolvePath(cwd, server.command.slice(2))
      : server.command
  // A relative path (`./bin/server`) is from the home folder it runs in, as an agent's is from its workspace.
  const command =
    isAbsolute(expanded) || !/[\\/]/.test(expanded) ? expanded : resolvePath(cwd, expanded)
  const program = await resolveCommandOnLocalPath(command, { env: withServer, cwd })
  if (!program) {
    throw new ToolReasonError(
      `${server.command} wasn’t found on this computer`,
      'program_missing',
      server.command
    )
  }
  return {
    program,
    args: server.args,
    env: withServer,
    cwd: server.cwd ? await toolFolder(server.cwd) : cwd,
    holdsKeys: server !== listed,
    hides: Object.values(server.env ?? {}).filter((value) => value.length >= 6)
  }
}
