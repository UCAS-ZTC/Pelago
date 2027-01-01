// Pure HTTP/network, sync, and SSH shell target parser differentiating reads, sends, uploads, and destructive sync.
import { namedArguments, type ShellCommand } from './pelago-direct-command-words'
import { hasDynamicShellToken, type ParsedCommandTarget } from './pelago-direct-boundary-git-delete'

const HTTP_NET_PROGS = new Set([
  'curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod', 'start-bitstransfer',
  'bitsadmin', 'xh', 'httpie', 'wscat', 'websocat', 'grpcurl', 'scp', 'sftp', 'rsync', 'rclone',
  'ssh', 'ftp', 'nc', 'ncat', 'netcat', 'socat', 'telnet', 'aria2c', 'yt-dlp'
])
const NON_READ_HTTP_METHOD_RE = /^(?:post|put|patch|delete)$/i
const RSYNC_DELETE_FLAG_RE = /^--(?:delete(?:-[a-z-]+)?|del|remove-source-files|remove-sent-files)$/i
const RCLONE_DESTRUCTIVE_SUBS = new Set([
  'sync', 'bisync', 'delete', 'deletefile', 'purge', 'rmdir', 'rmdirs', 'move', 'moveto', 'cleanup'
])

export function extractUrlHost(raw: string): string | null {
  const trimmed = raw.trim()
  if (hasDynamicShellToken(trimmed)) {
    return null
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const { host, hostname } = new URL(trimmed)
      // On this computer each port is another program.
      return (/^(?:127\.[\d.]+|localhost|\[::1\])$/i.test(hostname) ? host : hostname).toLowerCase() || null
    } catch {
      return null
    }
  }
  const scp = /^(?:[\w.-]+@)?([A-Za-z0-9.-]+\.[A-Za-z]{2,}):/.exec(trimmed)
  return scp?.[1]?.toLowerCase() ?? null
}

type CurlAnalysis = {
  opaqueConfig: boolean
  sending: boolean
  uploadedFiles: string[]
  hasDynamicUpload: boolean
}

function addUploadSpec(raw: string | undefined, files: string[]): boolean {
  const value = (raw ?? '').trim().split(';')[0]?.trim() ?? ''
  if (!value || hasDynamicShellToken(value)) {
    return false
  }
  files.push(value)
  return true
}

function analyzeCurlArgs(args: readonly string[]): CurlAnalysis {
  let opaqueConfig = false
  let sending = false
  let hasDynamicUpload = false
  const uploadedFiles: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!
    if (a === '-K' || a === '--config' || a.startsWith('--config=')) {
      opaqueConfig = true
      continue
    }
    if (/^--(?:data(?:-[a-z]+)?|json|form(?:-string)?|upload-file|mail-from|mail-rcpt)(?:=.*)?$/i.test(a)) {
      sending = true
      const eq = a.indexOf('=')
      const val = eq !== -1 ? a.slice(eq + 1) : args[i + 1]
      if (/^--upload-file/i.test(a)) {
        if (!addUploadSpec(val, uploadedFiles)) {
          hasDynamicUpload = true
        }
      } else if (/^--form/i.test(a) && val) {
        const atIdx = val.indexOf('=@')
        if (atIdx !== -1 && !addUploadSpec(val.slice(atIdx + 2), uploadedFiles)) {
          hasDynamicUpload = true
        }
      } else if (/^--data/i.test(a) && val?.startsWith('@')) {
        if (!addUploadSpec(val.slice(1), uploadedFiles)) {
          hasDynamicUpload = true
        }
      }
      if (eq === -1) {
        i += 1
      }
      continue
    }
    if (a === '--request') {
      const method = args[i + 1] ?? ''
      if (!/^(?:get|head)$/i.test(method)) {
        sending = true
      }
      i += 1
      continue
    }
    if (a.startsWith('--request=')) {
      if (!/^(?:get|head)$/i.test(a.slice('--request='.length))) {
        sending = true
      }
      continue
    }
    // Parse short flags and bundled clusters (`-sd @a.csv`, `-d@a.csv`, `-XPOST`, `-sXDELETE`, `-sK conf`).
    if (a.startsWith('-') && !a.startsWith('--') && a.length > 1) {
      const cluster = a.slice(1)
      for (let j = 0; j < cluster.length; j += 1) {
        const ch = cluster[j]!
        const tail = cluster.slice(j + 1)
        if (ch === 'K') {
          opaqueConfig = true
          break
        }
        if (ch === 'X') {
          const method = tail || (args[i + 1] ?? '')
          if (!/^(?:get|head)$/i.test(method)) {
            sending = true
          }
          if (!tail) {
            i += 1
          }
          break
        }
        if (ch === 'd' || ch === 'F' || ch === 'T') {
          sending = true
          const val = tail || args[i + 1]
          if (ch === 'T') {
            if (!addUploadSpec(val, uploadedFiles)) {
              hasDynamicUpload = true
            }
          } else if (ch === 'F' && val) {
            const atIdx = val.indexOf('=@')
            if (atIdx !== -1 && !addUploadSpec(val.slice(atIdx + 2), uploadedFiles)) {
              hasDynamicUpload = true
            }
          } else if (ch === 'd' && val?.startsWith('@')) {
            if (!addUploadSpec(val.slice(1), uploadedFiles)) {
              hasDynamicUpload = true
            }
          }
          if (!tail) {
            i += 1
          }
          break
        }
      }
    }
  }
  return { opaqueConfig, sending, uploadedFiles: [...new Set(uploadedFiles)].sort(), hasDynamicUpload }
}

function isNonCurlHttpSending(cmd: ShellCommand): boolean {
  const args = cmd.args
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

/** Parses `ssh`, `rsync`, `rclone`, `curl`, `wget`, `iwr`, `xh`, etc. */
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
  if (cmd.program === 'rsync' && cmd.args.some((a) => RSYNC_DELETE_FLAG_RE.test(a))) {
    return {
      boundaryOverride: 'lasting_delete',
      actionKind: 'lasting_delete',
      displayTarget: 'rsync --delete',
      scopeDest: null,
      aliases: [],
      ownerSaidSoAllowed: false
    }
  }
  if (cmd.program === 'rclone') {
    const sub = cmd.args.find((a) => !a.startsWith('-'))?.toLowerCase() ?? ''
    if (RCLONE_DESTRUCTIVE_SUBS.has(sub)) {
      return {
        boundaryOverride: 'lasting_delete',
        actionKind: 'lasting_delete',
        displayTarget: `rclone ${sub}`,
        scopeDest: null,
        aliases: [],
        ownerSaidSoAllowed: false
      }
    }
  }
  const hosts = new Set<string>()
  const urls: string[] = []
  let hasDynamicUrl = false
  for (const arg of cmd.args) {
    if (arg.includes('://') && hasDynamicShellToken(arg)) {
      hasDynamicUrl = true
      break
    }
    const host = extractUrlHost(arg)
    if (host) {
      hosts.add(host)
      if (/^https?:\/\//i.test(arg.trim())) {
        urls.push(arg.trim())
      }
    }
  }
  const singleHost = !hasDynamicUrl && hosts.size === 1 ? [...hosts][0]! : null
  if (cmd.program === 'curl') {
    const curl = analyzeCurlArgs(cmd.args)
    if (curl.opaqueConfig) {
      return {
        boundaryOverride: 'unclear',
        actionKind: 'unclear',
        ...(singleHost ? { displayTarget: singleHost } : {}),
        scopeDest: null,
        aliases: [],
        ownerSaidSoAllowed: false
      }
    }
    const hasUpload = curl.uploadedFiles.length > 0 || curl.hasDynamicUpload
    const scopeDest =
      !singleHost || curl.hasDynamicUpload
        ? null
        : hasUpload
          ? `domain:upload:${singleHost}:${curl.uploadedFiles.join(',')}`
          : `domain:${curl.sending ? 'send' : 'get'}:${singleHost}`
    const hostAliases = singleHost ? [singleHost, ...urls] : []
    const requiredDestinations =
      singleHost && curl.sending && !curl.hasDynamicUpload
        ? [
            { primary: singleHost, aliases: urls },
            ...curl.uploadedFiles.map((file) => ({ primary: file, aliases: [file] }))
          ]
        : undefined
    return {
      actionKind: 'web_send',
      ...(singleHost ? { displayTarget: singleHost } : {}),
      scopeDest,
      aliases: [...hostAliases, ...curl.uploadedFiles],
      ...(requiredDestinations ? { requiredDestinations } : {}),
      ownerSaidSoAllowed: Boolean(singleHost && curl.sending && !curl.hasDynamicUpload)
    }
  }
  const sending = isNonCurlHttpSending(cmd)
  return {
    actionKind: 'web_send',
    ...(singleHost ? { displayTarget: singleHost } : {}),
    scopeDest: singleHost ? `domain:${sending ? 'send' : 'get'}:${singleHost}` : null,
    aliases: singleHost ? [singleHost, ...urls] : [],
    ownerSaidSoAllowed: Boolean(singleHost && sending)
  }
}
