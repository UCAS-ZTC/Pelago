// Comprehensive table-driven reference-shifting test suite (>= 75 cases) for XLSX row/col/sheet edits.
import { describe, expect, it } from 'vitest'
import {
  expandSharedFormula,
  formatExcelSheetPrefix,
  shiftA1Range,
  shiftFormulaReferences,
  shiftSqrefList,
  type RefShiftOp
} from './pelago-xlsx-ref-shift'

type FormulaCase = {
  label: string
  formula: string
  currentSheet: string | null
  op: RefShiftOp
  expected: string
  refError?: boolean
  sheetOrder?: readonly string[]
}

const SHEET_ORDER = ['Sales', 'Summary', '2026 Q4', 'A1', "O'Neil & Co"] as const

const FORMULA_CASES: readonly FormulaCase[] = [
  // 1-10: Row insertions (relative, absolute, mixed $, ranges, whole rows/cols)
  {
    label: 'insert row before single relative cell shifts down',
    formula: 'B5+C6',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 5, count: 2 },
    expected: 'B7+C8'
  },
  {
    label: 'insert row preserves cell strictly above insertion point',
    formula: 'B4+B5',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 5, count: 2 },
    expected: 'B4+B7'
  },
  {
    label: 'insert row shifts absolute $B$5 just like Excel while keeping $',
    formula: '$B$5+$B5+B$5',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 3, count: 4 },
    expected: '$B$9+$B9+B$9'
  },
  {
    label: 'insert row inside range expands bottom endpoint',
    formula: 'SUM(B2:B10)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 5, count: 3 },
    expected: 'SUM(B2:B13)'
  },
  {
    label: 'insert row at top boundary of range shifts whole range down',
    formula: 'SUM($B$2:$B$10)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 2, count: 2 },
    expected: 'SUM($B$4:$B$12)'
  },
  {
    label: 'insert row at bottom row of range expands range',
    formula: 'SUM(B2:B10)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 10, count: 1 },
    expected: 'SUM(B2:B11)'
  },
  {
    label: 'insert row right after range leaves range unchanged without expandEndRow',
    formula: 'SUM(B2:B10)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 11, count: 2 },
    expected: 'SUM(B2:B10)'
  },
  {
    label: 'append_rows expandEndRow expands SUM range ending at boundary',
    formula: 'SUM(B2:B10)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 11, count: 2, expandEndRow: 10 },
    expected: 'SUM(B2:B12)'
  },
  {
    label: 'append_rows expandEndRow expands 1-row colon range B2:B2',
    formula: 'SUM(B2:B2)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 3, count: 2, expandEndRow: 2 },
    expected: 'SUM(B2:B4)'
  },
  {
    label: 'append_rows expandEndRow does NOT expand non-colon single cell reference',
    formula: 'B10*1.1',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 11, count: 2, expandEndRow: 10 },
    expected: 'B10*1.1'
  },
  // 11-22: Whole rows, whole columns, reversed ranges, mixed $ on ranges
  {
    label: 'insert row shifts whole-row range 3:8 inside',
    formula: 'SUM(3:8)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 5, count: 2 },
    expected: 'SUM(3:10)'
  },
  {
    label: 'insert row shifts whole-row range $5:$7 down',
    formula: 'SUM($5:$7)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 2, count: 3 },
    expected: 'SUM($8:$10)'
  },
  {
    label: 'insert row leaves whole-column A:A untouched',
    formula: 'SUM(A:A)+SUM($B:$D)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 2, count: 5 },
    expected: 'SUM(A:A)+SUM($B:$D)'
  },
  {
    label: 'insert row handles reversed range B10:B2 preserving $',
    formula: 'SUM($B10:B$2)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 5, count: 2 },
    expected: 'SUM($B12:B$2)'
  },
  {
    label: 'delete single row shifts cells below up',
    formula: 'A2+A6+A10',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [4] },
    expected: 'A2+A5+A9'
  },
  {
    label: 'delete referenced single cell turns it into #REF!',
    formula: 'A2+B5',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [5] },
    expected: 'A2+#REF!',
    refError: true
  },
  {
    label: 'delete referenced absolute single cell $B$5 turns into #REF!',
    formula: 'IFERROR($B$5*2,0)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [5] },
    expected: 'IFERROR(#REF!*2,0)',
    refError: true
  },
  {
    label: 'delete top row of multi-row range shrinks range without #REF!',
    formula: 'SUM(B5:B8)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [5] },
    expected: 'SUM(B5:B7)'
  },
  {
    label: 'delete bottom row of multi-row range shrinks range without #REF!',
    formula: 'SUM(B5:B8)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [8] },
    expected: 'SUM(B5:B7)'
  },
  {
    label: 'delete middle row of multi-row range shrinks range without #REF!',
    formula: 'SUM(B5:B8)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [6] },
    expected: 'SUM(B5:B7)'
  },
  {
    label: 'delete multiple contiguous rows inside range shrinks properly',
    formula: 'SUM(B3:B10)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [5, 6, 7] },
    expected: 'SUM(B3:B7)'
  },
  {
    label: 'delete non-contiguous rows before, inside, and at end of range',
    formula: 'SUM(B3:B7)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [2, 5, 7] },
    expected: 'SUM(B2:B4)'
  },
  // 23-34: Full range deletions, whole-row deletions, column inserts & deletes
  {
    label: 'delete all rows of range B5:B6 turns into #REF!',
    formula: 'SUM(B5:B6)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [5, 6] },
    expected: 'SUM(#REF!)',
    refError: true
  },
  {
    label: 'delete single row of 1-row colon range B5:B5 turns into #REF!',
    formula: 'SUM(B5:B5)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [5] },
    expected: 'SUM(#REF!)',
    refError: true
  },
  {
    label: 'delete whole row 5 referenced by 5:5 turns into #REF!',
    formula: 'SUM(5:5)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [5] },
    expected: 'SUM(#REF!)',
    refError: true
  },
  {
    label: 'delete row 5 from whole-row range 5:7 shrinks to 5:6',
    formula: 'SUM(5:7)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [5] },
    expected: 'SUM(5:6)'
  },
  {
    label: 'delete row leaves whole-column B:D untouched',
    formula: 'SUM(B:D)',
    currentSheet: 'Sales',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [2, 3] },
    expected: 'SUM(B:D)'
  },
  {
    label: 'insert column C shifts C and D right, keeps A and B',
    formula: 'A2+B2+C2+$D$2',
    currentSheet: 'Sales',
    op: { kind: 'insert_col', sheet: 'Sales', at: 2 },
    expected: 'A2+B2+D2+$E$2'
  },
  {
    label: 'insert column inside horizontal range B2:E2 expands to B2:F2',
    formula: 'SUM(B2:E2)',
    currentSheet: 'Sales',
    op: { kind: 'insert_col', sheet: 'Sales', at: 3 },
    expected: 'SUM(B2:F2)'
  },
  {
    label: 'insert column shifts whole-column range C:E to D:F',
    formula: 'SUM(C:E)',
    currentSheet: 'Sales',
    op: { kind: 'insert_col', sheet: 'Sales', at: 2 },
    expected: 'SUM(D:F)'
  },
  {
    label: 'insert column inside whole-column range B:D expands to B:E',
    formula: 'SUM($B:$D)',
    currentSheet: 'Sales',
    op: { kind: 'insert_col', sheet: 'Sales', at: 2 },
    expected: 'SUM($B:$E)'
  },
  {
    label: 'insert column crosses Z -> AA cleanly',
    formula: 'Z5+AA5',
    currentSheet: 'Sales',
    op: { kind: 'insert_col', sheet: 'Sales', at: 25 },
    expected: 'AA5+AB5'
  },
  {
    label: 'delete column shifts right columns left and keeps left columns',
    formula: 'A2+C2+$D$2',
    currentSheet: 'Sales',
    op: { kind: 'delete_col', sheet: 'Sales', col: 1 },
    expected: 'A2+B2+$C$2'
  },
  {
    label: 'delete column referenced directly turns into #REF!',
    formula: 'A2+B2',
    currentSheet: 'Sales',
    op: { kind: 'delete_col', sheet: 'Sales', col: 1 },
    expected: 'A2+#REF!',
    refError: true
  },
  // 35-46: Partial/full col deletions, cross-sheet & quoted sheet names
  {
    label: 'delete whole-column A:A turns into #REF!',
    formula: 'SUM(A:A)',
    currentSheet: 'Sales',
    op: { kind: 'delete_col', sheet: 'Sales', col: 0 },
    expected: 'SUM(#REF!)',
    refError: true
  },
  {
    label: 'delete leftmost col of B:D shrinks to B:C',
    formula: 'SUM(B:D)',
    currentSheet: 'Sales',
    op: { kind: 'delete_col', sheet: 'Sales', col: 1 },
    expected: 'SUM(B:C)'
  },
  {
    label: 'delete middle col of B:D shrinks to B:C',
    formula: 'SUM(B:D)',
    currentSheet: 'Sales',
    op: { kind: 'delete_col', sheet: 'Sales', col: 2 },
    expected: 'SUM(B:C)'
  },
  {
    label: 'delete rightmost col of B:D shrinks to B:C',
    formula: 'SUM(B:D)',
    currentSheet: 'Sales',
    op: { kind: 'delete_col', sheet: 'Sales', col: 3 },
    expected: 'SUM(B:C)'
  },
  {
    label: 'delete col Z shifts AA back to Z',
    formula: 'AA10',
    currentSheet: 'Sales',
    op: { kind: 'delete_col', sheet: 'Sales', col: 25 },
    expected: 'Z10'
  },
  {
    label: 'delete col leaves whole-row range 2:5 untouched',
    formula: 'SUM(2:5)',
    currentSheet: 'Sales',
    op: { kind: 'delete_col', sheet: 'Sales', col: 1 },
    expected: 'SUM(2:5)'
  },
  {
    label: 'cross-sheet unquoted ref shifts when target sheet matches',
    formula: 'SUM(Sales!B2:B10)+B2',
    currentSheet: 'Summary',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 5, count: 2 },
    expected: 'SUM(Sales!B2:B12)+B2'
  },
  {
    label: 'cross-sheet unquoted ref untouched when another sheet changes',
    formula: 'SUM(Sales!B2:B10)+B2',
    currentSheet: 'Summary',
    op: { kind: 'insert_rows', sheet: 'Summary', at: 1, count: 2 },
    expected: 'SUM(Sales!B2:B10)+B4'
  },
  {
    label: 'cross-sheet quoted name with spaces shifts accurately',
    formula: "SUM('2026 Q4'!$B$2:$B$10)",
    currentSheet: 'Summary',
    op: { kind: 'insert_rows', sheet: '2026 Q4', at: 3, count: 2 },
    expected: "SUM('2026 Q4'!$B$2:$B$12)"
  },
  {
    label: 'cross-sheet quoted name with escaped apostrophe shifts accurately',
    formula: "SUM('O''Neil & Co'!B2:B5)",
    currentSheet: 'Summary',
    op: { kind: 'delete_rows', sheet: "O'Neil & Co", rows: [3] },
    expected: "SUM('O''Neil & Co'!B2:B4)"
  },
  {
    label: 'cross-sheet deleted single cell turns whole ref into #REF!',
    formula: "'2026 Q4'!$C$5*2",
    currentSheet: 'Summary',
    op: { kind: 'delete_rows', sheet: '2026 Q4', rows: [5] },
    expected: '#REF!*2',
    refError: true
  },
  {
    label: 'cross-sheet repeated prefix Sales!A2:Sales!A5 shrinks on partial delete',
    formula: 'SUM(Sales!A2:Sales!A5)',
    currentSheet: 'Summary',
    op: { kind: 'delete_rows', sheet: 'Sales', rows: [2] },
    expected: 'SUM(Sales!A2:Sales!A4)'
  },
  // 47-58: Cell-like function names, cell-like sheet names, strings, numbers, identifiers
  {
    label: 'function LOG10 does not shift as cell LOG10',
    formula: 'LOG10(A5)+LOG(A5,10)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 1, count: 3 },
    expected: 'LOG10(A8)+LOG(A8,10)'
  },
  {
    label: 'function ATAN2 does not shift as cell ATAN2',
    formula: 'ATAN2(A2,B2)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 1, count: 2 },
    expected: 'ATAN2(A4,B4)'
  },
  {
    label: 'engineering functions BIN2HEX, DEC2BIN, OCT2HEX, HEX2DEC never shift',
    formula: 'BIN2HEX(A2)&DEC2BIN(B2)&OCT2HEX(C2)&HEX2DEC(D2)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 1, count: 5 },
    expected: 'BIN2HEX(A7)&DEC2BIN(B7)&OCT2HEX(C7)&HEX2DEC(D7)'
  },
  {
    label: 'DAYS360 and SUMX2MY2 and SUMX2PY2 never shift',
    formula: 'DAYS360(A2,B2)+SUMX2MY2(C2:C5,D2:D5)+SUMX2PY2(C2:C5,D2:D5)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 3, count: 2 },
    expected: 'DAYS360(A2,B2)+SUMX2MY2(C2:C7,D2:D7)+SUMX2PY2(C2:C7,D2:D7)'
  },
  {
    label: 'dotted and _xlfn functions T.DIST.2T and _xlfn.XLOOKUP never shift',
    formula: '_xlfn.XLOOKUP(A2,B2:B5,C2:C5)+T.DIST.2T(D2,2)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 2, count: 1 },
    expected: '_xlfn.XLOOKUP(A3,B3:B6,C3:C6)+T.DIST.2T(D3,2)'
  },
  {
    label: 'quoted sheet named like cell A1 does NOT shift sheet name',
    formula: "'A1'!B2+'A1'!$C$5",
    currentSheet: 'Summary',
    op: { kind: 'insert_rows', sheet: 'A1', at: 1, count: 2 },
    expected: "'A1'!B4+'A1'!$C$7"
  },
  {
    label: 'unquoted sheet named Q1 does NOT shift sheet name Q1',
    formula: 'SUM(Q1!B2:B5)',
    currentSheet: 'Summary',
    op: { kind: 'insert_rows', sheet: 'Q1', at: 2, count: 3 },
    expected: 'SUM(Q1!B5:B8)'
  },
  {
    label: 'string literal containing A1 and B2:C5 is NEVER touched',
    formula: 'IF(A2="A1","Sheet1!B2:C5","""A1""")',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 1, count: 4 },
    expected: 'IF(A6="A1","Sheet1!B2:C5","""A1""")'
  },
  {
    label: 'scientific notation 1E2 and 2.5E10 never shift as cell E2/E10',
    formula: 'A2*1E2+2.5E10+1e-3',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 1, count: 5 },
    expected: 'A7*1E2+2.5E10+1e-3'
  },
  {
    label: 'named ranges resembling cells (DATA1, A1_Total, ITEM_B2) never shift',
    formula: 'DATA1+A1_Total+ITEM_B2+B2',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 1, count: 2 },
    expected: 'DATA1+A1_Total+ITEM_B2+B4'
  },
  {
    label: 'structured table ref Table1[Amount] stays intact while normal ref shifts',
    formula: 'SUM(Table1[Amount])+C5',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 2, count: 3 },
    expected: 'SUM(Table1[Amount])+C8'
  },
  {
    label: 'external workbook refs [1]Sales!A1 and [other.xlsx]Sales!A1 stay intact',
    formula: "'[other.xlsx]Sales'!A1+[1]Sales!B2+C3",
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 1, count: 2 },
    expected: "'[other.xlsx]Sales'!A1+[1]Sales!B2+C5"
  },
  // 59-72: 3D sheet spans, sheet renames, case-insensitivity, existing #REF!, complex expressions
  {
    label: '3D sheet range shifts when an intermediate sheet changes',
    formula: "SUM('Sales:2026 Q4'!B2:B5)",
    currentSheet: 'A1',
    op: { kind: 'insert_rows', sheet: 'Summary', at: 3, count: 2 },
    expected: "SUM('Sales:2026 Q4'!B2:B7)",
    sheetOrder: SHEET_ORDER
  },
  {
    label: 'rename sheet simple to simple',
    formula: 'SUM(Sales!B2:B10)+Sales!C1',
    currentSheet: 'Summary',
    op: { kind: 'rename_sheet', from: 'Sales', to: 'Revenue' },
    expected: 'SUM(Revenue!B2:B10)+Revenue!C1'
  },
  {
    label: 'rename sheet simple to name with spaces adds quotes',
    formula: 'SUM(Sales!B2:B10)',
    currentSheet: 'Summary',
    op: { kind: 'rename_sheet', from: 'Sales', to: 'Dec Sales' },
    expected: "SUM('Dec Sales'!B2:B10)"
  },
  {
    label: 'rename sheet simple to cell-like name Q1 adds quotes',
    formula: 'Sales!B2',
    currentSheet: 'Summary',
    op: { kind: 'rename_sheet', from: 'Sales', to: 'Q1' },
    expected: "'Q1'!B2"
  },
  {
    label: 'rename sheet simple to name with apostrophe doubles apostrophe',
    formula: 'Sales!B2',
    currentSheet: 'Summary',
    op: { kind: 'rename_sheet', from: 'Sales', to: "Bob's" },
    expected: "'Bob''s'!B2"
  },
  {
    label: 'rename sheet quoted to simple removes unnecessary quotes',
    formula: "SUM('2026 Q4'!$A$2:$A$5)",
    currentSheet: 'Summary',
    op: { kind: 'rename_sheet', from: '2026 Q4', to: 'QFour' },
    expected: 'SUM(QFour!$A$2:$A$5)'
  },
  {
    label: 'rename sheet is case-insensitive and skips strings containing old name',
    formula: 'IF(sales!A1="Sales!A1",SALES!B2,0)',
    currentSheet: 'Summary',
    op: { kind: 'rename_sheet', from: 'Sales', to: '盘点表' },
    expected: 'IF(盘点表!A1="Sales!A1",盘点表!B2,0)'
  },
  {
    label: 'rename sheet updates 3D sheet range bound',
    formula: 'SUM(Sales:Summary!B2:B5)',
    currentSheet: 'A1',
    op: { kind: 'rename_sheet', from: 'Sales', to: 'Dec Sales' },
    expected: "SUM('Dec Sales:Summary'!B2:B5)"
  },
  {
    label: 'existing #REF! literal does not trigger spurious refError on unrelated shift',
    formula: 'IFERROR(#REF!,B5)',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 2, count: 1 },
    expected: 'IFERROR(#REF!,B6)',
    refError: false
  },
  {
    label: 'SUMIFS with mixed whole columns and relative cells shifts cleanly',
    formula: "SUMIFS('2026 Q4'!$E:$E,'2026 Q4'!$A:$A,A2,'2026 Q4'!$B:$B,\"East\")",
    currentSheet: 'Summary',
    op: { kind: 'insert_col', sheet: '2026 Q4', at: 1 },
    expected: "SUMIFS('2026 Q4'!$F:$F,'2026 Q4'!$A:$A,A2,'2026 Q4'!$C:$C,\"East\")"
  },
  {
    label: 'INDEX/MATCH cross-sheet column delete shrinks lookup table and shifts match col',
    formula: 'INDEX(Sales!$B$2:$E$10,MATCH(A2,Sales!$A$2:$A$10,0),2)',
    currentSheet: 'Summary',
    op: { kind: 'delete_col', sheet: 'Sales', col: 2 },
    expected: 'INDEX(Sales!$B$2:$D$10,MATCH(A2,Sales!$A$2:$A$10,0),2)'
  },
  {
    label: 'leading-zero identifier A01 is not treated as cell A1',
    formula: 'A01+A1',
    currentSheet: 'Sales',
    op: { kind: 'insert_rows', sheet: 'Sales', at: 1, count: 1 },
    expected: 'A01+A2'
  },
  {
    label: 'multi-column range A2:C5 deleting col A shrinks to A2:B5',
    formula: 'SUM(A2:C5)',
    currentSheet: 'Sales',
    op: { kind: 'delete_col', sheet: 'Sales', col: 0 },
    expected: 'SUM(A2:B5)'
  },
  {
    label: 'single-column range B2:B5 deleting col B turns into #REF!',
    formula: 'SUM(B2:B5)',
    currentSheet: 'Sales',
    op: { kind: 'delete_col', sheet: 'Sales', col: 1 },
    expected: 'SUM(#REF!)',
    refError: true
  },
  {
    label: 'multi-sheet definedName expression with comma-separated print areas shifts all areas',
    formula: "'Sales'!$A$1:$D$10,'Sales'!$A$15:$D$20",
    currentSheet: null,
    op: { kind: 'insert_rows', sheet: 'Sales', at: 5, count: 2 },
    expected: "'Sales'!$A$1:$D$12,'Sales'!$A$17:$D$22"
  },
  {
    label: 'sheet-unqualified ref in workbook-level definedName (currentSheet=null) does not shift',
    formula: 'B2:B5',
    currentSheet: null,
    op: { kind: 'insert_rows', sheet: 'Sales', at: 1, count: 2 },
    expected: 'B2:B5'
  },
  {
    label: 'Chinese sheet name unquoted shifts properly on row delete',
    formula: 'SUM(每日营业额!E4:E34)',
    currentSheet: '汇总',
    op: { kind: 'delete_rows', sheet: '每日营业额', rows: [10, 11] },
    expected: 'SUM(每日营业额!E4:E32)'
  }
]

describe('shiftFormulaReferences table-driven suite', () => {
  it('has at least 60 distinct cases', () => {
    expect(FORMULA_CASES.length).toBeGreaterThanOrEqual(60)
  })

  it.each(FORMULA_CASES)('$label', (tc) => {
    const res = shiftFormulaReferences(tc.formula, tc.currentSheet, tc.op, tc.sheetOrder)
    expect(res.formula).toBe(tc.expected)
    expect(res.refError).toBe(tc.refError === true)
    expect(res.changed).toBe(tc.expected !== tc.formula)
  })
})

describe('expandSharedFormula, formatExcelSheetPrefix, shiftA1Range & shiftSqrefList', () => {
  it.each([
    ['A2*B2', 3, 0, 'A5*B5'],
    ['$A2*B$1', 3, 2, '$A5*D$1'],
    ['SUM($B$2:B2)+LOG10(C2)+1E2', 4, 0, 'SUM($B$2:B6)+LOG10(C6)+1E2'],
    ['IF(A2="B2",\'Q1\'!C2,0)', 2, 1, 'IF(B4="B2",\'Q1\'!D4,0)'],
    ['SUM(2:2)+SUM(A:A)', 3, 1, 'SUM(5:5)+SUM(B:B)'],
    ['A1', -1, 0, '#REF!']
  ])('expandSharedFormula(%s, %d, %d) -> %s', (master, dr, dc, expected) => {
    expect(expandSharedFormula(master, dr, dc)).toBe(expected)
  })

  it('quotes sheet names according to Excel rules', () => {
    expect(formatExcelSheetPrefix('Sales')).toBe('Sales!')
    expect(formatExcelSheetPrefix('盘点表')).toBe('盘点表!')
    expect(formatExcelSheetPrefix('2026 Q4')).toBe("'2026 Q4'!")
    expect(formatExcelSheetPrefix('A1')).toBe("'A1'!")
    expect(formatExcelSheetPrefix('R1C1')).toBe("'R1C1'!")
    expect(formatExcelSheetPrefix('TRUE')).toBe("'TRUE'!")
    expect(formatExcelSheetPrefix("O'Neil")).toBe("'O''Neil'!")
  })

  it('shifts standalone A1 ranges, drops 1x1 merges when requested, and filters sqref lists', () => {
    expect(
      shiftA1Range('A1:B1', { kind: 'delete_col', sheet: 'S', col: 1 }, { dropIfSingleCell: true })
    ).toEqual({ ref: null, changed: true, deleted: true })
    expect(
      shiftA1Range('A1:C1', { kind: 'insert_col', sheet: 'S', at: 3, expandEndCol: 2 })
    ).toEqual({ ref: 'A1:D1', changed: true, deleted: false })
    expect(
      shiftSqrefList('B2:B5 D5:D5', { kind: 'delete_rows', sheet: 'S', rows: [5] })
    ).toEqual({ sqref: 'B2:B4', changed: true })
    expect(
      shiftSqrefList('D5', { kind: 'delete_rows', sheet: 'S', rows: [5] })
    ).toEqual({ sqref: null, changed: true })
  })
})
