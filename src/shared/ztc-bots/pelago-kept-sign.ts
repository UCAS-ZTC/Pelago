// The sign a chat shows for a kept password.

/** Its code is group 1. */
export const KEPT_SIGN = /\u3014[^\u3014\u3015\n]*?(k\d[0-9a-z]{6})\u3015/g

/** For titles: says that a password stood there, without its code. */
export function keptSignsAsWords(text: string): string {
  return text.replace(/\u3014([^\u3014\u3015\n]*?)\s*k\d[0-9a-z]{6}\u3015/g, '$1')
}
