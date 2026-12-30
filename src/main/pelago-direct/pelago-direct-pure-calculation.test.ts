import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { isPureCalculation } from './pelago-direct-pure-calculation'

const REAL_WEEKLY_PS =
  '$d=@{1=952;2=870;3=788}; $w1=1..3|%{$d[$_]}|Measure-Object -Sum; "W1=$($w1.Sum) TOTAL=$($w1.Sum+$w1.Sum)"'

const ALLOWED: readonly [name: string, command: string][] = [
  ['real weekly PowerShell example from report', REAL_WEEKLY_PS],
  [
    'PowerShell 29-day weekly sum, average, and [math]::Round',
    '$d=@{1=952;2=870;3=788;4=910;5=845;6=760;7=820}; $w1=(1..7|%{$d[$_]}|Measure-Object -Sum).Sum; $avg=[math]::Round($w1/7, 2); "W1=$w1 AVG=$avg"'
  ],
  ['PowerShell arithmetic, comparison, and boolean operators', '$a=10; $b=20; ($a + $b) * 2 -gt 50 -and -not ($a -eq $b)'],
  [
    'PowerShell [math]:: rounding, abs, min, max, and constants',
    '[math]::Max([math]::Abs(-42), [math]::Floor(10.9) + [math]::Ceiling(1.1) + [math]::Truncate(3.7) + [math]::Min(5, 9))'
  ],
  [
    'PowerShell pipeline with Where-Object, Sort-Object, Select-Object, Measure-Object',
    '1..10 | Where-Object { $_ -gt 5 } | Sort-Object -Descending | Select-Object -First 3 | Measure-Object -Sum -Average -Maximum -Minimum'
  ],
  ['PowerShell short aliases % and ?', '1..20 | ? { $_ % 2 -eq 0 } | % { $_ * 3 } | Measure-Object -Sum'],
  ['PowerShell Group-Object, GetEnumerator, and -Property / -ExpandProperty', '$d=@{ a=10; b=20 }; $d.GetEnumerator() | Sort-Object -Property Value -Descending | Group-Object -Property Name | Select-Object -ExpandProperty Count'],
  ['PowerShell -f formatting', '$a=12; $b=30; "{0:N2}" -f ($a / $b)'],
  ['PowerShell Write-Output -NoEnumerate with Chinese label', '$w1=2610; Write-Output -NoEnumerate ("第1周=" + $w1)'],
  ['PowerShell array literals, type casts, and foreach loop', '$s=0; foreach ($x in @(1, 2, 3)) { $s += [int]$x + [double]0.5 }; [decimal]$s + [long]1 + [string]2'],
  ['PowerShell double-quoted $var.Prop and ToString', '$w1=1..3|Measure-Object -Sum; "W1=$w1.Sum"; $w1.Sum.ToString("F2")'],
  ['PowerShell if/elseif/else', '$x=15; if ($x -gt 10) { $x - 5 } elseif ($x -eq 10) { 0 } else { $x + 5 }'],
  [
    'python3 -c dict, generator expression, and f-string with format spec',
    `python3 -c "d={1:952,2:870,3:788}; w1=sum(d[i] for i in range(1,4)); print(f'W1={w1:>6,d} AVG={w1/3:.2f}')"`
  ],
  [
    'python -c builtins round, max, min, len, abs, sorted, divmod, any, all, map, filter, reversed, bool',
    'python -c "nums=[952,-870,788]; pos=list(map(abs, nums)); print(round(sum(pos)/len(pos), 2), min(pos), max(pos), sorted(pos), divmod(10,3), any(pos), all(pos), list(filter(bool, reversed(pos))))"'
  ],
  [
    'py -c zip, enumerate, dict methods, join, split, append, get, set, tuple, lambda',
    `py -c "d={'a':10,'b':20}; xs=[]; xs.append(d.get('a',0)); print(', '.join(f'{k}:{v}' for k,v in sorted(d.items(), key=lambda p: p[1]))); print(len('1,2,3'.split(',')), list(enumerate(d.keys())), set(tuple(zip([1,2],[3,4]))))"`
  ],
  ['python3 -c multi-line for and if block', 'python3 -c "s = 0\nfor i in range(1, 10):\n    if i % 2 == 0:\n        s += i\nprint(s)"'],
  ['python -c two allowed ** exponents up to 64', 'python -c "print(2 ** 64 + 3 ** 4)"'],
]

const DISALLOWED: readonly [name: string, command: string][] = [
  // Only text for PowerShell, a program with its words for Bash
  ['Bash: a quoted program and -f', `'rm' -f 'x'`],
  ['Bash: a quoted program and +', `"rm" + "x"`],
  ['Bash: a quoted program in brackets', `('rm' + 'x')`],
  ['Bash: a quoted program behind !', `! 'rm' 'x'`],
  ['Bash: a quoted program in a block', `{ 'rm' 'x' }`],
  ['Bash: a quoted program inside a string', `"a $('rm' -f 'x')"`],
  ['Bash: a quoted program behind an empty variable', `$a=1; $a 'rm' 'x'`],
  ['Bash: a quoted program glued to an empty variable', `$a=1; $a'rm' + 'x'`],
  ['Bash: a program alone in quotes', `'reboot'`],
  ['Bash: a program behind an empty value', `$a=1; "$a\\reboot"`],
  ['Bash: a program behind an empty value, by its name', `$a=1; "$a" + 1; "reboot$a"`],
  ['Bash: a program file of its own', `'./clean up.sh'`],
  // A second shell, or a shell that drops the quotes
  ['Windows PowerShell drops the quotes: text becomes code', `python -c 'x="print(open(1))"'`],
  ['A shell started by the command itself', 'powershell -NoProfile -Command "1 + 2 * 3"'],
  ['A shell started by the command itself, text becomes code', `pwsh -Command '"a = 1; rm x"'`],
  ['bash started by the command itself', `bash -lc 'python3 -c "print(1)"'`],
  ['cmd.exe reads a python.bat line once more', `python -c "x='a&calc&b'"`],
  // The current folder comes first when Python looks for a module
  ['Python import math', 'python -c "import math; print(math.sqrt(16))"'],
  ['Python import statistics', 'python -c "import statistics"'],
  ['Python from datetime import date', 'python -c "from datetime import date; print(date(2027,2,6))"'],
  // The whole memory at once
  ['PowerShell a very long range', '@(1..999999999)'],
  ['Python a very long range', 'python -c "print(list(range(999999999)))"'],
  ['Python a very far shift', 'python -c "print(1 << 999999999)"'],
  ['PowerShell Get-Content assignment', '$x=Get-Content a'],
  ['PowerShell command inside arithmetic parens', '1+(rm x)'],
  ['PowerShell command substitution inside double quotes', '"$(rm x)"'],
  ['PowerShell multi-statement command inside double quotes "$(1;rm x)"', '"$(1;rm x)"'],
  ['PowerShell non-math static .NET type [IO.File]::ReadAllText', '[IO.File]::ReadAllText("a.txt")'],
  ['PowerShell non-math static .NET type [System.Diagnostics.Process]::Start', '[System.Diagnostics.Process]::Start("calc")'],
  ['PowerShell cast type with :: static call [int]::Parse', '[int]::Parse("1")'],
  ['PowerShell [math]::GetType reflection method', '[math]::GetType()'],
  ['PowerShell reflection method $a.GetType()', '$a=1; $a.GetType()'],
  ['PowerShell intrinsic reflection property $a.psobject', '$a=1; $a.psobject'],
  ['PowerShell double-quoted $var.GetType', '$a=1; "$a.GetType"'],
  ['PowerShell $env: variable read', '$env:PATH'],
  ['PowerShell $env: interpolation inside double quotes', '"$env:SECRET"'],
  ['PowerShell $env: prefix-backtrack bypass inside double quotes', '$en=1; "$env:PATH"'],
  ['PowerShell double-quoted property prefix-backtrack bypass', '$a=1; "$a.SumExtra"'],
  ['PowerShell drive-qualified file variable ${c:\\a}', '"${c:\\windows\\win.ini}"'],
  ['PowerShell automatic $ExecutionContext read', '$ExecutionContext'],
  ['PowerShell automatic $ExecutionContext assignment', '$ExecutionContext = 1'],
  ['PowerShell undefined variable read', '$x + 1'],
  ['PowerShell file redirection >', '1 + 2 > out.txt'],
  ['PowerShell input redirection <', '1 < a.txt'],
  ['PowerShell pipe to Out-File', '1 + 2 | Out-File a.txt'],
  ['PowerShell semicolon followed by another command', '1 + 2; rm a'],
  ['PowerShell call operator &', '& "cmd" /c echo 1'],
  ['PowerShell dot-sourcing detached dot', '. script.ps1'],
  ['PowerShell detached dot property', '$a=1; $a .Sum'],
  ['PowerShell backtick escape', '1 + `n 2'],
  ['PowerShell while loop', 'while ($true) { 1 }'],
  ['PowerShell unbounded for loop', 'for (;;) { 1 }'],
  ['PowerShell member enumeration via % GetType', '1..3 | % GetType'],
  ['PowerShell member invocation via % "GetType" string', '1..3 | % "GetType"'],
  ['PowerShell member invocation via % $m variable', '$m="GetType"; 1..3 | % $m'],
  ['PowerShell bare member after Select-Object', '1..3 | Select-Object GetType'],
  ['PowerShell bare member after Sort-Object', '1..3 | Sort-Object GetType'],
  ['PowerShell Select-Object calculated property scriptblock', '1..3 | Select-Object { rm a }'],
  ['PowerShell Select-Object calculated hashtable', '1..3 | Select-Object @{n="x";e={rm a}}'],
  ['PowerShell string followed by bareword arg', `'rm' x`],
  ['PowerShell variable followed by bareword arg', `$a='rm'; $a x`],
  ['PowerShell bareword = at statement start (invokes rm command)', 'rm = 1'],
  ['PowerShell command hidden inside hashtable key @{ $(rm x) = 1 }', '@{ $(rm x) = 1 }'],
  ['PowerShell bareword = inside $(...) in hashtable key', '@{ $(rm = 1) = 1 }'],
  ['PowerShell command hidden inside array subscript', '$d=@{1=1}; $d[rm x]'],
  ['PowerShell command hidden inside array subscript subexpr', '$d=@{1=1}; $d[$(rm x)]'],
  ['PowerShell single-quoted here-string', "@'\n1+2\n'@"],
  ['PowerShell double-quoted here-string', '@"\n1+2\n"@'],
  ['PowerShell # line comment', '1 + 2 # comment'],
  ['PowerShell --% stop-parsing token', 'Write-Output --% anything'],
  ['PowerShell command hidden after -f', '"{0}" -f (rm x)'],
  ['PowerShell number literal over 12 digits', '1234567890123 + 1'],
  ['Chinese curly quotes around expression', '\u201c1+2\u201d'],
  ['Chinese curly quotes inside PowerShell command', '$a=1; \u201c$a\u201d'],
  ['Python open().read()', `python -c 'print(open("a").read())'`],
  ['Python dunder attribute ().__class__', 'python -c "print(().__class__)"'],
  ['Python f-string calling open()', `python -c 'print(f"{open(1)}")'`],
  ['Python f-string accessing dunder attribute', `python -c "print(f'{().__class__}')"`],
  ['Python f-string conversion flag !r', `python -c "print(f'{1!r}')"`],
  ['Python f-string disallowed format spec x', `python -c "print(f'{1:x}')"`],
  ['Python import os', 'python -c "import os; print(1)"'],
  ['Python from math import *', 'python -c "from math import *; print(1)"'],
  ['Python __import__', `python -c "print(__import__('os'))"`],
  ['Python eval()', `python -c "print(eval('1+1'))"`],
  ['Python exec()', `python -c "exec('x=1')"`],
  ['Python compile()', `python -c "compile('1','','eval')"`],
  ['Python input()', 'python -c "input()"'],
  ['Python getattr()', `python -c "print(getattr(1, 'real'))"`],
  ['Python .format() disallowed (attribute traversal risk)', `python -c "print('{0.__class__}'.format(1))"`],
  ['Python .format() disallowed even for plain template', `python -c "print('{:.2f}'.format(1.5))"`],
  ['Python backslash line continuation', 'python -c "import \\\nos"'],
  ['Python lambda default argument', `python -c "f = lambda x=open('a'): x"`],
  ['Python lambda default literal argument', 'python -c "f = lambda x=1: x"'],
  ['Python list comprehension assigning builtin name', 'python -c "[sum(1) for sum in [1]]"'],
  ['Python dict kwarg must not define variable', `python -c "dict(open=1); open('a')"`],
  ['Python print with file= kwarg', 'python -c "print(1, file=None)"'],
  ['Python undefined variable', 'python -c "print(unknown_var + 1)"'],
  ['Python while loop', 'python -c "while True: pass"'],
  ['Python number literal over 12 digits', 'python -c "print(1234567890123)"'],
  ['Python exponent over 64', 'python -c "print(2 ** 65)"'],
  ['Python non-literal exponent variable', 'python -c "n=10; print(2 ** n)"'],
  ['Python chained right-associative exponentiation', 'python -c "print(2 ** 3 ** 4)"'],
  ['Python more than two ** operators in one command', 'python -c "print(2**2 + 2**2 + 2**2)"'],
  ['Python command followed by semicolon shell command', 'python -c "print(1)"; rm a'],
  ['Python double-quoted shell command substitution', 'python -c "print($(rm a))"'],
  ['Node -e always rejected even for plain arithmetic', 'node -e "console.log(1 + 2)"'],
  ['Node -e require() rejected', `node -e "require('fs').readFileSync('a')"`],
  ['Node -e process.env rejected', 'node -e "console.log(process.env)"'],
  ['Cross-shell backslash-quote escape in pwsh -Command', `pwsh -Command "python -c 'print(\\"; rm b; \\")'"`],
  ['Cross-shell cmd /c quote-split injection', `cmd /c "python -c \\"x='&calc&'\\""`],
  ['Shell wrapper binary path injection', 'evil;pwsh -Command "1 + 2"'],
  ['Raw PowerShell syntax inside bash -lc', `bash -lc '$d=@{1=1}; $d[1]'`],
  ['POSIX single-quote escape inside bash -lc', `bash -lc 'python3 -c '\\''a; rm x;'\\'''`],
  ['Unescaped $ inside double-quoted pwsh wrapper', 'pwsh -Command "$x=1; $x+2"'],
  ['Command exceeding 6000 characters', `${'1+'.repeat(3001)}1`]
]

describe('python with math and datetime', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-calc-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const FREE = [
    'python -c "import math; print(sum(math.ceil(x*1.3) for x in (12,7,23)))"',
    'python -c "import math as m, datetime; print(m.floor(2.5), datetime.date(2027,2,6).strftime(\'%A\'))"',
    'python -c "from math import ceil, sqrt as r; print(ceil(2.1) + r(16))"',
    'python -c "from datetime import date, timedelta\nprint((date(2027,1,4)+timedelta(days=7)).isoweekday())"',
    `python -c "print([(x, __import__('math').ceil(x * 13 / 10)) for x in (12, 7, 23)])"`
  ]

  it('is free where no file has such a name, and asked about where one has or the folder is not known', () => {
    for (const command of FREE) {
      expect(isPureCalculation(command, dir), command).toBe(true)
      expect(isPureCalculation(command), command).toBe(false)
      expect(isPureCalculation(command, join(dir, 'missing')), command).toBe(false)
    }
    for (const name of ['math.py', 'datetime', '_datetime.pyd', 'MATH.PY', 'operator.py']) {
      const folder = mkdtempSync(join(dir, 'x-'))
      writeFileSync(join(folder, name), 'print(1)')
      expect(isPureCalculation(FREE[0]!, folder), name).toBe(false)
      expect(isPureCalculation(FREE[0]!, dir, basename(folder)), name).toBe(false)
    }
  })

  it.each([
    'python -c "import math, os; print(1)"',
    'python -c "from math import *; print(1)"',
    'python -c "from math import factorial; print(factorial(9))"',
    'python -c "import math as print; print(1)"',
    'python -c "from math import ceil as open; open(1); eval(1)"',
    'python -c "print(1); import math"',
    `python -c "print(__import__('os'))"`,
    `python -c "print(__import__('math').__loader__)"`,
    'python -c "import datetime; print(datetime.sys)"',
    'python -c "import math; print(open(1))"'
  ])('still asks: %s', (command) => {
    expect(isPureCalculation(command, dir)).toBe(false)
  })
})

describe('isPureCalculation', () => {
  it('has at least 40 test cases including at least 25 disguised non-calculations', () => {
    expect(ALLOWED.length + DISALLOWED.length).toBeGreaterThanOrEqual(40)
    expect(DISALLOWED.length).toBeGreaterThanOrEqual(25)
  })

  it.each(ALLOWED)('allows: %s', (_name, cmd) => {
    expect(isPureCalculation(cmd)).toBe(true)
  })

  it.each(DISALLOWED)('rejects: %s', (_name, cmd) => {
    expect(isPureCalculation(cmd)).toBe(false)
  })
})
