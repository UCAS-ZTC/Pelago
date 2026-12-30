// Evaluates Excel text functions (CONCAT, CONCATENATE, TEXTJOIN, LEFT/RIGHT/MID, LEN, TRIM, FIND/SEARCH, VALUE).
import type { FormulaNode } from './pelago-xlsx-formula-parser'
import { LAST_COLUMN, LAST_ROW, type FormulaRange } from './pelago-xlsx-formula-tokens'
import {
  CannotEvaluate,
  ExcelError,
  parseValueText,
  readPattern,
  toBoolean,
  toNumber,
  toText,
  type CellValue
} from './pelago-xlsx-values'

const MAX_TEXT_LEN = 32_767

export type TextAccess = {
  evaluate: (node: FormulaNode) => CellValue
  cell: (sheet: number, row: number, column: number) => CellValue
  resolveRange: (node: FormulaNode) => FormulaRange | null
  cells: (range: FormulaRange, added?: boolean) => Generator<CellValue>
}

function searchWildcardIndex(pattern: string, text: string, start0: number): number {
  if (pattern === '') {
    return start0
  }
  const lowerText = text.toLowerCase()
  if (!/[*?~]/.test(pattern)) {
    return lowerText.indexOf(pattern.toLowerCase(), start0)
  }
  const parts = readPattern(pattern)
  const segments: { one: boolean; text: string }[][] = [[]]
  for (const part of parts) {
    if (part.any) {
      segments.push([])
    } else {
      segments.at(-1)!.push(part)
    }
  }
  const chars = [...lowerText]
  const matchSegAt = (seg: readonly { one: boolean; text: string }[], at: number): boolean => {
    if (at + seg.length > chars.length) {
      return false
    }
    for (let i = 0; i < seg.length; i += 1) {
      const p = seg[i]!
      if (!p.one && p.text !== chars[at + i]) {
        return false
      }
    }
    return true
  }
  const first = segments[0]!
  const rest = segments.slice(1).filter((seg) => seg.length > 0)
  const findRest = (from: number): boolean => {
    let cursor = from
    for (const seg of rest) {
      let found = -1
      for (let pos = cursor; pos + seg.length <= chars.length; pos += 1) {
        if (matchSegAt(seg, pos)) {
          found = pos
          break
        }
      }
      if (found < 0) {
        return false
      }
      cursor = found + seg.length
    }
    return true
  }
  if (first.length === 0) {
    return findRest(start0) ? start0 : -1
  }
  for (let pos = start0; pos + first.length <= chars.length; pos += 1) {
    if (matchSegAt(first, pos) && findRest(pos + first.length)) {
      return pos
    }
  }
  return -1
}

function evalSubstitute(args: readonly FormulaNode[], ctx: TextAccess): CellValue {
  const text = toText(ctx.evaluate(args[0]!))
  const oldText = toText(ctx.evaluate(args[1]!))
  const newText = toText(ctx.evaluate(args[2]!))
  if (text instanceof ExcelError) { return text }
  if (oldText instanceof ExcelError) { return oldText }
  if (newText instanceof ExcelError) { return newText }
  if (args.length < 4 || args[3]!.kind === 'omitted') {
    return oldText === '' ? text : text.split(oldText).join(newText)
  }
  const instRaw = toNumber(ctx.evaluate(args[3]!))
  if (instRaw instanceof ExcelError) { return instRaw }
  const inst = Math.trunc(instRaw)
  if (inst < 1) {
    return new ExcelError('#VALUE!')
  }
  if (oldText === '') {
    return text
  }
  let pos = 0
  let seen = 0
  while (pos <= text.length) {
    const idx = text.indexOf(oldText, pos)
    if (idx === -1) {
      return text
    }
    seen += 1
    if (seen === inst) {
      return text.slice(0, idx) + newText + text.slice(idx + oldText.length)
    }
    pos = idx + oldText.length
  }
  return text
}

function evalJoin(args: readonly FormulaNode[], ctx: TextAccess, isTextJoin: boolean): CellValue {
  let delim = ''
  let ignoreEmpty = false
  let startIdx = 0
  if (isTextJoin) {
    const d = toText(ctx.evaluate(args[0]!))
    if (d instanceof ExcelError) { return d }
    const ig = toBoolean(ctx.evaluate(args[1]!))
    if (ig instanceof ExcelError) { return ig }
    delim = d
    ignoreEmpty = ig
    startIdx = 2
  }
  const pieces: string[] = []
  let totalLen = 0
  for (let i = startIdx; i < args.length; i += 1) {
    const arg = args[i]!
    const range = ctx.resolveRange(arg)
    if (range) {
      if (isTextJoin && !ignoreEmpty) {
        const total = (range.bottom - range.top + 1) * (range.right - range.left + 1)
        if (range.bottom === LAST_ROW || range.right === LAST_COLUMN || total > 50_000) {
          throw new CannotEvaluate()
        }
        for (let r = range.top; r <= range.bottom; r += 1) {
          for (let c = range.left; c <= range.right; c += 1) {
            const s = toText(ctx.cell(range.sheet, r, c))
            if (s instanceof ExcelError) { return s }
            totalLen += s.length + (pieces.length > 0 ? delim.length : 0)
            if (totalLen > MAX_TEXT_LEN) { return new ExcelError('#VALUE!') }
            pieces.push(s)
          }
        }
        continue
      }
      for (const val of ctx.cells(range)) {
        const s = toText(val)
        if (s instanceof ExcelError) { return s }
        if (isTextJoin && ignoreEmpty && s === '') { continue }
        totalLen += s.length + (pieces.length > 0 ? delim.length : 0)
        if (totalLen > MAX_TEXT_LEN) { return new ExcelError('#VALUE!') }
        pieces.push(s)
      }
    } else {
      const s = toText(ctx.evaluate(arg))
      if (s instanceof ExcelError) { return s }
      if (isTextJoin && ignoreEmpty && s === '') { continue }
      totalLen += s.length + (pieces.length > 0 ? delim.length : 0)
      if (totalLen > MAX_TEXT_LEN) { return new ExcelError('#VALUE!') }
      pieces.push(s)
    }
  }
  return pieces.join(delim)
}

/** Evaluates text function calls, or returns `undefined` if `name` is not handled here. */
export function evalTextFormulaCall(
  name: string,
  args: readonly FormulaNode[],
  ctx: TextAccess
): CellValue | undefined {
  switch (name) {
    case 'CONCAT':
    case 'TEXTJOIN':
      return evalJoin(args, ctx, name === 'TEXTJOIN')
    case 'CONCATENATE': {
      let out = ''
      for (const arg of args) {
        const s = toText(ctx.evaluate(arg))
        if (s instanceof ExcelError) { return s }
        out += s
        if (out.length > MAX_TEXT_LEN) { return new ExcelError('#VALUE!') }
      }
      return out
    }
    case 'LEFT':
    case 'RIGHT': {
      const s = toText(ctx.evaluate(args[0]!))
      if (s instanceof ExcelError) { return s }
      const n = args.length > 1 ? toNumber(ctx.evaluate(args[1]!)) : 1
      if (n instanceof ExcelError) { return n }
      const count = Math.trunc(n)
      if (count < 0) { return new ExcelError('#VALUE!') }
      return name === 'LEFT' ? s.slice(0, count) : count === 0 ? '' : s.slice(-count)
    }
    case 'MID': {
      const s = toText(ctx.evaluate(args[0]!))
      const startRaw = toNumber(ctx.evaluate(args[1]!))
      const countRaw = toNumber(ctx.evaluate(args[2]!))
      if (s instanceof ExcelError) { return s }
      if (startRaw instanceof ExcelError) { return startRaw }
      if (countRaw instanceof ExcelError) { return countRaw }
      const start = Math.trunc(startRaw)
      const count = Math.trunc(countRaw)
      if (start < 1 || count < 0) { return new ExcelError('#VALUE!') }
      return s.slice(start - 1, start - 1 + count)
    }
    case 'LEN': {
      const s = toText(ctx.evaluate(args[0]!))
      return s instanceof ExcelError ? s : s.length
    }
    case 'TRIM': {
      const s = toText(ctx.evaluate(args[0]!))
      // Excel TRIM strips only ASCII spaces (0x20), preserving tabs, line breaks, and NBSP.
      return s instanceof ExcelError ? s : s.replace(/^ +| +$/g, '').replace(/ {2,}/g, ' ')
    }
    case 'UPPER':
    case 'LOWER': {
      const s = toText(ctx.evaluate(args[0]!))
      return s instanceof ExcelError ? s : name === 'UPPER' ? s.toUpperCase() : s.toLowerCase()
    }
    case 'SUBSTITUTE':
      return evalSubstitute(args, ctx)
    case 'FIND':
    case 'SEARCH': {
      const needle = toText(ctx.evaluate(args[0]!))
      const hay = toText(ctx.evaluate(args[1]!))
      if (needle instanceof ExcelError) { return needle }
      if (hay instanceof ExcelError) { return hay }
      const startRaw = args.length > 2 ? toNumber(ctx.evaluate(args[2]!)) : 1
      if (startRaw instanceof ExcelError) { return startRaw }
      const start = Math.trunc(startRaw)
      if (start < 1 || start > hay.length + 1) { return new ExcelError('#VALUE!') }
      const idx =
        name === 'FIND'
          ? hay.indexOf(needle, start - 1)
          : searchWildcardIndex(needle, hay, start - 1)
      return idx < 0 ? new ExcelError('#VALUE!') : idx + 1
    }
    case 'VALUE': {
      const raw = ctx.evaluate(args[0]!)
      if (raw instanceof ExcelError || typeof raw === 'number') { return raw }
      if (raw === null) { return 0 }
      if (typeof raw === 'boolean') { return new ExcelError('#VALUE!') }
      return parseValueText(raw)
    }
    default:
      return undefined
  }
}
