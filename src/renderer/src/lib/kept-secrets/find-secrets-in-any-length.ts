// `findSecrets` reads texts of ordinary length; a pasted log or dump is read in pieces that end with a line.
import {
  findSecrets,
  type PelagoSecretFind
} from '../../../../shared/ztc-bots/pelago-secret-find'

const PIECE = 150_000

export function findSecretsInAnyLength(text: string): PelagoSecretFind {
  if (text.length <= PIECE) {
    return findSecrets(text)
  }
  const parts: PelagoSecretFind['parts'] = []
  const hosts = new Set<string>()
  for (let at = 0; at < text.length; ) {
    const lineEnd = text.lastIndexOf('\n', at + PIECE)
    // A private key must not be cut in two.
    const key = text.lastIndexOf('-----BEGIN ', at + PIECE)
    const isCut = key > at && text.indexOf('-----END ', key) > lineEnd
    const end =
      at + PIECE >= text.length ? text.length : isCut ? key : lineEnd > at ? lineEnd + 1 : at + PIECE
    const found = findSecrets(text.slice(at, end))
    parts.push(...found.parts)
    found.hosts.forEach((host) => hosts.add(host))
    at = end
  }
  return { parts, hosts: [...hosts].slice(0, 20) }
}
