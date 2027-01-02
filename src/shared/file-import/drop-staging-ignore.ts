import { REMOTE_HOST_DATA_DIR_NAME } from '../app-lifecycle/pelago-data-places'

/** Worktree-relative folder that client files dropped onto a remote workspace are uploaded into. */
export const DROP_STAGING_RELATIVE_DIR = `${REMOTE_HOST_DATA_DIR_NAME}/drops`

// Why: `*` also matches the ignore file itself. Un-ignoring it (`!.gitignore`) left
// that file behind as untracked, which still blocked a plain workspace delete.
export const DROP_STAGING_GITIGNORE_CONTENT = '*\n'
