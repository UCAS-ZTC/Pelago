// Which database files are somebody's ordinary work, and which hold passwords, sign-ins or what Pelago and the
// browsers keep. Only the name tells; whoever asks has to know that the place is the employee's own or shared.
import { isSensitiveExternalPathSegment } from './pelago-direct-readonly-sensitive-names'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'

export const SQLITE_DB_EXT_RE = /\.(?:db|sqlite|sqlite3)$/i
export const SQLITE_SENSITIVE_NAME_RE =
  /(?:^|\/)(?:pelago|orca|bot-tool|model-fabric|vault|secret|credential|auth|cookie|login|history|key|token|passwd|password)/i
/** The same words anywhere in the name, and the files in which browsers keep sign-ins, cookies and visited pages. */
const PRIVATE_DATABASE_RE =
  /passw|credential|vault|secret|token|cookie|login|keychain|keystore|wallet|session|history|signons|webappsstore|(?:^|[/_-])(?:places|permissions|cert\d+|key\d*|web data)\.\w+$/i

export const isOrdinaryDatabaseName = (name: string): boolean =>
  SQLITE_DB_EXT_RE.test(name) && !SQLITE_SENSITIVE_NAME_RE.test(name)

/** `relPath` is the place below the employee's own folder or below a shared one. */
export function isOrdinaryDatabaseFile(relPath: string): boolean {
  const rel = relPath.replaceAll('\\', '/')
  const segments = rel.replace(SQLITE_DB_EXT_RE, '').split('/')
  return (
    isOrdinaryDatabaseName(rel) &&
    !PRIVATE_DATABASE_RE.test(rel) &&
    !isSensitiveWorkspaceSecretPath(segments.join('/')) &&
    !segments.some((segment) => segment === '' || segment.startsWith('.') || isSensitiveExternalPathSegment(segment))
  )
}

/** A secret by its name, where the folder is the employee's own or shared with the company. */
export const isSecretWorkFile = (relPath: string): boolean =>
  isSensitiveWorkspaceSecretPath(relPath) && !isOrdinaryDatabaseFile(relPath)
