// Reads a command line the way a shell does: quotes, escapes, comments, here-documents, `$(...)`, redirections.
// sh and PowerShell differ mostly in the escape character, so the same line can be read either way.

import { type HereDocumentSign, hereDocumentEnd, hereDocumentSign } from './pelago-direct-here-document'

/** A `$` that stands for itself, as in single quotes. */
export const LITERAL_DOLLAR = '\uE000'
/** Text that is known only when the command runs, such as `$(date)`. */
const UNKNOWN_TEXT = '$_'
const MAX_DEPTH = 12
const POSIX_ESCAPED = '\'"$\x60 ;&|()<>#*?{}[]!~\\'

export type ShellEscape = '\\' | '\x60'
export type TextSpan = { start: number; end: number }
export type ShellWord = TextSpan & {
  text: string
  /** The whole word stood in quotes. */
  quoted: boolean
}
export type RawCommand = {
  /** What stands between this command and the one before it, such as `&&` or `|`. */
  before: string
  words: ShellWord[]
  /** Files it reads or writes by redirection. */
  targets: string[]
  /** Text it is given on the spot: a here-document or a PowerShell here-string. */
  bodies: (TextSpan & { text: string })[]
  /** Commands inside `$(...)`, `<(...)` or backticks. */
  inner: RawCommand[]
}
export type ShellReading = {
  commands: RawCommand[]
  comments: TextSpan[]
  /** False when a quote or bracket stays open: then this shell would read the line differently, or refuse it. */
  complete: boolean
}

const emptyCommand = (before: string): RawCommand => ({
  before,
  words: [],
  targets: [],
  bodies: [],
  inner: []
})
const isEmpty = ({ words, targets, bodies, inner }: RawCommand): boolean =>
  words.length + targets.length + bodies.length + inner.length === 0

class ShellReader {
  readonly comments: TextSpan[] = []
  complete = true
  private index = 0
  private waiting: { command: RawCommand; sign: HereDocumentSign }[] = []

  constructor(
    private readonly text: string,
    private readonly escape: ShellEscape
  ) {}

  private match(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = this.index
    return pattern.exec(this.text)
  }

  /** Reads up to the closing `)` or backtick, or to the end of the line. */
  read(closer: '' | ')' | '\x60', depth = 0): RawCommand[] {
    const { text, escape } = this
    const found: RawCommand[] = []
    let current = emptyCommand('')
    let word = ''
    let started = false
    let quoted = false
    let wordStart = 0
    let next: 'word' | 'target' | 'text' = 'word'
    let brackets = 0
    let blocks = 0
    let wordBraces = 0

    const add = (part: string, isQuoted = false, start = this.index): void => {
      quoted = started ? quoted && isQuoted : isQuoted
      if (!started) {
        started = true
        wordStart = start
      }
      word += part
    }
    const endWord = (): void => {
      if (started) {
        const span = { text: word, start: wordStart, end: this.index }
        if (next === 'target') {
          current.targets.push(word)
        } else if (next === 'text') {
          current.bodies.push(span)
        } else {
          current.words.push({ ...span, quoted })
        }
        next = 'word'
      }
      word = ''
      started = false
      wordBraces = 0
    }
    const endCommand = (separator: string): void => {
      endWord()
      next = 'word'
      if (isEmpty(current)) {
        current.before += separator
        return
      }
      found.push(current)
      // A folder entered inside `$(...)` is left again.
      current = emptyCommand((current.inner.length > 0 ? ')' : '') + separator)
    }
    const readInner = (innerCloser: ')' | '\x60'): void => {
      if (depth >= MAX_DEPTH) {
        this.complete = false
        this.index = text.length
        return
      }
      current.inner.push(...this.read(innerCloser, depth + 1))
    }

    while (this.index < text.length) {
      const start = this.index
      const char = text[start]!
      const following = text[start + 1] ?? ''
      if (char === closer && brackets === 0) {
        endCommand('')
        this.index += 1
        return found
      }
      const lineEnd = this.match(/[\\\x60^]\r?\n/y)
      if (lineEnd && (char === escape || (escape === '\x60' && (char === '^' || !started)))) {
        this.index += lineEnd[0].length
        if (escape === '\x60') {
          endWord()
        }
      } else if (char === '\n') {
        endWord()
        this.index += 1
        this.readHereDocuments(depth)
        endCommand('\n')
      } else if (/\s/.test(char)) {
        endWord()
        this.index += 1
      } else if (char === '#' && !started) {
        this.skipComment('\n')
      } else if (char === '<' && following === '#' && text.includes('#>', start)) {
        endWord()
        this.skipComment('#>')
      } else if (char === '@' && !started && this.match(/@(['"])[ \t]*\r?\n/y)) {
        const value = this.readHereString(current, readInner)
        add(value, true, start)
      } else if (char === "'") {
        const end = text.indexOf("'", start + 1)
        this.complete &&= end !== -1
        this.index = end === -1 ? text.length : end + 1
        add(text.slice(start + 1, end === -1 ? undefined : end).replaceAll('$', LITERAL_DOLLAR), true, start)
      } else if (char === '"') {
        this.index += 1
        const value = this.readExpandable(() => text[this.index] === '"', readInner)
        this.complete &&= this.index < text.length
        this.index += 1
        add(value, true, start)
      } else if (char === escape && (escape === '\x60' || POSIX_ESCAPED.includes(following))) {
        this.index += 2
        add(following === '$' ? LITERAL_DOLLAR : following, false, start)
      } else if (char === '\x60') {
        this.index += 1
        readInner('\x60')
        add(UNKNOWN_TEXT, false, start)
      } else if (char === '^' && escape === '\x60' && started && /\w/.test(following)) {
        this.index += 1
      } else if (char === '$' && following === '(') {
        this.index += 2
        readInner(')')
        add(UNKNOWN_TEXT, false, start)
      } else if (char === '$' && this.match(/\$\{([\w:]+)\}/y)) {
        const [whole, name] = this.match(/\$\{([\w:]+)\}/y)!
        this.index += whole.length
        add(`$${name}`, false, start)
      } else if (/[<>]/.test(char) || (char === '&' && following === '>')) {
        if (!started || quoted || !/^[\d*]$/.test(word)) {
          endWord()
        }
        word = ''
        started = false
        if (this.beginHereDocument(current)) {
          continue
        }
        const sign = this.match(/&?[<>]+(?:&(?:\d|-)?|\|)?/y)![0]
        this.index += sign.length
        if (text[this.index] === '(') {
          this.index += 1
          readInner(')')
        } else if (!/&[\d-]$/.test(sign)) {
          next = sign === '<<<' ? 'text' : 'target'
        }
      } else if (/[;&|()]/.test(char)) {
        this.index += 1
        endCommand(char)
        brackets = Math.max(0, brackets + (char === '(' ? 1 : char === ')' ? -1 : 0))
      } else if (char === '{' && !started && following === '}') {
        add('{}')
        this.index += 2
      } else if (char === '{' && (!started || (escape === '\x60' && !/[@$]$/.test(word)))) {
        this.index += 1
        endCommand(char)
        blocks += 1
      } else if (char === '}' && wordBraces === 0 && blocks > 0) {
        this.index += 1
        endCommand(char)
        blocks -= 1
      } else {
        add(char)
        wordBraces = Math.max(0, wordBraces + (char === '{' ? 1 : char === '}' ? -1 : 0))
        this.index += 1
      }
    }
    endCommand('')
    this.complete &&= closer === ''
    return found
  }

  private skipComment(end: '\n' | '#>'): void {
    const start = this.index
    const found = this.text.indexOf(end, start)
    this.index = found === -1 ? this.text.length : end === '\n' ? found : found + end.length
    this.comments.push({ start, end: this.index })
  }

  /** Text in which `$(...)` still runs. */
  private readExpandable(ends: () => boolean, readInner: (closer: ')' | '\x60') => void): string {
    const { text, escape } = this
    let value = ''
    while (this.index < text.length && !ends()) {
      const char = text[this.index]!
      const following = text[this.index + 1] ?? ''
      if (char === escape && following && (escape === '\x60' || '"\\$\x60\n'.includes(following))) {
        value += following === '$' ? LITERAL_DOLLAR : following
        this.index += 2
      } else if (char === '$' && following === '(') {
        this.index += 2
        readInner(')')
        value += UNKNOWN_TEXT
      } else if (char === '\x60' && escape !== '\x60') {
        this.index += 1
        readInner('\x60')
        value += UNKNOWN_TEXT
      } else {
        value += char
        this.index += 1
      }
    }
    return value.replace(/\$\{([\w:]+)\}/g, '$$$1')
  }

  /** PowerShell's `@'` ... `'@`, each on a line of its own. */
  private readHereString(
    command: RawCommand,
    readInner: (closer: ')' | '\x60') => void
  ): string {
    const [opening, quote] = this.match(/@(['"])[ \t]*\r?\n/y)!
    const start = this.index + opening.length
    // An empty text closes on the very next line.
    const found = this.text.indexOf(`\n${quote}@`, start - 1)
    const end = found === -1 ? this.text.length : Math.max(start, found)
    this.complete &&= found !== -1
    this.index = start
    const value =
      quote === '"'
        ? this.readExpandable(() => this.index >= end, readInner)
        : this.text.slice(start, end).replaceAll('$', LITERAL_DOLLAR)
    this.index = found === -1 ? this.text.length : found + 3
    command.bodies.push({ start, end, text: value })
    return value
  }

  private beginHereDocument(command: RawCommand): boolean {
    const sign = hereDocumentSign(this.text, this.index)
    // `$((1<<n))` has no such line and is no here-document.
    if (!sign || !hereDocumentEnd(this.text, sign, this.index)) {
      return false
    }
    this.waiting.push({ command, sign })
    this.index += sign.length
    return true
  }

  private readHereDocuments(depth: number): void {
    const documents = this.waiting
    this.waiting = []
    for (const { command, sign } of documents) {
      const start = this.index
      const last = hereDocumentEnd(this.text, sign, start)
      if (!last) {
        this.complete = false
        return
      }
      const value = sign.expands
        ? this.readExpandable(
            () => this.index >= last.start,
            (closer) => command.inner.push(...this.read(closer, depth + 1))
          )
        : this.text.slice(start, last.start).replaceAll('$', LITERAL_DOLLAR)
      command.bodies.push({ start, end: last.start, text: value })
      this.index = Math.min(this.text.length, last.end)
    }
  }
}

export function readShell(text: string, escape: ShellEscape): ShellReading {
  const reader = new ShellReader(text, escape)
  const commands = reader.read('')
  return { commands, comments: reader.comments, complete: reader.complete }
}
