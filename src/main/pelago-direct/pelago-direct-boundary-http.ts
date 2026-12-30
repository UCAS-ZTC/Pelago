// Pure HTTP/network & SSH shell target parser differentiating read-only fetches from outbound uploads/sends.
import { namedArguments, type ShellCommand } from './pelago-direct-command-words'
import { hasDynamicShellToken, type ParsedCommandTarget } from './pelago-direct-boundary-git-delete'

const HTTP_NET_PROGS = new Set([
  'curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod', 'start-bitstransfer',
  'bitsadmin', 'xh', 'httpie', 'wscat', 'websocat', 'grpcurl', 'scp', 'sftp', 'rsync', 'rclone',
  'ssh', 'ftp', 'nc', 'ncat', 'netcat', 'socat', 'telnet', 'aria2c', 'yt-dlp'
])
const NON_READ_HTTP_METHOD_RE = /^(?:post|put|patch|delete)$/i

export function extractUrlHost(raw: string): string | null {
  const trimmed = raw.trim()
  if (hasDynamicShellToken(trimmed)) {
    return null
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).hostname.toLowerCase() || null
    } catch {
      return null
    }
  }
  const scp = /^(?:[\w.-]+@)?([A-Za-z0-9.-]+\.[A-Za-z]{2,}):/.exec(trimmed)
  return scp?.[1]?.toLowerCase() ?? null
}

function isHttpCommandSending(cmd: ShellCommand): boolean {
  const args = cmd.args
  if (cmd.program === 'curl') {
    for (let i = 0; i < args.length; i += 1) {
      const a = args[i]!
      if (/^(?:-[dFT]|--data(?:-[a-z]+)?|--json|--form(?:-string)?|--upload-file)(?:=.*)?$/.test(a)) {
        return true
      }
      if (/^(?:-X|--request)$/.test(a) && NON_READ_HTTP_METHOD_RE.test(args[i + 1] ?? '')) {
        return true
      }
      if (/^(?:-X|--request=)(?:post|put|patch|delete)$/i.test(a)) {
        return true
      }
    }
    return false
  }
  if (cmd.program === 'wget') {
    return args.some((a, i) =>
      /^--(?:post-data|post-file|body-data|body-file)(?:=|$)/i.test(a) ||
      /^--method=(?:post|put|patch|delete)$/i.test(a) ||
      (a === '--method' && NON_READ_HTTP_METHOD_RE.test(args[i + 1] ?? ''))
    )
  }
  if (/^(?:iwr|irm|invoke-webrequest|invoke-restmethod)$/.test(cmd.program)) {
    return args.some((a, i) =>
      /^-(?:body|infile|form)$/i.test(a) ||
      (/^-m(?:ethod)?$/i.test(a) && NON_READ_HTTP_METHOD_RE.test(args[i + 1] ?? ''))
    )
  }
  if (cmd.program === 'xh' || cmd.program === 'httpie') {
    return args.some((a) => NON_READ_HTTP_METHOD_RE.test(a) || /^[^-][^=]*[:@]?=/.test(a))
  }
  return true
}

/** Parses `ssh`, `curl`, `wget`, `iwr`, `xh`, etc.: `ssh` always stands alone; HTTP keys separate `get` vs `send`. */
export function parseHttpNetworkTarget(cmd: ShellCommand): ParsedCommandTarget | null {
  if (!HTTP_NET_PROGS.has(cmd.program)) {
    return null
  }
  if (cmd.program === 'ssh') {
    const hostArg = namedArguments(
      cmd.args,
      new Set(['-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w'])
    )[0]
    const cleanHost =
      hostArg && !hasDynamicShellToken(hostArg) ? hostArg.replace(/^[^@]+@/, '').toLowerCase() : undefined
    return {
      actionKind: 'web_send',
      ...(cleanHost ? { displayTarget: cleanHost } : {}),
      scopeDest: null,
      aliases: [],
      ownerSaidSoAllowed: false
    }
  }
  const hosts = new Set<string>()
  let hasDynamicUrl = false
  for (const arg of cmd.args) {
    if (arg.includes('://') && hasDynamicShellToken(arg)) {
      hasDynamicUrl = true
      break
    }
    const host = extractUrlHost(arg)
    if (host) {
      hosts.add(host)
    }
  }
  const singleHost = !hasDynamicUrl && hosts.size === 1 ? [...hosts][0]! : null
  const sending = isHttpCommandSending(cmd)
  const uploadsFile = cmd.args.some((a) => /^(?:-T|--upload-file)(?:=|$)/.test(a))
  return {
    actionKind: 'web_send',
    ...(singleHost ? { displayTarget: singleHost } : {}),
    scopeDest: singleHost ? `domain:${sending ? 'send' : 'get'}:${singleHost}` : null,
    aliases: singleHost ? [singleHost] : [],
    ownerSaidSoAllowed: Boolean(singleHost && sending && !uploadsFile)
  }
}
