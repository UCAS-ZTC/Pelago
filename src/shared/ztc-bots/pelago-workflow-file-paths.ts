// Files a step's answer names with their full path.

/** Up to an extension that ends the name: `.pelago\bots\report.docx` is one path, not a file called `.pelago`.
 *  The `s:/` of a web address is no drive. */
const FILE_PATH_RE =
  /(?:(?<![a-z])[a-z]:[\\/][^\r\n"'\x60<>|?*]*?|(?<![\w:/.])\/(?:[^\s"'\x60<>|?*/]+\/)*[^\s"'\x60<>|?*/]*?)\.[a-z0-9]{1,8}(?!\w|[\\/]|\.\w)/gi

export function filePathsNamedIn(text: string): string[] {
  return text.match(FILE_PATH_RE) ?? []
}
