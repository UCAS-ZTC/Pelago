import { PELAGO_DATA_DIR_NAMES } from '../../shared/app-lifecycle/pelago-data-places'
import { pelagoHomeDirName } from './data-places-in-force'

const DIRECTORY = 'browser-downloads'

/** Inside a workspace: remote downloads need a place there that is reachable through containment-checked transfers. */
export const browserClientDownloadDirectory = (): string => `${pelagoHomeDirName()}/${DIRECTORY}`

/** A downloaded file, under the present name of the folder or under the one before a move. */
export const isBrowserClientDownload = (workspacePath: string): boolean =>
  PELAGO_DATA_DIR_NAMES.some((name) => workspacePath.startsWith(`${name}/${DIRECTORY}/`))
