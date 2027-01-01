// Puts the owner's own words for roles and units into an English sentence.
const SAME_IN_PLURAL = new Set(['staff', 'personnel', 'people'])

/** "Group" -> "Groups". A word in another script, or one that is a plural already, stays as it is. */
export function orgTermForCount(label: string, count: number, locale: string): string {
  const word = label.trim()
  const last = word.split(/\s+/).at(-1)?.toLowerCase() ?? ''
  if (
    count === 1 ||
    locale.toLowerCase().startsWith('zh') ||
    !/[a-z]$/i.test(word) ||
    /[^s]s$/i.test(word) ||
    SAME_IN_PLURAL.has(last)
  ) {
    return word
  }
  if (/[^aeiou]y$/i.test(word)) {
    return `${word.slice(0, -1)}ies`
  }
  return /(?:ss|x|z|ch|sh)$/i.test(word) ? `${word}es` : `${word}s`
}

/** A role takes "the" inside an English sentence ("the Chief of Staff"). A person's name does not, nor does a label
 *  that brings its own "my" or "the". */
export function orgRoleInSentence(
  label: string,
  personName: string | null | undefined,
  locale: string
): string {
  const role = label.trim()
  const word = role.toLowerCase()
  const person = personName?.trim().toLowerCase() ?? ''
  const isPerson = person !== '' && (word === person || word === person.split(/\s+/)[0])
  return isPerson ||
    locale.toLowerCase().startsWith('zh') ||
    !/^[a-z]/i.test(role) ||
    /^(?:the|my|our|your|a|an)\s/.test(word)
    ? role
    : `the ${role}`
}
