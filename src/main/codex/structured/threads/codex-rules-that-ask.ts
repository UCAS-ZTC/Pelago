// The rules file that makes Codex ask about every program other rules files name. Each text in those files is taken for
// a program: too many do no harm, since an employee's commands are asked about anyway.

/** A comment, or a text in any of the ways Starlark writes one. */
const PIECE_RE =
  /#[^\n]*|r?(?:"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*')/g
const KNOWN_WORDS = new Set([
  'prefix_rule', 'pattern', 'decision', 'justification', 'match', 'not_match',
  'network_rule', 'host', 'protocol', 'host_executable', 'name', 'paths'
])
export const OWN_RULES_FILE = 'pelago-employee.rules'
/** Codex sets all rule files aside when one of them is no valid file. */
const SETS_ALL_ASIDE = 'these rules are for the owner only (\n'

/** Codex's remark that it set the rule files aside, when Pelago made it do so; nobody has to read it. */
export const isRemarkOnOwnRulesFile = (kind: string, payload: unknown): boolean =>
  kind === 'notification:configWarning' &&
  typeof payload === 'object' &&
  payload !== null &&
  'details' in payload &&
  typeof payload.details === 'string' &&
  payload.details.includes(OWN_RULES_FILE)

/** `texts`: the rule files in force. Files that compute their rules cannot be read here; then all are set aside. */
export function codexRulesThatAsk(texts: readonly string[]): string {
  const programs = new Set<string>()
  for (const text of texts) {
    const rest = text.replace(PIECE_RE, (piece) => {
      if (!piece.startsWith('#') && !/^r?(?:""|'')$/.test(piece)) {
        programs.add(piece)
      }
      return piece.startsWith('#') ? '' : '""'
    })
    const isPlain =
      /^(?:[\s=,()[\]\w]|"")*$/.test(rest) &&
      !/""\s*""/.test(rest) &&
      (rest.match(/\w+/g) ?? []).every((word) => KNOWN_WORDS.has(word))
    if (!isPlain) {
      return SETS_ALL_ASIDE
    }
  }
  return programs.size === 0
    ? '# No rules.\n'
    : `prefix_rule(pattern=[[${[...programs].join(', ')}]], decision="prompt")\n`
}
