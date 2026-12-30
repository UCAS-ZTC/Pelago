// What becomes of a Python script when a Windows shell drops the quotes inside it.
const PS51_DANGEROUS_IDENT_RE =
  /\b(?:open|exec|eval|compile|import|from|class|def|lambda|del|global|nonlocal|try|except|raise|with|getattr|setattr|delattr|globals|locals|vars|input|breakpoint|system|popen|unlink|rename|write_text|write_bytes|writestr|extract|extractall|save)\b/

/** Simulates Windows PowerShell 5.1 passing a single-quoted argument to a native `.exe` via `CommandLineToArgvW`. */
function simulateWinPs51Argv2(arg: string): string {
  const needsOuter = arg.length === 0 || /[ \t]/.test(arg)
  const raw = needsOuter ? `"${arg}"` : arg
  let out = ''
  let inQuotes = false
  for (let i = 0; i < raw.length; ) {
    const ch = raw[i]!
    if (!inQuotes && (ch === ' ' || ch === '\t')) {
      break
    }
    if (ch === '\\') {
      let slashes = 0
      while (raw[i] === '\\') {
        slashes += 1
        i += 1
      }
      if (raw[i] === '"') {
        out += '\\'.repeat(Math.floor(slashes / 2))
        if (slashes % 2 === 1) {
          out += '"'
        } else {
          inQuotes = !inQuotes
        }
        i += 1
      } else {
        out += '\\'.repeat(slashes)
      }
      continue
    }
    if (ch === '"') {
      inQuotes = !inQuotes
      i += 1
      continue
    }
    out += ch
    i += 1
  }
  return out
}

/** Verifies that if Windows PowerShell 5.1 strips inner `"` from `'...'`, no new call, keyword, dunder, or file-arg split appears. */
export function isWinPs51QuoteDropSafe(code: string): boolean {
  const stringSpans: { start: number; end: number; body: string }[] = []
  let quoteOpen = -1
  let outsideBareGt = false

  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i]!
    if (quoteOpen !== -1) {
      if (ch === '\\' && i + 1 < code.length) {
        i += 1
        continue
      }
      if (ch === '"') {
        stringSpans.push({ start: quoteOpen, end: i + 1, body: code.slice(quoteOpen + 1, i) })
        quoteOpen = -1
      }
      continue
    }
    if (ch === '"') {
      quoteOpen = i
      continue
    }
    // Reject bare `>` outside double-quoted strings in single-quoted `-c` (cmd.exe file redirection risk).
    if (ch === '>') {
      outsideBareGt = true
    }
  }
  if (quoteOpen !== -1 || outsideBareGt) {
    return false
  }
  for (const span of stringSpans) {
    // Reject any call-like pattern `ident(` (excluding regex group modifiers `(?`), dunder `__`, or dangerous keywords.
    if (/[A-Za-z_][A-Za-z0-9_]*[ \t]*\((?!\?[!=<:P])/.test(span.body)) {
      return false
    }
    if (span.body.includes('__') || PS51_DANGEROUS_IDENT_RE.test(span.body)) {
      return false
    }
    // Reject `,` or `)` or `;` inside a string immediately following a file-opening call (prevents `open("a,chr(119)")`).
    const before = code.slice(Math.max(0, span.start - 48), span.start)
    if (/(?:open|ZipFile|Document|load_workbook|parse|Path)\s*\([^)]*$/.test(before) && /[,);=]/.test(span.body)) {
      return false
    }
  }

  // Also check the exact CommandLineToArgvW argv[2] that WinPS 5.1 would deliver to Python:
  // no new ASCII call `ident(` may appear in argv[2] that was not already outside strings in `code`.
  const outsideCode = code.replace(/"(?:\\[\s\S]|[^"\\])*"/g, ' ')
  const origCalls = new Set<string>()
  for (const m of outsideCode.matchAll(/([A-Za-z_][A-Za-z0-9_]*)[ \t]*\(/g)) {
    origCalls.add(m[1]!)
  }
  const ps51Arg = simulateWinPs51Argv2(code)
  if (ps51Arg.includes('__') && !code.includes('__version__')) {
    return false
  }
  for (const m of ps51Arg.matchAll(/([A-Za-z_][A-Za-z0-9_]*)[ \t]*\((?!\?[!=<:P])/g)) {
    if (!origCalls.has(m[1]!)) {
      return false
    }
  }
  return true
}

const WORDS_WITH_POWER = new Set(
  (
    'open exec eval compile input breakpoint getattr setattr delattr globals locals vars memoryview type object super ' +
    'import from class def lambda del global nonlocal try except finally raise with while yield async await return'
  ).split(' ')
)

/** Windows PowerShell 5.1 (and 7 before 7.3) hands `'print("a")'` on as `print(a)`: every text becomes program. That may
 *  only ever give words that mean nothing, never a name the script uses or one of Python's own strong words. */
export function textsStayHarmlessAsProgram(code: string): boolean {
  if (code.includes('\\"')) {
    return false
  }
  let isText = false
  let plain = ''
  const letters: { ch: string; isText: boolean }[] = []
  for (const ch of code) {
    if (ch === '"') {
      isText = !isText
      // The `r` of `r"C:\x"` is no name.
      plain = isText ? plain.replace(/(^|\W)[rbf]{1,2}$/i, '$1') : plain
      continue
    }
    if (ch === '#' && !isText) {
      return false
    }
    plain += isText ? ' ' : ch
    // Python reads wide letters as the plain ones.
    for (const same of ch.normalize('NFKC')) {
      letters.push({ ch: same, isText })
    }
  }
  if (isText) {
    return false
  }
  const used = new Set(plain.match(/[A-Za-z_]\w*/g) ?? [])
  const program = letters.map(({ ch }) => (ch.length === 1 ? ch : '?')).join('')
  return [...program.matchAll(/[A-Za-z_]\w*/g)].every(({ 0: word, index }) => {
    if (!letters.slice(index, index + word.length).some((letter) => letter.isText)) {
      return true
    }
    if (word.includes('__') || WORDS_WITH_POWER.has(word)) {
      return false
    }
    // In `a.txt` only `a` could be a name of the script, and that word was looked at by itself.
    const isEndingOfText =
      program[index - 1] === '.' &&
      letters[index - 1]?.isText === true &&
      letters[index - 2]?.isText === true &&
      /\w/.test(program[index - 2] ?? '')
    // A `\\d` outside quotes is no Python at all: nothing of the script would run.
    const breaksProgram = program[index - 1] === '\\' && letters[index - 1]?.isText === true
    return isEndingOfText || breaksProgram || !used.has(word)
  })
}

/** What cmd.exe would start another program at: `'` quotes nothing there, only `"` does. */
export function startsProgramInCmd(code: string): boolean {
  return /[&|]/.test(code.replace(/"[^"]*"/g, ''))
}
