// `certutil -hashfile <file> SHA256` only reads that file, like `Get-FileHash`. Everything else certutil does fetches,
// decodes or changes certificates, and stays a question.
import type { GovernedParsedToken } from './pelago-direct-worker-command'

const HASH_RE = /^(?:md[245]|sha(?:1|256|384|512))$/i

export const isCertutilHash = (program: string, args: readonly string[]): boolean =>
  program === 'certutil' &&
  (args.length === 2 || args.length === 3) &&
  /^[-/]hashfile$/i.test(args[0]!) &&
  !args[1]!.startsWith('-') &&
  (args[2] === undefined || HASH_RE.test(args[2]))

/** certutil wherever it stands, unless it is that one look with the file written out. */
export const CERTUTIL_BEYOND_HASH_RE =
  /(?:^|[\s;&|("'\x60/\\{=])certutil(?:\.exe)?(?=$|[\s;&|)"'\x60}])(?!\s+[-/]hashfile\s+(?:"[^"$\x60]+"|'[^']+'|[^\s;&|<>()"'$\x60]+)(?:\s+(?:md[245]|sha(?:1|256|384|512)))?[ \t]*(?:$|[;&|)}\r\n]|2>))/i

/** The same look under the name the readers know. */
export function asFileHashLook(
  program: string,
  rest: readonly GovernedParsedToken[]
): { program: string; rest: readonly GovernedParsedToken[] } {
  return isCertutilHash(program, rest.map(({ text }) => text))
    ? { program: 'get-filehash', rest: [rest[1]!] }
    : { program, rest }
}
