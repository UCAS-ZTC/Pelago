// A web server a Pelago Direct employee starts: it goes to the background as soon as its page answers, so that the turn
// goes on, and it ends with the chat. The other engines keep such a command running by themselves.
import { connect } from 'node:net'
import { noteServerStart } from './pelago-direct-own-page'
import { serverCommandOf } from './pelago-direct-page-server-command'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'

const LOOKS_EVERY_MS = 200
const WAITS_UP_TO_MS = 15_000

export type PageServerRun = {
  /** Resolves when the page answers, or when it has taken too long to wait for. */
  settled: (signal: AbortSignal) => Promise<unknown>
  /** What the employee reads once it runs in the background. */
  words: () => string
}

function answersAt(port: number): Promise<boolean> {
  const tries = ['127.0.0.1', '::1'].map(
    (host) =>
      new Promise<boolean>((done) => {
        const socket = connect({ host, port, timeout: 1_000 })
        const end = (isUp: boolean) => (): void => {
          socket.destroy()
          done(isUp)
        }
        socket.once('connect', end(true)).once('error', end(false)).once('timeout', end(false))
      })
  )
  return Promise.all(tries).then((found) => found.includes(true))
}

const pause = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms).unref()
  })

/** Null for a command that starts no web server; `taken` when another program answers at its port already. */
export async function pageServerRunOf(
  toolName: string,
  args: Record<string, unknown>,
  ctx: Pick<DirectToolDispatchContext, 'launchDirectory' | 'botId' | 'initialBotId' | 'sessionId' | 'backgroundJobs'>
): Promise<PageServerRun | { taken: string } | null> {
  if (toolName !== 'run_shell' || typeof args.command !== 'string') {
    return null
  }
  const cwd = typeof args.cwd === 'string' ? args.cwd : undefined
  const found = serverCommandOf(args.command, cwd, ctx.launchDirectory)
  const [start] = found?.isAlone ? found.starts : []
  if (!start || !ctx.backgroundJobs) {
    return null
  }
  const { port } = start
  if (await answersAt(port)) {
    return {
      taken:
        `Nothing was started: something answers at port ${port} already. If that is the page you started before, it is still up. ` +
        'Otherwise take another port.'
    }
  }
  noteServerStart(ctx.botId ?? ctx.initialBotId ?? ctx.sessionId, args.command, cwd, ctx.launchDirectory)
  let isUp = false
  return {
    settled: async (signal) => {
      const end = Date.now() + WAITS_UP_TO_MS
      while (!isUp && !signal.aborted && Date.now() < end) {
        isUp = await answersAt(port)
        await (isUp ? undefined : pause(LOOKS_EVERY_MS))
      }
    },
    words: () =>
      isUp
        ? `It is up and stays up after your turn, until this chat is closed: http://127.0.0.1:${port}/ ${start.reach === 'here' ? ' (only this computer can open it)' : ''}.`
        : `It runs in the background, but nothing answers at port ${port} yet. Check it with \`curl -s http://127.0.0.1:${port}/\`.`
  }
}
