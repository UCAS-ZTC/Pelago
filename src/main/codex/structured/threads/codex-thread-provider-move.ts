// Codex keeps a saved thread on the model provider it started with and refuses another one on resume. A chat
// whose employee moved between the Model Routing Center and Codex's own login goes on in a fork instead:
// the same turns under a new thread id.
import { isCodexAppServerRequestError } from '../../app-server/codex-app-server-request-error'
import type { CodexAppServerConnection } from '../../app-server/codex-app-server-connection-types'
import { CODEX_MANAGED_PROVIDER_ID } from '../launch/codex-managed-provider'

function missingProviderOf(error: unknown): string | null {
  if (!isCodexAppServerRequestError(error) || error.method !== 'thread/resume') {
    return null
  }
  const data = error.data
  if (
    typeof data === 'object' &&
    data !== null &&
    'type' in data &&
    data.type === 'modelProviderNotConfigured' &&
    'modelProvider' in data &&
    typeof data.modelProvider === 'string'
  ) {
    return data.modelProvider
  }
  return /uses model provider [\u201c"]([^\u201d"]+)[\u201d"], which is no longer configured/.exec(
    error.message
  )?.[1] ?? null
}

/** The refusal of a thread whose provider this run does not have. A provider the user removed from their own
 *  Codex settings stays their matter: only Pelago's may be missing on a chat that runs on the Codex login. */
export function isCodexProviderMoveRefusal(error: unknown, launchProvider?: string): boolean {
  const missing = missingProviderOf(error)
  return missing !== null && (launchProvider !== undefined || missing === CODEX_MANAGED_PROVIDER_ID)
}

/** Whether a thread that did resume still asks another provider than this run is for. */
export function resumedOnAnotherCodexProvider(opened: unknown, launchProvider?: string): boolean {
  return (
    launchProvider !== undefined &&
    typeof opened === 'object' &&
    opened !== null &&
    'modelProvider' in opened &&
    typeof opened.modelProvider === 'string' &&
    opened.modelProvider !== launchProvider
  )
}

export async function forkCodexThreadToProvider(
  connection: Pick<CodexAppServerConnection, 'request'>,
  input: {
    threadId: string
    threadSettings: Record<string, unknown>
    model?: string
    modelProvider?: string
    /** The old thread is open in this app-server and is let go once the fork stands. */
    loaded: boolean
  },
  timeoutMs: number | null | undefined
): Promise<unknown> {
  const forked = await connection.request(
    'thread/fork',
    {
      threadId: input.threadId,
      ...input.threadSettings,
      threadSource: 'user',
      excludeTurns: true,
      ...(input.model ? { model: input.model } : {}),
      ...(input.modelProvider ? { modelProvider: input.modelProvider } : {})
    },
    { timeoutMs }
  )
  if (input.loaded) {
    await connection
      .request('thread/unsubscribe', { threadId: input.threadId }, { timeoutMs })
      .catch(() => undefined)
  }
  return forked
}
