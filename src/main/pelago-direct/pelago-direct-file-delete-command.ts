// Shell commands that delete a few ordinary files of the employee's own (`rm notes.md`). A shell delete cannot
// be undone and must be approved; `delete_file` saves the content first, so the model is sent there.
import { needsSingleApproval } from './pelago-direct-matter-scope'
import { ownFilesOfPatternDelete } from './pelago-direct-own-pattern-delete'
import { type DirectReadScope, isPlainEmployeeFile } from './pelago-direct-plain-read'
import {
  isPythonOrNodeDeleteCandidateCommand,
  isStaticOwnScriptDeleteCommand,
  ownFilesOfScriptDelete
} from './pelago-direct-script-delete'

/** Only where a command starts: `npm rm left-pad` and `git rm --cached x` delete something else. */
const DELETE_WORD_RE =
  /(^\s*|[;&|(\n\x60]\s*|\s(?:\/c|-c|-command)\s+["']?)(?:rm|del|erase|unlink|remove-item)(?=\s)/gi
/** Whole folders and wildcards are not "a few files". */
const BULK_RE = /[*?]|\s(?:-[fivd]*r[fivd]*|-re\w*|--recursive|\/s)(?=$|[\s;&|"')])/i
const SWITCH_RE = /^\/[a-z]$/i

function isOwnPathOrWord(token: string, scope: DirectReadScope): boolean {
  if (SWITCH_RE.test(token)) {
    return true
  }
  // A variable or `..` can point anywhere.
  if (/^~|[$%]|(?:^|[\\/])\.\.(?:$|[\\/])/.test(token)) {
    return false
  }
  return !/^(?:[a-z]:|[\\/])/i.test(token) || isPlainEmployeeFile(token, scope)
}

/** True when `delete_file` can do the deleting and nothing else in the command needs its own approval. */
export function isOwnFileDeleteCommand(command: string, scope: DirectReadScope): boolean {
  if (isPythonOrNodeDeleteCandidateCommand(command)) {
    return isStaticOwnScriptDeleteCommand(command, scope)
  }
  const rest = command.replace(DELETE_WORD_RE, '$1handle-file')
  return (
    rest !== command &&
    !BULK_RE.test(command) &&
    !needsSingleApproval(rest, scope) &&
    command
      .split(/[\s"'`=;|&<>()@,]+/)
      .every((token) => token === '' || isOwnPathOrWord(token, scope))
  )
}

const OWN_FILE_DELETE_REDIRECT_REASON =
  'Nothing was run. Delete files with the delete_file tool, one call per file: it saves the content first, so an ordinary file needs no owner approval. Run any other part of this command on its own.'

/** What to do in place of such a command; null when the owner has to be asked about it. */
export function ownFileDeleteRedirect(
  command: string,
  cwd: string | undefined,
  scope: DirectReadScope
): string | null {
  if (isPythonOrNodeDeleteCandidateCommand(command)) {
    const script = ownFilesOfScriptDelete(command, cwd, scope)
    if (!script) {
      return null
    }
    return script.files.length === 0
      ? 'Nothing was run: no file of yours has such a name, so there is nothing to delete.'
      : `${OWN_FILE_DELETE_REDIRECT_REASON} These are the files: ${script.files.join(', ')}`
  }
  const files = ownFilesOfPatternDelete(command, cwd, scope)
  if (files) {
    return files.length === 0
      ? 'Nothing was run: no file of yours has such a name, so there is nothing to delete.'
      : `${OWN_FILE_DELETE_REDIRECT_REASON} These are the files: ${files.join(', ')}`
  }
  return isOwnFileDeleteCommand(command, scope) ? OWN_FILE_DELETE_REDIRECT_REASON : null
}
