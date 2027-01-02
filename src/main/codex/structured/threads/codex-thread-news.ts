// Codex keeps the instructions a thread began with and ignores new ones on resume. What changed since for an employee
// is put into the thread itself, once, without a turn and without a row in the chat.
import type { EmployeeActionDesk } from '../../../employee-actions/employee-action'
import type { CodexAppServerConnection } from '../../app-server/codex-app-server-connection-types'
import { openCodexEmployeeThread } from './codex-employee-thread'
import { openCodexThread, type CodexOpenedThread } from './codex-structured-thread-open'

type News = Pick<EmployeeActionDesk, 'toolNews'> | undefined

/** Opens the thread and tells it what is new; a read-only run is told nothing. */
export async function openToldCodexThread(
  connection: Pick<CodexAppServerConnection, 'request'>,
  launch: Parameters<typeof openCodexThread>[1] & {
    sessionId: string
    desk: Pick<EmployeeActionDesk, 'toolNews' | 'covers'> | undefined
    readOnly?: unknown
    codexHome?: string | null
  },
  timeoutMs: number | null | undefined,
  signal?: AbortSignal
): Promise<CodexOpenedThread> {
  const open = (given: typeof launch): Promise<CodexOpenedThread> =>
    openCodexThread(connection, given, timeoutMs, signal)
  const opened = launch.desk?.covers(launch.sessionId)
    ? await openCodexEmployeeThread(connection, launch, open)
    : await open(launch)
  if (!launch.readOnly) {
    await tellCodexThreadNews(connection, launch.desk, {
      sessionId: launch.sessionId,
      threadId: opened.threadId,
      isNew: launch.resumeThreadId === null || opened.supersededThreadId !== undefined
    })
  }
  return opened
}

export async function tellCodexThreadNews(
  connection: Pick<CodexAppServerConnection, 'request'>,
  desk: News,
  thread: { sessionId: string; threadId: string; isNew: boolean }
): Promise<void> {
  try {
    const news = await desk?.toolNews?.(thread.sessionId, thread.isNew)
    if (!news) {
      return
    }
    await connection.request(
      'thread/inject_items',
      {
        threadId: thread.threadId,
        items: [
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: news.text }] }
        ]
      },
      { timeoutMs: 5_000 }
    )
    await news.told()
  } catch (error) {
    // An older Codex does not know the request; the employee then goes on with the commands.
    console.warn('[codex] a chat could not be told what is new', error)
  }
}
