// Whether the owner's own words already order exactly this change on a server. A clause counts only when nothing is
// left of it but the order: the verb, every file by its name, the server, and small words. Whoever tells what happened,
// asks why, or names somebody else uses more words than that, and then the owner is asked. All regex literals are
// ASCII, as they reach the server bundle.
import { escapeRegex, textMentionsToken } from './pelago-owner-said-so-clauses'

export type OwnerServerStep = {
  verb: 'copy' | 'move' | 'folder' | 'restart' | 'send' | 'delete'
  /** Files, folders or services the owner has to have named, in this order. */
  names: string[]
  /** The same as full paths where the command has them. */
  paths: string[]
}
export type OwnerServerWork = { server: string[]; steps: OwnerServerStep[] }

const VERBS: Record<OwnerServerStep['verb'], RegExp> = {
  copy: /\u590d\u5236|\u8907\u88fd|\u62f7\u8d1d|\u62f7\u8c9d|\u5907\u4efd|\u5099\u4efd|\b(?:copy|back\s?up|duplicate)\b/gi,
  move: /\u6539\u540d|\u91cd\u547d\u540d|\u91cd\u65b0\u547d\u540d|\u79fb\u52a8|\u79fb\u52d5|\u79fb\u5230|\u632a\u5230|\b(?:rename|move)\b/gi,
  folder: /\u65b0\u5efa|\u521b\u5efa|\u5275\u5efa|\u5efa|\b(?:make|create)\b/gi,
  restart:
    /\u91cd\u542f|\u91cd\u555f|\u91cd\u65b0\u542f\u52a8|\u91cd\u65b0\u555f\u52d5|\brestart\b/gi,
  delete: /(?:\u53ea|\u90fd|\u5168\u90e8)?(?:\u5220|\u522a)(?:\u6389|\u9664|\u4e86)?|\u6e05\u7406(?:\u6389)?|\b(?:(?:only|just)\s+)?(?:delete|remove)\b/gi,
  send: /\u4e0a\u4f20|\u4e0a\u50b3|\u4f20|\u50b3|\u653e|\u590d\u5236|\u8907\u88fd|\u62f7|\b(?:upload|copy|put|send)\b/gi
}
const FOLDER_WORD_RE =
  /\u6587\u4ef6\u5939|\u76ee\u5f55|\u8cc7\u6599\u593e|\u76ee\u9304|\b(?:folder|directory)\b/i
const SMALL_WORDS_RE =
  /\u4f60?\u7684?\u6587\u4ef6\u5939\u91cc\u7684?|\u540c\u4e00[\u4e2a\u500b]|\u4e00[\u4efd\u4e0b\u4e2a\u500b]|\u6587\u4ef6\u5939|\u76ee\u5f55|\u8cc7\u6599\u593e|\u76ee\u9304|\u6587\u4ef6|\u6a94\u6848|\u670d\u52a1\u5668?|\u670d\u52d9|\u4f3a\u670d\u5668|\u540d[\u5b57\u4e3a\u70ba]|\u53eb\u505a|\u53e6\u5b58|\u767b[\u5f55\u5165\u9304]|[\u8bf7\u8acb\u5e2e\u5e6b]\u6211?|\u9ebb[\u70e6\u7169]|\u91cc\u9762|\u88e1\u9762|\u4e0a\u9762|\u4e0b\u9762|[\u4f60\u5728\u5230\u5f80\u7ed9\u7d66\u628a\u5c06\u5c07\u4e0a\u91cc\u88e1\u4e0b\u7684\u53eb\u6210\u4e3a\u70ba\u540d\u65b0\u518d\u5148\u4e5f\u548c\u8ddf\u5b58\u5427]|\b(?:please|now|also|on|onto|in|into|at|to|as|the|an?|my|your|our|new|files?|folder|directory|named|called|it|and|service|server|same|under)\b/gi
/** What was, why, and who: such a message tells or asks, whatever else stands in it. */
const TELLS_OR_ASKS_RE =
  /\u8c01|\u8ab0|\u4e3a\u4ec0\u4e48|\u70ba\u4ec0\u9ebc|\u4e3a\u4f55|\u70ba\u4f55|\u600e\u4e48|\u600e\u9ebc|\u539f\u56e0|\u6628|\u524d\u5929|\u4e4b\u524d|\u4ee5\u524d|\u4e0a\u6b21|\u521a\u624d|\u525b\u624d|\u5df2\u7ecf|\u5df2\u7d93|\b(?:who|why|when|yesterday|last\s+(?:night|week|time)|earlier|already|ago)\b/i
const CLAUSE_END_RE =
  /[\u3002\uff01\uff1b!;\uff0c,\uff1a\n]|:(?![\\/])|\.(?=\s|$)|\u7136\u540e|\u7136\u5f8c|\u63a5\u7740|\u63a5\u8457|\bthen\b|\band\b(?=\s+(?:restart|copy|back|move|rename|make|create|upload|put|send|tell|show|check|let)\b)/i
/** `\u518d\u628a\u5b83\u6539\u56de orders.csv`, `and rename it back`: the step named just before, the other way round. */
const BACK =
  '(?:\\u518d|\\u7136\\u540e|\\u7136\\u5f8c|\\u6700\\u540e|\\u6700\\u5f8c)?\\s*(?:\\u628a|\\u5c06|\\u5c07)?\\s*(?:\\u5b83|\\u8fd9\\u4e2a\\u6587\\u4ef6|\\u9019\\u500b\\u6a94\\u6848|\\u6587\\u4ef6|\\u540d\\u5b57)?\\s*(?:\\u6539|\\u6362|\\u63db|\\u79fb|\\u632a)\\u56de(?:\\u6765|\\u4f86|\\u53bb)?'
const BACK_EN = '(?:and\\s+|then\\s+)*(?:(?:rename|move|change)\\s+(?:it|the\\s+file)\\s+)?back(?:\\s+again)?'
const BACK_RE = new RegExp(
  `^\\s*(?:${BACK}\\s*(?:\\u539f\\u6765\\u7684\\u540d\\u5b57|\\u539f\\u4f86\\u7684\\u540d\\u5b57|\\u539f\\u540d)?|${BACK_EN}(?:\\s+to)?(?:\\s+(?:its|the)\\s+(?:old|original)\\s+name)?)\\s*(.*?)\\s*$`,
  'i'
)
const BACK_START_RE = new RegExp(`(?=(?:\\u518d|\\u7136\\u540e|\\u7136\\u5f8c)\\s*(?:(?:\\u628a|\\u5c06|\\u5c07)\\s*\\S{1,8}?\\s*)?(?:\\u6539|\\u6362|\\u63db|\\u79fb|\\u632a)\\u56de)|\\s(?=and\\s+(?:then\\s+)?(?:(?:rename|move|change)\\s+(?:it|the\\s+file)\\s+)?back\\b)`, 'i')

/** The question may be which of two servers it is. */
const LEAVES_SERVER_OPEN_RE =
  /\u54ea[\s\u4e00\u4e2a\u500b]{0,3}(?:\u53f0|\u670d\u52a1\u5668|\u4f3a\u670d\u5668|\u673a\u5668|\u6a5f\u5668)|\u8fd8\u662f|\u9084\u662f|\u6216|\bwhich\s+(?:server|machine|host)\b|\bor\b/i
/** A folder or file on the server, as the owner wrote it. */
const SERVER_PATH_RE = /(?<![\w:./~-])\/[\w.~-]+(?:\/[\w.~-]+)*\/?/g
/** Where people keep their own files; any other folder of a server has to be named by the owner. */
const USUAL_PLACE_RE =
  /^\/(?:home\/[^/]+|root|srv|opt|data|mnt|media|tmp|var\/www)\/(?!.*(?:^|\/)\.)/
const NAME_MARK = '\uE010'

/** The names replaced by a mark each, with the folders written before them; null when one is missing or they stand
 *  in another order. */
function withNamesMarked(clause: string, names: readonly string[]): string | null {
  let rest = clause
  let from = 0
  for (const name of names) {
    const named = new RegExp(
      `(?:(?:[a-z]:|~)?[\\\\/](?:[^\\s\\uff0c\\u3001"']*[\\\\/])?|(?:[\\w.-]+[\\\\/])+)?${escapeRegex(name)}`,
      'i'
    ).exec(rest.slice(from))
    if (!named || !textMentionsToken(clause, name)) {
      return null
    }
    const start = from + named.index
    rest = `${rest.slice(0, start)}${NAME_MARK}${rest.slice(start + named[0].length)}`
    from = start + 1
  }
  return rest
}

const isUsedUp = (clause: string): boolean =>
  !/[\p{L}\p{N}\uE000-\uE00F]/u.test(clause.replace(SMALL_WORDS_RE, ' '))

const without = (clause: string, server: readonly string[]): string =>
  server.reduce((text, name) => text.replace(new RegExp(escapeRegex(name), 'gi'), ' '), clause)

function isOrderFor(
  clause: string,
  { verb, names, paths }: OwnerServerStep,
  server: readonly string[]
): boolean {
  const said = [...clause.matchAll(SERVER_PATH_RE)].map(([path]) => path.replace(/\/$/, ''))
  const isUnder = (path: string, place: string): boolean =>
    path === place || path.startsWith(`${place}/`)
  const isWhereTheySaid =
    said.every((place) => paths.some((path) => isUnder(path, place) || !path.startsWith('/'))) &&
    paths.every(
      (path) =>
        !/^\/|(?:^|\/)\.\.(?:\/|$)/.test(path) ||
        said.some((place) => isUnder(path, place)) ||
        (!path.includes('..') && USUAL_PLACE_RE.test(path))
    )
  const marked = withNamesMarked(without(clause, server), names)
  if (!isWhereTheySaid || marked === null || (verb === 'folder' && !FOLDER_WORD_RE.test(marked))) {
    return false
  }
  const order = marked.replace(SERVER_PATH_RE, ' ')
  const first = order.indexOf(NAME_MARK)
  const start = order.search(VERBS[verb])
  // "nginx restarts on ..." tells something; an order puts the verb first or takes the file up: \u628a a \u590d\u5236, a \u653e\u4e00\u4efd.
  const isOrder =
    start !== -1 &&
    !/\b(?:the|an?|to|my|your)\s+$/i.test(order.slice(0, start)) &&
    (start < first ||
      /[\u628a\u5c06\u5c07]/.test(order.slice(0, first)) ||
      /\u4e00[\u4efd\u4e0b]/.test(order.slice(start)))
  // One order for several files is an order for each of them.
  const others =
    names.length === 1
      ? order
          .replace(/(\uE010)?\s*(?:[\u3001\u548c]|\band\b)\s*[\w\u4e00-\u9fff-]+\.\w{1,8}/g, '$1')
          .replace(/[\w-]+\.\w{1,8}\s*(?:[\u3001\u548c]|\band\b)(?=.*\uE010)/g, '')
      : order
  return isOrder && isUsedUp(others.replace(VERBS[verb], ' ').replaceAll(NAME_MARK, ' '))
}

/** Whether this clause takes back the move of the clause before it, and the step does exactly that. */
function isWayBack(clauses: readonly string[], index: number, step: OwnerServerStep, server: readonly string[]): boolean {
  const [, name] = BACK_RE.exec(clauses[index]!) ?? []
  const [from, to] = step.names
  return (
    step.verb === 'move' &&
    index > 0 &&
    name !== undefined &&
    (name === '' || name.toLowerCase() === to?.toLowerCase()) &&
    from !== to &&
    isOrderFor(clauses[index - 1]!, { ...step, names: step.names.toReversed(), paths: step.paths.toReversed() }, server)
  )
}

/** A file named in a question counts only for the server that the question names, and not in a folder of the system. */
export const isAboutThatServer = (
  question: string,
  { serverWork, requiredDestinations }: { serverWork?: OwnerServerWork; requiredDestinations?: readonly { primary: string }[] }
): boolean =>
  serverWork === undefined ||
  (!LEAVES_SERVER_OPEN_RE.test(question) &&
    serverWork.server.some((name) => textMentionsToken(question, name)) &&
    (requiredDestinations ?? []).every(({ primary }) => USUAL_PLACE_RE.test(primary)))

/** `askedAbout` is the question that the text answers: it may have named the server already. */
export function ownerNamedServerWork(text: string, { server, steps }: OwnerServerWork, askedAbout = ''): boolean {
  if (steps.length === 0 || TELLS_OR_ASKS_RE.test(text)) {
    return false
  }
  const clauses = text.split(CLAUSE_END_RE).flatMap((clause) => clause.split(BACK_START_RE)).filter((clause) => clause.trim())
  const namesServer = (clause: string): boolean =>
    server.some((name) => textMentionsToken(clause, name))
  /** The server named here, or in the clauses before it as long as these say nothing else. */
  const isNamedBefore = !LEAVES_SERVER_OPEN_RE.test(askedAbout) && server.some((name) => textMentionsToken(askedAbout, name))
  const isThere = (index: number): boolean =>
    isNamedBefore ||
    index >= 0 &&
    (namesServer(clauses[index]!) ||
      (index > 0 &&
        isThere(index - 1) &&
        (isUsedUp(without(clauses[index - 1]!, server)) ||
          steps.some((step) => isOrderFor(clauses[index - 1]!, step, server)))))
  return steps.every((step) =>
    clauses.some(
      (clause, index) =>
        (isOrderFor(clause, step, server) && isThere(index)) ||
        (isWayBack(clauses, index, step, server) && isThere(index - 1))
    )
  )
}
