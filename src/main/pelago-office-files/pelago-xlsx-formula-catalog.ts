// Function catalog for Excel formulas: evaluated signatures, known-safe pass-throughs, _xlfn. prefixes, and refusals.

/** `each` takes range or scalar, `range` only range, `one` only scalar, `array` allows range expressions. */
export type ArgumentKind = 'each' | 'range' | 'one' | 'array'

export type FormulaSignature = {
  least: number
  most: number
  kind: (index: number) => ArgumentKind
  pairsFrom?: number
}

const one: FormulaSignature['kind'] = () => 'one'
const each: FormulaSignature['kind'] = () => 'each'
const range: FormulaSignature['kind'] = () => 'range'
const array: FormulaSignature['kind'] = () => 'array'

const sig = (least: number, most: number, kind: FormulaSignature['kind'] = one, pairsFrom?: number): FormulaSignature => ({
  least,
  most,
  kind,
  ...(pairsFrom !== undefined ? { pairsFrom } : {})
})

const aggregate = sig(1, 255, each)
const criteriaIf = sig(2, 3, (i) => (i === 1 ? 'one' : 'range'))
const criteriaIfs = sig(3, 255, (i) => (i > 0 && i % 2 === 0 ? 'one' : 'range'), 1)

export const EVALUATED_FUNCTIONS: Readonly<Record<string, FormulaSignature>> = {
  SUM: aggregate,
  AVERAGE: aggregate,
  COUNT: aggregate,
  COUNTA: aggregate,
  MIN: aggregate,
  MAX: aggregate,
  AND: aggregate,
  OR: aggregate,
  XOR: aggregate,
  NOT: sig(1, 1),
  ROUND: sig(2, 2),
  ROUNDUP: sig(2, 2),
  ROUNDDOWN: sig(2, 2),
  INT: sig(1, 1),
  TRUNC: sig(1, 2),
  MOD: sig(2, 2),
  CEILING: sig(2, 2),
  FLOOR: sig(2, 2),
  'CEILING.MATH': sig(1, 3),
  'FLOOR.MATH': sig(1, 3),
  ABS: sig(1, 1),
  POWER: sig(2, 2),
  SQRT: sig(1, 1),
  PRODUCT: aggregate,
  PI: sig(0, 0),
  SIGN: sig(1, 1),
  EXP: sig(1, 1),
  LN: sig(1, 1),
  LOG: sig(1, 2),
  LOG10: sig(1, 1),
  RAND: sig(0, 0),
  TODAY: sig(0, 0),
  NOW: sig(0, 0),
  MEDIAN: aggregate,
  LARGE: sig(2, 2, (i) => (i === 0 ? 'each' : 'one')),
  SMALL: sig(2, 2, (i) => (i === 0 ? 'each' : 'one')),
  RANK: sig(2, 3, (i) => (i === 1 ? 'range' : 'one')),
  'RANK.EQ': sig(2, 3, (i) => (i === 1 ? 'range' : 'one')),
  SUMPRODUCT: sig(1, 255, array),
  STDEV: aggregate,
  'STDEV.S': aggregate,
  'STDEV.P': aggregate,
  VAR: aggregate,
  'VAR.S': aggregate,
  'VAR.P': aggregate,
  COUNTBLANK: sig(1, 1, range),
  IF: sig(2, 3),
  IFS: sig(2, 254, one, 0),
  SWITCH: sig(3, 254),
  IFERROR: sig(2, 2),
  IFNA: sig(2, 2),
  ISBLANK: sig(1, 1),
  ISNUMBER: sig(1, 1),
  ISTEXT: sig(1, 1),
  ISERROR: sig(1, 1),
  ISNA: sig(1, 1),
  NA: sig(0, 0),
  SUMIF: criteriaIf,
  SUMIFS: criteriaIfs,
  AVERAGEIF: criteriaIf,
  AVERAGEIFS: criteriaIfs,
  MAXIFS: criteriaIfs,
  MINIFS: criteriaIfs,
  COUNTIF: sig(2, 2, (i) => (i === 1 ? 'one' : 'range')),
  COUNTIFS: sig(2, 254, (i) => (i % 2 === 1 ? 'one' : 'range'), 0),
  VLOOKUP: sig(3, 4, (i) => (i === 1 ? 'range' : 'one')),
  HLOOKUP: sig(3, 4, (i) => (i === 1 ? 'range' : 'one')),
  XLOOKUP: sig(3, 6, (i) => (i === 1 || i === 2 ? 'range' : 'one')),
  INDEX: sig(2, 3, (i) => (i === 0 ? 'range' : 'one')),
  MATCH: sig(2, 3, (i) => (i === 1 ? 'range' : 'one')),
  CHOOSE: sig(2, 255, (i) => (i === 0 ? 'one' : 'each')),
  ROW: sig(0, 1, range),
  COLUMN: sig(0, 1, range),
  ROWS: sig(1, 1, range),
  COLUMNS: sig(1, 1, range),
  CONCAT: aggregate,
  CONCATENATE: sig(1, 255),
  TEXTJOIN: sig(3, 255, (i) => (i < 2 ? 'one' : 'each')),
  LEFT: sig(1, 2),
  RIGHT: sig(1, 2),
  MID: sig(3, 3),
  LEN: sig(1, 1),
  TRIM: sig(1, 1),
  UPPER: sig(1, 1),
  LOWER: sig(1, 1),
  SUBSTITUTE: sig(3, 4),
  FIND: sig(2, 3),
  SEARCH: sig(2, 3),
  VALUE: sig(1, 1),
  TEXT: sig(2, 2),
  DATE: sig(3, 3),
  YEAR: sig(1, 1),
  MONTH: sig(1, 1),
  DAY: sig(1, 1),
  WEEKDAY: sig(1, 2),
  WEEKNUM: sig(1, 2),
  EOMONTH: sig(2, 2),
  EDATE: sig(2, 2),
  DATEDIF: sig(3, 3),
  DAYS: sig(2, 2),
  NETWORKDAYS: sig(2, 3, (i) => (i === 2 ? 'each' : 'one')),
  WORKDAY: sig(2, 3, (i) => (i === 2 ? 'each' : 'one'))
}

/** Known-safe Excel built-in functions written as-is (without cached values) for Excel to calculate on open. */
export const PASSTHROUGH_FUNCTIONS: ReadonlySet<string> = new Set([
  // Financial
  'PMT', 'IPMT', 'PPMT', 'PV', 'FV', 'FVSCHEDULE', 'NPV', 'XNPV', 'IRR', 'MIRR', 'XIRR',
  'NPER', 'RATE', 'EFFECT', 'NOMINAL', 'SLN', 'SYD', 'DB', 'DDB', 'VDB', 'CUMIPMT', 'CUMPRINC',
  'PDURATION', 'RRI', 'PRICE', 'YIELD', 'DURATION', 'MDURATION', 'ACCRINT', 'ACCRINTM', 'DISC',
  'INTRATE', 'RECEIVED', 'TBILLEQ', 'TBILLPRICE', 'TBILLYIELD', 'DOLLARDE', 'DOLLARFR',
  'COUPDAYBS', 'COUPDAYS', 'COUPDAYSNC', 'COUPNCD', 'COUPNUM', 'COUPPCD', 'ISPMT',
  'PRICEDISC', 'PRICEMAT', 'YIELDDISC', 'YIELDMAT', 'AMORDEGRC', 'AMORLINC',
  'ODDFPRICE', 'ODDFYIELD', 'ODDLPRICE', 'ODDLYIELD',
  // Math & trigonometry
  'SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN', 'ATAN2', 'SINH', 'COSH', 'TANH',
  'ASINH', 'ACOSH', 'ATANH', 'SEC', 'CSC', 'COT', 'SECH', 'CSCH', 'COTH', 'ACOT', 'ACOTH',
  'DEGREES', 'RADIANS', 'FACT', 'FACTDOUBLE', 'COMBIN', 'COMBINA', 'PERMUT', 'PERMUTATIONA',
  'GCD', 'LCM', 'EVEN', 'ODD', 'MROUND', 'QUOTIENT', 'RANDBETWEEN', 'RANDARRAY',
  'SUMSQ', 'SUMX2MY2', 'SUMX2PY2', 'SUMXMY2', 'SERIESSUM', 'SQRTPI', 'MULTINOMIAL',
  'SUBTOTAL', 'AGGREGATE', 'ROMAN', 'ARABIC', 'BASE', 'DECIMAL',
  'ISO.CEILING', 'MDETERM', 'MINVERSE', 'MMULT', 'MUNIT', 'SEQUENCE',
  // Statistical
  'STDEVA', 'STDEVPA', 'STDEVP', 'VARA', 'VARPA', 'VARP', 'AVERAGEA', 'MINA', 'MAXA',
  'GEOMEAN', 'HARMEAN', 'TRIMMEAN', 'MODE', 'MODE.SNGL', 'MODE.MULT',
  'PERCENTILE', 'PERCENTILE.INC', 'PERCENTILE.EXC', 'PERCENTRANK', 'PERCENTRANK.INC', 'PERCENTRANK.EXC',
  'QUARTILE', 'QUARTILE.INC', 'QUARTILE.EXC', 'RANK.AVG',
  'CORREL', 'COVAR', 'COVARIANCE.P', 'COVARIANCE.S', 'PEARSON', 'RSQ', 'SLOPE', 'INTERCEPT', 'STEYX',
  'FORECAST', 'FORECAST.LINEAR', 'TREND', 'GROWTH', 'LINEST', 'LOGEST', 'FREQUENCY',
  'AVEDEV', 'DEVSQ', 'KURT', 'SKEW', 'SKEW.P', 'STANDARDIZE',
  'CONFIDENCE', 'CONFIDENCE.NORM', 'CONFIDENCE.T', 'NORM.DIST', 'NORM.INV', 'NORM.S.DIST', 'NORM.S.INV',
  'NORMDIST', 'NORMINV', 'NORMSDIST', 'NORMSINV', 'T.DIST', 'T.DIST.2T', 'T.DIST.RT', 'T.INV', 'T.INV.2T',
  'T.TEST', 'TDIST', 'TINV', 'TTEST', 'CHISQ.DIST', 'CHISQ.DIST.RT', 'CHISQ.INV', 'CHISQ.INV.RT', 'CHISQ.TEST',
  'F.DIST', 'F.DIST.RT', 'F.INV', 'F.INV.RT', 'F.TEST', 'BINOM.DIST', 'BINOM.DIST.RANGE', 'BINOM.INV',
  'BINOMDIST', 'POISSON', 'POISSON.DIST', 'EXPON.DIST', 'EXPONDIST', 'GAMMA', 'GAMMA.DIST', 'GAMMA.INV',
  'GAMMALN', 'GAMMALN.PRECISE', 'BETA.DIST', 'BETA.INV', 'WEIBULL', 'WEIBULL.DIST',
  'LOGNORM.DIST', 'LOGNORM.INV', 'NEGBINOM.DIST', 'HYPGEOM.DIST', 'Z.TEST', 'PHI', 'GAUSS',
  'FISHER', 'FISHERINV', 'PROB',
  // Dynamic array, lookup & functional
  'FILTER', 'SORT', 'SORTBY', 'UNIQUE', 'XMATCH', 'LOOKUP', 'TRANSPOSE', 'AREAS',
  'FORMULATEXT',
  // Text, date/time, info, database & engineering
  'PROPER', 'REPT', 'REPLACE', 'EXACT', 'CLEAN', 'CHAR', 'CODE', 'UNICHAR', 'UNICODE',
  'DOLLAR', 'FIXED', 'T', 'N', 'NUMBERVALUE',
  'LEFTB', 'RIGHTB', 'MIDB', 'LENB', 'FINDB', 'SEARCHB', 'REPLACEB',
  'ASC', 'DBCS', 'BAHTTEXT',
  'TIME', 'HOUR', 'MINUTE', 'SECOND', 'DATEVALUE', 'TIMEVALUE', 'DAYS360', 'YEARFRAC',
  'ISOWEEKNUM', 'NETWORKDAYS.INTL', 'WORKDAY.INTL',
  'ISERR', 'ISLOGICAL', 'ISNONTEXT', 'ISREF', 'ISEVEN', 'ISODD', 'ISFORMULA', 'ERROR.TYPE', 'TYPE',
  'TRUE', 'FALSE',
  'DSUM', 'DAVERAGE', 'DCOUNT', 'DCOUNTA', 'DMAX', 'DMIN', 'DPRODUCT', 'DGET', 'DSTDEV', 'DSTDEVP', 'DVAR', 'DVARP',
  'CONVERT', 'DELTA', 'GESTEP', 'ERF', 'ERF.PRECISE', 'ERFC', 'ERFC.PRECISE',
  'BIN2DEC', 'BIN2HEX', 'BIN2OCT', 'DEC2BIN', 'DEC2HEX', 'DEC2OCT',
  'HEX2BIN', 'HEX2DEC', 'HEX2OCT', 'OCT2BIN', 'OCT2DEC', 'OCT2HEX',
  'BITAND', 'BITOR', 'BITXOR', 'BITLSHIFT', 'BITRSHIFT',
  'COMPLEX', 'IMREAL', 'IMAGINARY', 'IMABS', 'IMARGUMENT', 'IMCONJUGATE',
  'IMSUM', 'IMSUB', 'IMPRODUCT', 'IMDIV', 'IMPOWER', 'IMSQRT'
])

/** MS-XLSX future functions that require `_xlfn._xlws.` in OOXML `<f>` text. */
const XLFN_XLWS_FUNCTIONS = new Set(['FILTER', 'SORT'])

/** MS-XLSX future functions (Excel 2010+) that require `_xlfn.` in OOXML `<f>` text. */
const XLFN_FUNCTIONS = new Set([
  'CEILING.MATH', 'FLOOR.MATH', 'RANK.EQ', 'RANK.AVG', 'MAXIFS', 'MINIFS', 'IFS', 'SWITCH', 'XOR',
  'XLOOKUP', 'XMATCH', 'CONCAT', 'TEXTJOIN', 'IFNA', 'DAYS', 'ISOWEEKNUM',
  'STDEV.S', 'STDEV.P', 'VAR.S', 'VAR.P',
  'PDURATION', 'RRI', 'SEC', 'CSC', 'COT', 'SECH', 'CSCH', 'COTH', 'ACOT', 'ACOTH',
  'COMBINA', 'PERMUTATIONA', 'RANDARRAY', 'AGGREGATE', 'ARABIC', 'BASE', 'DECIMAL',
  'ISO.CEILING', 'MUNIT', 'SEQUENCE', 'MODE.SNGL', 'MODE.MULT',
  'PERCENTILE.INC', 'PERCENTILE.EXC', 'PERCENTRANK.INC', 'PERCENTRANK.EXC',
  'QUARTILE.INC', 'QUARTILE.EXC', 'COVARIANCE.P', 'COVARIANCE.S', 'FORECAST.LINEAR', 'SKEW.P',
  'CONFIDENCE.NORM', 'CONFIDENCE.T', 'NORM.DIST', 'NORM.INV', 'NORM.S.DIST', 'NORM.S.INV',
  'T.DIST', 'T.DIST.2T', 'T.DIST.RT', 'T.INV', 'T.INV.2T', 'T.TEST',
  'CHISQ.DIST', 'CHISQ.DIST.RT', 'CHISQ.INV', 'CHISQ.INV.RT', 'CHISQ.TEST',
  'F.DIST', 'F.DIST.RT', 'F.INV', 'F.INV.RT', 'F.TEST',
  'BINOM.DIST', 'BINOM.DIST.RANGE', 'BINOM.INV', 'POISSON.DIST', 'EXPON.DIST',
  'GAMMA', 'GAMMA.DIST', 'GAMMA.INV', 'GAMMALN.PRECISE', 'BETA.DIST', 'BETA.INV',
  'WEIBULL.DIST', 'LOGNORM.DIST', 'LOGNORM.INV', 'NEGBINOM.DIST', 'HYPGEOM.DIST',
  'Z.TEST', 'PHI', 'GAUSS', 'SORTBY', 'UNIQUE', 'FORMULATEXT',
  'UNICHAR', 'UNICODE', 'NUMBERVALUE', 'ISFORMULA', 'ERF.PRECISE', 'ERFC.PRECISE',
  'BITAND', 'BITOR', 'BITXOR', 'BITLSHIFT', 'BITRSHIFT'
])

/** Only the newest Excel knows them: another one shows `#NAME?`, and LET without its own marks makes a file that
 *  Excel does not open at all. */
const NEWEST_EXCEL_FUNCTIONS = new Set([
  'LET', 'LAMBDA', 'MAP', 'REDUCE', 'SCAN', 'BYROW', 'BYCOL', 'MAKEARRAY', 'ISOMITTED',
  'HSTACK', 'VSTACK', 'TOCOL', 'TOROW', 'WRAPCOLS', 'WRAPROWS', 'TAKE', 'DROP', 'CHOOSEROWS', 'CHOOSECOLS', 'EXPAND',
  'TEXTBEFORE', 'TEXTAFTER', 'TEXTSPLIT', 'VALUETOTEXT', 'ARRAYTOTEXT', 'GROUPBY', 'PIVOTBY', 'TRIMRANGE'
])
/** Their answer fills several cells. As a plain cell formula Excel shows the first of them and says nothing. */
const SPILLING_FUNCTIONS = new Set([
  'FILTER', 'SORT', 'SORTBY', 'UNIQUE', 'SEQUENCE', 'RANDARRAY', 'TRANSPOSE', 'MMULT', 'MINVERSE', 'MUNIT',
  'FREQUENCY', 'LINEST', 'LOGEST', 'MODE.MULT'
])
/** Make one value of many, so a spilling function may stand directly inside them. */
const FOLDING_FUNCTIONS = new Set([
  'SUM', 'AVERAGE', 'COUNT', 'COUNTA', 'MIN', 'MAX', 'PRODUCT', 'MEDIAN', 'LARGE', 'SMALL', 'SUMPRODUCT',
  'STDEV', 'STDEV.S', 'STDEV.P', 'VAR', 'VAR.S', 'VAR.P', 'TEXTJOIN', 'CONCAT', 'ROWS', 'COLUMNS', 'INDEX', 'MATCH'
])

/** `parent` is the function whose argument this one is; null when there is none. */
export function spillRefusal(canonicalUpper: string, parent: string | null): string | null {
  // TRANSPOSE shows an error inside another function too, unless the cell is marked as an array.
  const contained =
    canonicalUpper !== 'TRANSPOSE' && parent !== null && (FOLDING_FUNCTIONS.has(parent) || SPILLING_FUNCTIONS.has(parent))
  return !SPILLING_FUNCTIONS.has(canonicalUpper) || contained
    ? null
    : `${canonicalUpper} fills several cells, and only the first would show. Write the resulting rows as values, or put it directly inside a function that makes one value of them, such as SUM or TEXTJOIN.`
}

const EXTERNAL_DATA_FUNCTIONS = new Set(['WEBSERVICE', 'FILTERXML', 'ENCODEURL', 'IMAGE', 'RTD', 'STOCKHISTORY'])
const EXTERNAL_EXEC_FUNCTIONS = new Set(['CALL', 'REGISTER', 'REGISTER.ID', 'EXEC', 'SQL.REQUEST'])
const DYNAMIC_REF_FUNCTIONS = new Set(['INDIRECT', 'OFFSET'])
const HOST_INFO_FUNCTIONS = new Set(['INFO', 'CELL'])

const ALL_ALLOWED_NAMES: readonly string[] = [
  ...Object.keys(EVALUATED_FUNCTIONS),
  ...PASSTHROUGH_FUNCTIONS
]

export function stripXlfnPrefix(upperName: string): string {
  if (upperName.startsWith('_XLFN._XLWS.')) { return upperName.slice(12) }
  if (upperName.startsWith('_XLFN.')) { return upperName.slice(6) }
  return upperName
}

export function toXmlFunctionName(canonicalUpper: string): string {
  if (XLFN_XLWS_FUNCTIONS.has(canonicalUpper)) { return `_xlfn._xlws.${canonicalUpper}` }
  if (XLFN_FUNCTIONS.has(canonicalUpper)) { return `_xlfn.${canonicalUpper}` }
  return canonicalUpper
}

export function refusalReasonForFunction(canonicalUpper: string, shownName: string): string | null {
  if (canonicalUpper === 'HYPERLINK') {
    return `the function ${shownName} is not available because clickable formula links are blocked; write the web address as plain text or Markdown instead.`
  }
  if (NEWEST_EXCEL_FUNCTIONS.has(canonicalUpper)) {
    return `the function ${shownName} is not available because only the newest Excel knows it; use helper cells with ordinary functions instead.`
  }
  if (EXTERNAL_DATA_FUNCTIONS.has(canonicalUpper)) {
    return `the function ${shownName} is not available because formulas cannot fetch data or images from outside this workbook.`
  }
  if (EXTERNAL_EXEC_FUNCTIONS.has(canonicalUpper)) {
    return `the function ${shownName} is not available because formulas cannot run external programs or system calls.`
  }
  if (canonicalUpper.startsWith('CUBE')) {
    return `the function ${shownName} is not available because external data-cube connections are blocked.`
  }
  if (DYNAMIC_REF_FUNCTIONS.has(canonicalUpper)) {
    return `the function ${shownName} is not available because dynamic references can point outside the expected cells; use direct cell references or INDEX/MATCH instead.`
  }
  if (HOST_INFO_FUNCTIONS.has(canonicalUpper)) {
    return `the function ${shownName} is not available because formulas cannot inspect file paths or computer information.`
  }
  return null
}

function editDistance(a: string, b: string): number {
  const m = a.length
  const n = b.length
  const prev = Array.from({ length: n + 1 }, (_, j) => j)
  const curr = Array.from<number>({ length: n + 1 }).fill(0)
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost)
    }
    for (let j = 0; j <= n; j += 1) { prev[j] = curr[j]! }
  }
  return prev[n]!
}

/** Suggests up to `maxCount` closest valid Excel function names for an unrecognized function. */
export function suggestClosestFunctions(rawName: string, maxCount = 5): string[] {
  const clean = stripXlfnPrefix(rawName.toUpperCase()).replace(/[^A-Z0-9]/g, '')
  if (!clean) { return [] }
  const maxDist = Math.max(2, Math.floor(clean.length / 2))
  const scored: { name: string; score: number }[] = []
  for (const candidate of ALL_ALLOWED_NAMES) {
    const norm = candidate.replace(/[^A-Z0-9]/g, '')
    const dist = editDistance(clean, norm)
    const isPrefix = norm.startsWith(clean) || (clean.length >= 3 && clean.startsWith(norm))
    if (dist <= maxDist || (clean.length >= 3 && isPrefix)) {
      const score = dist - (isPrefix ? 1.5 : 0) - (norm[0] === clean[0] ? 0.25 : 0)
      scored.push({ name: candidate, score })
    }
  }
  scored.sort((a, b) => a.score - b.score || a.name.length - b.name.length || a.name.localeCompare(b.name))
  return scored.slice(0, maxCount).map((entry) => entry.name)
}
