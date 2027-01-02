// What a manager can do with work that was handed in, said where it reads the report. Managers sent work back that was
// fine, only to keep the matter open, and had trifles put right by a whole round of work.

/** Goes behind the two answers, accept and reject. */
export function reviewWaysWords(usesNativeTools: boolean): string {
  const feedback = usesNativeTools ? '`feedback`' : '`--feedback`'
  const note = usesNativeTools ? '`note`' : '`--note`'
  return [
    `Reject only when the work itself must change, and say in ${feedback} what is wrong, where, and what you compared it with.`,
    'Fine so far, but something from somebody else is still missing? Then do neither: it stays handed in, with the same employee, until you decide. Ask for what is missing; while your question is open you are not reminded.',
    `A trifle you can put right in the file yourself: accept it then, with ${note} on what you changed, and its maker hears of it.`
  ].join(' ')
}
