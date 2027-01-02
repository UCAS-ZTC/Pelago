// `grep` the way employees use it. Two calls that are plain in their meaning used to mislead them: a path that names
// one file was refused, and "price|corrected" without `regex` was looked up as written and answered "No matches
// found", so that a record with corrections in it passed as one without any.
import { basename, dirname } from 'node:path'
import {
  execDirectGrep,
  type DirectSearchToolContext,
  type DirectSearchToolOutput
} from './pelago-direct-search-tools'

const WRITTEN_AS_PATTERN = /\||\.[*+]|\\[bdsw]/i
const NOT_A_FOLDER = /is not a directory/
const FOUND_NOTHING = /^No matches found/

/** Exactly this file of the searched folder, whatever characters its name has. */
const onlyThisFile = (path: string): string => `/${basename(path).replace(/[*,?[\\\]{}]/g, '[$&]')}`

async function grepFolderOrFile(
  args: Record<string, unknown>,
  ctx: DirectSearchToolContext
): Promise<DirectSearchToolOutput> {
  try {
    return await execDirectGrep(args, ctx)
  } catch (error) {
    const { path } = args
    if (typeof path !== 'string' || !(error instanceof Error && NOT_A_FOLDER.test(error.message))) {
      throw error
    }
    // The folder passes the same checks as any other, and files that hold secrets stay left out.
    return execDirectGrep({ ...args, path: dirname(path), glob: onlyThisFile(path) }, ctx)
  }
}

export async function execDirectGrepAsMeant(
  args: Record<string, unknown>,
  ctx: DirectSearchToolContext
): Promise<DirectSearchToolOutput> {
  const asWritten = await grepFolderOrFile(args, ctx)
  const { pattern } = args
  if (
    args.regex === true ||
    typeof pattern !== 'string' ||
    !WRITTEN_AS_PATTERN.test(pattern) ||
    asWritten.isError ||
    !FOUND_NOTHING.test(asWritten.text)
  ) {
    return asWritten
  }
  const asPattern = await grepFolderOrFile({ ...args, regex: true }, ctx).catch(() => null)
  if (!asPattern || asPattern.isError) {
    return asWritten
  }
  return FOUND_NOTHING.test(asPattern.text)
    ? { ...asPattern, text: `${asPattern.text} (Searched as written and as a regular expression.)` }
    : { ...asPattern, text: `(Nothing holds this text as written; searched as a regular expression.)\n${asPattern.text}` }
}
