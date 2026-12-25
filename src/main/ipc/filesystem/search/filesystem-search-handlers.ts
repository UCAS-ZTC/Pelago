import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from '../../renderer-requests/main-renderer-sender-trust'
import { listQuickOpenFiles } from './filesystem-list-files'
import {
  isFileNameFilterQueryTooLarge,
  splitFileNameFilterTokens
} from '../../../../shared/file-listing/file-name-filter-tokens'
import type { FilesystemHandlerContext } from '../filesystem-handler-context'

export function registerFilesystemSearchHandlers(
  context: FilesystemHandlerContext,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const { store } = context
  const { listFilesCancellations } = context
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle(
    'fs:listFiles',
    'main-only',
    async (
      event,
      args: {
        rootPath: string
        connectionId?: string
        excludePaths?: string[]
        requestToken?: string
        maxResults?: number
        candidatePaths?: string[]
        searchQuery?: string
        includeIgnored?: boolean
        allowLegacyIncludeIgnored?: boolean
        followSymlinks?: boolean
        /** Local only: keep paths containing every whitespace-separated word, like the Explorer filter. */
        nameFilter?: string
      }
    ): Promise<string[]> => {
      const controller = listFilesCancellations.begin(event, args.requestToken)
      try {
        // This process serves no SSH targets; preserve the disconnected empty-list contract.
        if (args.connectionId) {
          return []
        }
        if (args.nameFilter !== undefined && isFileNameFilterQueryTooLarge(args.nameFilter)) {
          return []
        }
        const nameFilterTokens = args.nameFilter ? splitFileNameFilterTokens(args.nameFilter) : []
        return await listQuickOpenFiles(
          args.rootPath,
          store,
          args.excludePaths,
          controller?.signal,
          args.maxResults,
          undefined,
          nameFilterTokens,
          args
        )
      } finally {
        listFilesCancellations.finish(event, args.requestToken, controller)
      }
    }
  )

  trustedIpc.handle('fs:cancelListFiles', 'main-only', (event, args: { requestToken: string }): void => {
    listFilesCancellations.cancel(event, args.requestToken)
  })
}
