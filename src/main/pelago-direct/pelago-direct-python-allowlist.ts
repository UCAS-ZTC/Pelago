// Strict module, builtin, object-method, regex-safety & shadowing allowlists for read-only Python scripts.

const words = (s: string): ReadonlySet<string> => new Set(s.split(' ').filter(Boolean))

export const PY_MAX_RANGE = 10_000_000
export const PY_MAX_SLEEP_SECONDS = 60
export const PY_MAX_STATIC_PATHS = 64
export const PY_MAX_REGEX_LEN = 512

/** Safe pure builtins usable in call position (never `open`, `hasattr`, `eval`, `exec`, `getattr`, `type`). */
export const PY_SAFE_BUILTINS = words(
  'print sum round max min len range sorted abs int float str bool list dict set tuple frozenset ' +
    'zip enumerate divmod any all map filter reversed chr ord ascii repr hex oct bin isinstance hash next slice iter'
)

/** Pure builtins allowed as bare function references passed to `map`, `filter`, `sorted(key=...)`, `defaultdict(...)`. */
export const PY_SAFE_CALLBACK_BUILTINS = words(
  'int float str bool abs len repr ascii round ord chr list set dict tuple Counter'
)

/** Functions of modules that may be handed to another one: they calculate and open nothing. */
export const PY_SAFE_CALLBACK_SYMBOLS: Readonly<Record<string, ReadonlySet<string>>> = {
  math: words('ceil floor trunc sqrt exp log log2 log10 fabs isnan isinf gcd lcm fsum prod'),
  'os.path': words('basename dirname splitext'),
  statistics: words('mean fmean median mode'),
  json: words('loads dumps'),
  collections: words('Counter OrderedDict'),
  unicodedata: words('name category east_asian_width'),
  datetime: words('date datetime timedelta')
}

/** Safe types allowed as the 2nd argument to `isinstance(x, T)`. */
export const PY_SAFE_ISINSTANCE_TYPES = words('int float str bytes bool list dict set tuple')

/** Names that may NEVER be bound or shadowed by user assignments, imports, loop vars, or defs. */
export const PY_RESERVED_BINDINGS = new Set([
  ...PY_SAFE_BUILTINS,
  'open',
  'hasattr',
  'getattr',
  'setattr',
  'delattr',
  'eval',
  'exec',
  'compile',
  'globals',
  'locals',
  'vars',
  'dir',
  'input',
  'breakpoint',
  'type',
  'object',
  'super',
  'bytes',
  'bytearray',
  'memoryview',
  'pow',
  'id',
  'help',
  'exit',
  'quit',
  '__import__',
  'None',
  'True',
  'False'
])

/** Allowed top-level and dotted modules mapped to their strictly permitted exported members. */
export const PY_ALLOWED_MODULES: Readonly<Record<string, ReadonlySet<string>>> = {
  math: words(
    'ceil floor trunc sqrt exp log log2 log10 pow fabs fsum prod gcd lcm hypot fmod ' +
      'isclose isnan isinf pi e tau inf nan sin cos tan asin acos atan atan2 degrees radians comb perm dist'
  ),
  datetime: words('date datetime timedelta timezone time MINYEAR MAXYEAR'),
  calendar: words('isleap leapdays weekday monthrange monthcalendar month_name day_name day_abbr month_abbr mdays'),
  re: words(
    'compile search match fullmatch split findall finditer sub subn escape ' +
      'IGNORECASE I MULTILINE M DOTALL S VERBOSE X ASCII A UNICODE U'
  ),
  csv: words('reader DictReader QUOTE_ALL QUOTE_MINIMAL QUOTE_NONNUMERIC QUOTE_NONE'),
  json: words('loads load dumps'),
  io: words('open StringIO BytesIO'),
  os: words('path listdir getcwd'),
  'os.path': words('exists getsize getmtime basename dirname join splitext'),
  pathlib: words('Path'),
  zipfile: words('ZipFile is_zipfile'),
  'xml.etree': words('ElementTree'),
  'xml.etree.ElementTree': words('fromstring parse'),
  collections: words('Counter defaultdict OrderedDict'),
  statistics: words(
    'mean fmean geometric_mean harmonic_mean median median_low median_high median_grouped ' +
      'mode multimode quantiles pstdev pvariance stdev variance covariance correlation linear_regression'
  ),
  hashlib: words('md5 sha1 sha256'),
  time: words('ctime strftime localtime sleep'),
  unicodedata: words('name category normalize east_asian_width combining bidirectional decimal digit numeric decomposition'),
  string: words('ascii_letters ascii_lowercase ascii_uppercase digits hexdigits octdigits punctuation printable whitespace'),
  textwrap: words('wrap fill shorten dedent indent'),
  itertools: words(
    'chain islice groupby accumulate takewhile dropwhile compress filterfalse starmap zip_longest pairwise batched tee'
  ),
  functools: words('reduce'),
  sys: words('version stdout'),
  docx: words('Document __version__'),
  openpyxl: words('load_workbook __version__'),
  PIL: words('Image'),
  'PIL.Image': words('open __version__')
}

export type PyObjKind =
  | 'generic'
  | 'file'
  | 'path'
  | 'zipfile'
  | 'et'
  | 'docx'
  | 'workbook'
  | 'worksheet'
  | 'image'
  | 'stat'
  | 'sys_stdout'
  | 'hash'

const GENERIC_ATTRS = words(
  // str / bytes / list / dict / set / tuple / numeric
  'items keys values append extend insert pop clear copy update add discard union intersection difference ' +
    'issubset issuperset join split rsplit splitlines partition rpartition strip lstrip rstrip lower upper title ' +
    'capitalize casefold swapcase replace count index rindex find rfind startswith endswith isdigit isalpha ' +
    'isalnum isspace islower isupper isascii isdecimal isnumeric zfill ljust rjust center encode decode ' +
    'sort reverse setdefault fromkeys removeprefix removesuffix ' +
    'real imag bit_length to_bytes is_integer as_integer_ratio ' +
    // datetime / timedelta
    'today now fromisoformat fromtimestamp utcfromtimestamp combine strptime strftime isoformat weekday ' +
    'isoweekday isocalendar toordinal days seconds microseconds total_seconds year month day hour minute second ' +
    'microsecond tzinfo astimezone timestamp utc ' +
    // re Pattern / Match
    'search match fullmatch findall finditer sub subn group groups groupdict start end span pattern flags ' +
    // collections Counter / OrderedDict / StringIO
    'most_common elements total subtract move_to_end getvalue seek tell read readline readlines ' +
    // ElementTree Element & Tree
    'getroot tag text tail attrib find findall findtext iter itertext iterfind ' +
    // ZipInfo
    'filename file_size compress_size date_time is_dir ' +
    // docx paragraphs / runs / tables / sections / style / core_properties / lengths
    'paragraphs tables sections core_properties styles inline_shapes style runs alignment paragraph_format ' +
    'name style_id type font size bold italic underline color rows columns cells ' +
    'page_width page_height left_margin right_margin top_margin bottom_margin header_distance footer_distance ' +
    'orientation header footer first_page_header first_page_footer ' +
    'author title subject created modified last_modified_by keywords category comments pt inches cm mm emu twips ' +
    // openpyxl cells / autofilter / properties / exif
    'coordinate value row column column_letter data_type number_format ref get ' +
    'freeze_panes auto_filter sheetnames active worksheets max_row max_column min_row min_column dimensions ' +
    'cell iter_rows iter_cols merged_cells ' +
    // hashlib
    'hexdigest digest digest_size block_size'
)

/** Per-object-kind strictly permitted read-only methods and properties (never `.save`, `.write*`, `.unlink`, `.extract*`). */
export const PY_OBJECT_ATTRS: Readonly<Record<PyObjKind, ReadonlySet<string>>> = {
  generic: GENERIC_ATTRS,
  file: words('read readline readlines close seek tell readable closed encoding name'),
  path: words(
    'read_text read_bytes open exists is_file is_dir stat name stem suffix suffixes parent parts as_posix iterdir joinpath'
  ),
  zipfile: words('namelist infolist getinfo read open testzip close'),
  et: words('getroot tag text tail attrib get keys items find findall findtext iter itertext iterfind'),
  docx: words('paragraphs tables sections core_properties styles inline_shapes'),
  workbook: words('sheetnames active worksheets properties close'),
  worksheet: words(
    'title max_row max_column min_row min_column dimensions freeze_panes auto_filter cell iter_rows iter_cols values merged_cells'
  ),
  image: words(
    'size width height mode format format_description info getexif getbands n_frames is_animated close'
  ),
  stat: words('st_size st_mtime st_ctime st_atime'),
  sys_stdout: words('reconfigure'),
  hash: words('hexdigest digest update copy digest_size block_size name')
}

/** Files/folders in cwd that could shadow Python startup hooks, shims, or any allowed module & its transitive stdlib deps. */
export const READONLY_PYTHON_STARTUP_SHADOW_RE =
  /^(?:site|sitecustomize|usercustomize|encodings|codecs|io|_io|_pyio|abc|_abc|os|sys|python3?|py)(?:\.|$)/i

export const READONLY_PYTHON_MODULE_SHADOW_RE =
  /^(?:math|_?datetime|_pydatetime|calendar|locale|_strptime|time|re|sre_compile|sre_parse|sre_constants|enum|copyreg|_?functools|types|_?abc|_?operator|reprlib|keyword|_?heapq|_?collections|_collections_abc|_?csv|_?json|_?io|_pyio|codecs|encodings|os|posixpath|ntpath|genericpath|_?stat|pathlib|fnmatch|urllib|zipfile|zlib|bz2|lzma|shutil|_?struct|binascii|threading|xml|pyexpat|statistics|fractions|_?decimal|numbers|random|_?bisect|_?hashlib|_md5|_sha1|_sha256|unicodedata|_?string|textwrap|itertools|sys|warnings|contextlib|copy|weakref|typing|importlib|site|sitecustomize|usercustomize|docx|lxml|openpyxl|et_xmlfile|pil|python3?|py)(?:\.|$)/i

/** Rejects regex patterns prone to catastrophic backtracking (nested quantifiers, quantified alternation, backreferences). */
export function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length === 0 || pattern.length > PY_MAX_REGEX_LEN) {
    return false
  }
  type GroupInfo = { hasQuantifier: boolean; hasAlternation: boolean; hasRepeatUnit: boolean }
  const stack: GroupInfo[] = [{ hasQuantifier: false, hasAlternation: false, hasRepeatUnit: false }]
  let inClass = false
  let prevWasQuantifiable = false
  let prevWasGroup = false
  let lastClosedGroup: GroupInfo | null = null

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!
    if (ch === '\\') {
      const next = pattern[i + 1]
      if (!next) {
        return false
      }
      // Reject numeric backreferences (`\1`..`\9`): NP-complete matching risk.
      if (!inClass && next >= '1' && next <= '9') {
        return false
      }
      i += 1
      prevWasQuantifiable = !inClass
      prevWasGroup = false
      lastClosedGroup = null
      continue
    }
    if (inClass) {
      if (ch === ']') {
        inClass = false
        prevWasQuantifiable = true
        prevWasGroup = false
        lastClosedGroup = null
      }
      continue
    }
    if (ch === '[') {
      inClass = true
      if (pattern[i + 1] === '^') { i += 1 }
      if (pattern[i + 1] === ']') { i += 1 }
      prevWasQuantifiable = false
      prevWasGroup = false
      lastClosedGroup = null
      continue
    }
    if (ch === '(') {
      if (pattern[i + 1] === '?' && pattern[i + 2] === 'P' && pattern[i + 3] === '=') {
        return false
      }
      stack.push({ hasQuantifier: false, hasAlternation: false, hasRepeatUnit: false })
      if (stack.length > 24) { return false }
      prevWasQuantifiable = false
      prevWasGroup = false
      lastClosedGroup = null
      continue
    }
    if (ch === ')') {
      if (stack.length <= 1) { return false }
      const closed = stack.pop()!
      const parent = stack.at(-1)!
      if (closed.hasQuantifier) { parent.hasQuantifier = true }
      if (closed.hasAlternation) { parent.hasAlternation = true }
      if (closed.hasRepeatUnit) { parent.hasRepeatUnit = true }
      lastClosedGroup = closed
      prevWasGroup = true
      prevWasQuantifiable = true
      continue
    }
    if (ch === '|') {
      stack.at(-1)!.hasAlternation = true
      prevWasQuantifiable = false
      prevWasGroup = false
      lastClosedGroup = null
      continue
    }
    if (ch === '*' || ch === '+' || ch === '?' || ch === '{') {
      let isRepeating = ch === '*' || ch === '+'
      let endIdx = i
      if (ch === '{') {
        const closeBrace = pattern.indexOf('}', i + 1)
        if (closeBrace === -1) { return false }
        const body = pattern.slice(i + 1, closeBrace)
        const m = /^(\d+)(?:,(\d*))?$/.exec(body)
        if (!m) {
          prevWasQuantifiable = true
          prevWasGroup = false
          lastClosedGroup = null
          continue
        }
        const min = Number(m[1])
        const max = m[2] === undefined ? min : m[2] === '' ? Infinity : Number(m[2])
        if (min > 1000 || (Number.isFinite(max) && max > 1000)) {
          return false
        }
        isRepeating = max > 1
        endIdx = closeBrace
      }
      if (!prevWasQuantifiable) {
        // Could be `(?...)` group modifier right after `(`; only `?` right after `(` is valid there.
        if (ch === '?' && pattern[i - 1] === '(') {
          prevWasGroup = false
          lastClosedGroup = null
          continue
        }
        return false
      }
      if (pattern[endIdx + 1] === '?' || pattern[endIdx + 1] === '+') {
        endIdx += 1
      }
      if (isRepeating) {
        if (prevWasGroup && lastClosedGroup && (lastClosedGroup.hasQuantifier || lastClosedGroup.hasAlternation)) {
          return false
        }
        stack.at(-1)!.hasQuantifier = true
        stack.at(-1)!.hasRepeatUnit = true
      }
      i = endIdx
      prevWasQuantifiable = false
      prevWasGroup = false
      lastClosedGroup = null
      continue
    }
    prevWasQuantifiable = true
    prevWasGroup = false
    lastClosedGroup = null
  }
  return !inClass && stack.length === 1
}
