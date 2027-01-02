// Models cannot count letters by themselves, so with "at most 50 characters" they write a small script, and a script asks
// the owner. Nobody is asked for that: the length of a text in the command is told at once, that of a file by reading it.
import { describeTextLength } from './pelago-direct-text-length'

const SCRIPT_RE = /(?:^|[\s"'&;(])(?:python3?|py|node|powershell|pwsh)(?:\.exe)?["']?\s|\[regex\]::|Measure-Object|\bGet-Content\b|^\s*["'(]/i
const COUNTS_RE = /\blen\s*\(|\.(?:Length|Count|length)\b|Measure-Object/
/** Takes the Chinese characters of a text apart from the rest: only a count of letters does that. */
const HAN_RANGE_RE = /\\*u4e00|\u4e00-[\u9fa5\u9fff\u9fd5]|Script=Han/i
const LETTERS_RE = /-(?:Character|Word)\b|\blen\s*\(\s*re\.sub\(/i
const TEXT_FILE_RE = /[^\s"'`(),;=]+\.(?:md|markdown|txt|docx)\b/i
const READS_FILE_RE = /\bopen\s*\(|read_text|read_bytes|readFile|ReadAllText|Get-Content|\bgc\s|ZipFile|Document\s*\(/i
/** Whatever changes, sends or starts something is no mere count and is judged as before. */
const DOES_MORE_RE =
  /\bwrite(?:_text|_bytes|lines|File)?\s*\(|open\s*\([^)]*,\s*(?:mode\s*=\s*)?["'][^"']*[wax+]|\b(?:requests|urllib|socket|http|subprocess|shutil|exec|eval|child_process|fetch|ComObject)\b|\bos\.(?:system|popen|remove|unlink|rename|replace|mkdir|makedirs)|\.(?:unlink|rename|save)\s*\(|\b(?:Set|Add|Clear|Remove|Move|Copy|Rename|New|Start|Stop|Invoke)-[A-Z]|Out-File|(?<![-=<])>(?!=)\s*[\w"'$.\\/]/i
const LITERAL_RE = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g
const HAN_RE = /\p{Script=Han}/gu
const MIN_HAN = 8

/** The text that is counted: the longest piece in quotes that is written language, no path and no code. */
function countedText(command: string): string | null {
  let longest: string | null = null
  // The code itself stands in quotes, so the pieces inside it are looked at as well.
  const inner = /\s-c(?:ommand)?\s+["']([\s\S]*)["']\s*$/i.exec(command)?.[1]
  for (const source of inner === undefined ? [command] : [inner.replace(/\\(["'])/g, '$1')]) {
    for (const found of source.matchAll(LITERAL_RE)) {
      const text = (found[1] ?? found[2] ?? '').replace(/\\[nrt]/g, '\n')
      const isWriting = (text.match(HAN_RE)?.length ?? 0) >= MIN_HAN && !TEXT_FILE_RE.test(text) && !/[\\/]\S+[\\/]/.test(text)
      if (isWriting && text.length > (longest?.length ?? 0)) {
        longest = text
      }
    }
  }
  return longest
}

/** What to tell the employee instead of asking the owner; null when the command does anything but count a text. */
export function countingReason(command: string, onOtherEngine = false): string | null {
  if (!SCRIPT_RE.test(command) || !COUNTS_RE.test(command) || DOES_MORE_RE.test(command.replace(/->|=>/g, ' '))) {
    return null
  }
  const isFile = READS_FILE_RE.test(command)
  const text = isFile ? null : countedText(command)
  if (text !== null) {
    return `Nothing was run; here is the answer. The text in your command, ${describeTextLength(text)}. A count never needs a script: write the text to a file and the answer says how long it is.`
  }
  if (!isFile || !TEXT_FILE_RE.test(command) || !(HAN_RANGE_RE.test(command) || LETTERS_RE.test(command))) {
    return null
  }
  const read = onOtherEngine ? '`pelago bot doc read --file <path>`' : 'the read_file tool'
  return `Nothing was run. A count never needs a script or your owner's approval: read the file with ${read}. The first lines say how long the text is, how many of it are Chinese characters, and the length with the title and without it.`
}
