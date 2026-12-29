// A real SSH server on this computer for tests. Keys are made when the test runs.
import { spawn } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import type { Connection, ServerChannel, SFTPWrapper } from 'ssh2'
import { loadSsh2 } from '../../ssh/authentication/ssh2-module-load'
import { hostKeyOf } from './pelago-computer-sign-in'

const { Server, utils } = loadSsh2()

export type TestKey = { private: string; public: string }

/** ssh2 writes one key in 256 wrong (a zero byte is lost), so a broken one is drawn again. */
export function testKey(passphrase?: string): TestKey {
  for (;;) {
    const key = utils.generateKeyPairSync(
      'ed25519',
      passphrase ? { passphrase, cipher: 'aes256-ctr', rounds: 1 } : undefined
    )
    if (!(utils.parseKey(key.private, passphrase) instanceof Error)) {
      return key
    }
  }
}

export type TestServer = {
  port: number
  hostKey: string
  /** Commands as they arrived. */
  commands: string[]
  /** Signals sent to a running command. */
  signals: string[]
  signIns: number
  files: Map<string, Buffer>
  /** How many clients are connected now. */
  connected: () => number
  dropAll: () => void
  close: () => Promise<void>
}

type Answer = (command: string, channel: ServerChannel, input: Promise<string>) => void

/** Runs the command in the shell of this computer. */
export const inShell: Answer = (command, channel) => {
  const child = spawn('/bin/sh', ['-c', command], { detached: true })
  child.stdout.on('data', (chunk: Buffer) => channel.write(chunk))
  child.stderr.on('data', (chunk: Buffer) => channel.stderr.write(chunk))
  channel.on('data', (chunk: Buffer) => child.stdin.write(chunk))
  channel.on('end', () => child.stdin.end())
  channel.on('signal', (name: string) => process.kill(-child.pid!, `SIG${name}`))
  child.on('close', (code) => {
    channel.exit(code ?? 137)
    channel.end()
  })
}

const { STATUS_CODE, OPEN_MODE } = utils.sftp

function serveFiles(sftp: SFTPWrapper, files: Map<string, Buffer>): void {
  const open: string[] = []
  const pathOf = (handle: Buffer): string => open[handle.readUInt32BE(0)]!
  const attributes = (path: string) => {
    const file = files.get(path)
    return path.endsWith('/')
      ? { mode: 0o040755, uid: 0, gid: 0, size: 0, atime: 0, mtime: 0 }
      : { mode: 0o100644, uid: 0, gid: 0, size: file!.length, atime: 0, mtime: 0 }
  }
  sftp.on('OPEN', (id, path, flags) => {
    if (flags & OPEN_MODE.WRITE) {
      files.set(path, Buffer.alloc(0))
    } else if (!files.has(path)) {
      sftp.status(id, STATUS_CODE.NO_SUCH_FILE)
      return
    }
    const handle = Buffer.alloc(4)
    handle.writeUInt32BE(open.push(path) - 1, 0)
    sftp.handle(id, handle)
  })
  sftp.on('WRITE', (id, handle, offset, data) => {
    const path = pathOf(handle)
    const before = files.get(path)!
    const after = Buffer.alloc(Math.max(before.length, offset + data.length))
    before.copy(after)
    data.copy(after, offset)
    files.set(path, after)
    sftp.status(id, STATUS_CODE.OK)
  })
  sftp.on('READ', (id, handle, offset, length) => {
    const file = files.get(pathOf(handle))!
    if (offset >= file.length) {
      sftp.status(id, STATUS_CODE.EOF)
    } else {
      sftp.data(id, file.subarray(offset, offset + length))
    }
  })
  sftp.on('CLOSE', (id) => sftp.status(id, STATUS_CODE.OK))
  const stat = (id: number, path: string): void => {
    // A folder is written with a slash at its end in these tests.
    const known = files.has(path) ? path : files.has(`${path}/`) ? `${path}/` : null
    if (known === null) {
      sftp.status(id, STATUS_CODE.NO_SUCH_FILE)
    } else {
      sftp.attrs(id, attributes(known))
    }
  }
  sftp.on('STAT', stat)
  sftp.on('LSTAT', stat)
  sftp.on('FSTAT', (id, handle) => stat(id, pathOf(handle)))
}

export async function startTestServer(options: {
  password?: string
  /** Only through questions, as with PAM. */
  asksForPassword?: string
  /** What it asks then. */
  question?: string
  publicKey?: string
  hostKey?: TestKey
  port?: number
  answer?: Answer
}): Promise<TestServer> {
  const hostKey = options.hostKey ?? testKey()
  const parsed = utils.parseKey(hostKey.private)
  if (parsed instanceof Error) {
    throw parsed
  }
  const allowed = options.publicKey ? utils.parseKey(options.publicKey) : null
  const clients = new Set<Connection>()
  const files = new Map<string, Buffer>()
  const server = new Server({ hostKeys: [hostKey.private] })
  const state = {
    hostKey: hostKeyOf(parsed.getPublicSSH()),
    commands: [] as string[],
    signals: [] as string[],
    signIns: 0,
    files
  }
  server.on('connection', (client) => {
    clients.add(client)
    client.on('close', () => clients.delete(client))
    client.on('error', () => undefined)
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && options.password !== undefined && ctx.password === options.password) {
        ctx.accept()
      } else if (ctx.method === 'publickey' && allowed && !(allowed instanceof Error)) {
        const isRight = ctx.key.data.equals(allowed.getPublicSSH())
        const isSigned =
          !ctx.signature || allowed.verify(ctx.blob!, ctx.signature, ctx.hashAlgo) === true
        if (isRight && isSigned) {
          ctx.accept()
        } else {
          ctx.reject()
        }
      } else if (ctx.method === 'keyboard-interactive' && options.asksForPassword !== undefined) {
        ctx.prompt([{ prompt: options.question ?? 'Password: ', echo: false }], (answers) => {
          if (answers[0] === options.asksForPassword) {
            ctx.accept()
          } else {
            ctx.reject()
          }
        })
      } else {
        ctx.reject([
          ...(options.password !== undefined ? (['password'] as const) : []),
          ...(allowed ? (['publickey'] as const) : []),
          ...(options.asksForPassword !== undefined ? (['keyboard-interactive'] as const) : [])
        ])
      }
    })
    client.on('ready', () => {
      state.signIns += 1
      client.on('session', (accept) => {
        const session = accept()
        let running: ServerChannel | null = null
        // ssh2's server hears nothing more after the end of the input; OpenSSH does.
        session.on('eof', () => Reflect.set(session, '_ending', false))
        session.on('signal', (acceptSignal, _reject, info) => {
          acceptSignal?.()
          state.signals.push(info.name)
          running?.emit('signal', info.name)
        })
        session.on('sftp', (acceptSftp) => serveFiles(acceptSftp(), files))
        session.on('exec', (acceptExec, _reject, info) => {
          state.commands.push(info.command)
          const channel = acceptExec()
          running = channel
          // A command runs on when its input has ended.
          channel.allowHalfOpen = true
          channel.on('error', () => undefined)
          const answer =
            options.answer ??
            ((_command, out: ServerChannel) => {
              out.exit(0)
              out.end()
            })
          const input = new Promise<string>((resolve) => {
            if (answer === inShell) {
              return
            }
            let text = ''
            channel.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')))
            channel.on('end', () => resolve(text))
          })
          answer(info.command, channel, input)
        })
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: listening on a TCP port.
  const { port } = server.address() as AddressInfo
  const dropAll = (): void => {
    for (const client of clients) {
      client.end()
    }
  }
  return Object.assign(state, {
    port,
    connected: () => clients.size,
    dropAll,
    close: () =>
      new Promise<void>((resolve) => {
        dropAll()
        server.close(() => resolve())
      })
  })
}
