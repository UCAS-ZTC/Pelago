/** OS "Open with Pelago" directory paths from Explorer context menu or shell argv. */
export type OsFolderOpenUiApi = {
  onOpenFolders?: (callback: (folderPaths: string[]) => void) => () => void
  consumePendingFolderOpens?: () => Promise<string[]>
}
