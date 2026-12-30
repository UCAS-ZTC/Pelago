// Sensitive external filename/segment rules enforced across all read-only external allowlists and searches.

const SENSITIVE_EXTERNAL_NAMES = new Set([
  '.env', '.envrc', '.npmrc', '.netrc', '.pypirc', '.pgpass', '.gitconfig',
  '.ssh', '.aws', '.kube', '.docker', '.gnupg', '.history', 'consolehost_history.txt',
  'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa',
  'credentials', 'auth.json', 'bot-tool-credentials.json',
  'orca-runtime.json', 'pelago-model-providers.json', 'pelago-web-search-config.json'
])

const SENSITIVE_EXTERNAL_EXTS = [
  '.pem', '.key', '.p12', '.pfx', '.p8', '.ppk',
  '.kdbx', '.jks', '.keystore', '.sqlite', '.sqlite3', '.db', '.enc', '.enc.bak'
]

export const EXTERNAL_SEARCH_EXCLUDE_PATTERN =
  '.env,.env.*,.envrc,.npmrc,.netrc,.pypirc,.pgpass,.gitconfig,.ssh/**,.aws/**,.kube/**,.docker/**,.gnupg/**,' +
  'id_rsa,id_ed25519,id_ecdsa,id_dsa,credentials,auth.json,bot-tool-credentials*,pelago-model-fabric-keys*,' +
  'pelago-web-search-keys*,pelago-web-search-config.json,pelago-credential-vault*,pelago-im-bridge-keys*,pelago-a2a-keys*,' +
  'model-fabric-vault*,pelago-secrets*,pelago-vault*,runtime-auth*,orca-runtime.json,pelago-model-providers.json,' +
  '*_history,*_history.txt,*.pem,*.key,*.p12,*.pfx,*.p8,*.ppk,*.kdbx,*.jks,*.keystore,*.sqlite,*.sqlite3,*.db,*.enc,*.enc.bak'

export function isSensitiveExternalPathSegment(segment: string): boolean {
  const lower = segment.toLowerCase()
  return (
    lower === '.git' ||
    lower.startsWith('.env.') ||
    lower.startsWith('bot-tool-credentials') ||
    lower.startsWith('pelago-model-fabric-keys') ||
    lower.startsWith('pelago-web-search-keys') ||
    lower.startsWith('pelago-credential-vault') ||
    lower.startsWith('pelago-im-bridge-keys') ||
    lower.startsWith('pelago-a2a-keys') ||
    lower.startsWith('model-fabric-vault') ||
    lower.startsWith('pelago-secrets') ||
    lower.startsWith('pelago-vault') ||
    lower.startsWith('runtime-auth') ||
    lower.endsWith('_history') ||
    lower.endsWith('_history.txt') ||
    SENSITIVE_EXTERNAL_NAMES.has(lower) ||
    SENSITIVE_EXTERNAL_EXTS.some((ext) => lower.endsWith(ext))
  )
}

export function hasSensitiveExternalRelativePath(relPath: string): boolean {
  const segments = relPath.split(/[\\/]+/).filter(Boolean)
  return segments.some(isSensitiveExternalPathSegment)
}
