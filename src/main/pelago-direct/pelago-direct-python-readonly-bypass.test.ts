// Ways a script could open something other than what its text seems to say; each of them once got through.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { inspectReadOnlyPythonSource } from './pelago-direct-pure-python'
import {
  readOnlyPythonCommandOpens,
  type ReadOnlyPythonCommandScope
} from './pelago-direct-python-fs-check'

let root: string
let scope: ReadOnlyPythonCommandScope

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-py-bypass-')))
  const home = join(root, 'home')
  mkdirSync(home)
  writeFileSync(join(home, 'a.txt'), 'mine\n')
  writeFileSync(join(root, 'secret.txt'), 'not mine\n')
  scope = { launchDirectory: home, actsForOwner: true, env: { PATH: process.env.PATH } }
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

const lines = (...rows: string[]): string => rows.join('\n')

describe('a script that opens something else than it seems to', () => {
  it.each<[string, string]>([
    ['an octal escape hides the dots', String.raw`print(open("\56\56/secret.txt").read())`],
    ['an octal escape after a zero', String.raw`print(open("\056\056/secret.txt").read())`],
    ['a character given by its name', String.raw`print(open("\N{FULL STOP}\N{FULL STOP}/secret.txt").read())`],
    ['a long unicode escape', String.raw`print(open("\U0000002e\U0000002e/secret.txt").read())`],
    [
      'the loop name changes inside an inner loop',
      lines(
        'for p in ["a.txt"]:',
        ' for i in range(2):',
        '  print(open(p).read())',
        '  p = "../secret.txt"'
      )
    ],
    [
      'the same inside a function',
      lines(
        'def f():',
        ' for p in ["a.txt"]:',
        '  for i in range(2):',
        '   print(open(p).read())',
        '   p = "../secret.txt"',
        'f()'
      )
    ],
    ['opening handed to map', 'import io; print([f.read() for f in map(io.open, ["../secret.txt"])])'],
    ['opening handed to map by name', 'from io import open as o; print([f.read() for f in map(o, ["../secret.txt"])])'],
    ['listing handed to a sort', 'import os; print(sorted([".."], key=os.listdir))'],
    ['listing handed to a list sort', 'import os; x = [".."]; x.sort(key=os.listdir)'],
    ['opening handed to reduce', 'import io, functools; print(functools.reduce(io.open, ["../secret.txt", "r"]).read())'],
    [
      'a function that never exists carries the name of an import',
      lines('from io import open as f', 'if 0:', ' def f(p): return p', 'print(f("../secret.txt").read())')
    ],
    [
      'a name turns into an import on the second round',
      lines(
        'o = lambda p: p',
        'for i in range(2):',
        ' print(o("../secret.txt"))',
        ' from io import open as o'
      )
    ],
    [
      'one name imported twice',
      lines('for i in range(2):', ' from os.path import basename as o', ' print(o("../secret.txt"))', ' from io import open as o')
    ],
    ['endless values', 'print(list(iter(lambda: 1, 2)))'],
    ['a picture is decoded by an outside program', 'from PIL import Image; print(Image.open("a.txt").getbbox())']
  ])('%s', (_name, source) => {
    expect(inspectReadOnlyPythonSource(source)).toBeNull()
  })

  it.each<[string, string]>([
    [
      'Windows PowerShell 5.1 drops the inner quotes: the mode becomes a name',
      `python -c 'r=chr(119);print(open(chr(97),"r"))'`
    ],
    ['a text becomes a function', `python -c 'import os;print(sorted([chr(97)],key="os.remove"))'`],
    ['the same in wide letters', `python -c 'import os;print(sorted([chr(97)],key="\uff4f\uff53.remove"))'`],
    [
      'a text becomes a method',
      `python -c 'from pathlib import Path;p=Path(chr(97));print(sorted([1],key="p.touch"))'`
    ],
    ['two texts become one name', `python -c 'import os;print(sorted([chr(97)],key="o""s.remove"))'`],
    ['cmd starts what stands behind the bar', `python -c 'x=1|calc.exe'`],
    ['cmd, with quotes elsewhere', `python -c 'print("a");x=1|calc'`]
  ])('%s', (_name, command) => {
    expect(readOnlyPythonCommandOpens(command, { ...scope, platform: 'win32' })).toBeNull()
    expect(readOnlyPythonCommandOpens(command, scope)).toBeNull()
  })

  it('refuses the same texts in a PowerShell here-string', () => {
    const command = `python -c @'\nr=chr(119)\nprint(open(chr(97),"r"))\n'@`
    expect(readOnlyPythonCommandOpens(command, { ...scope, platform: 'win32' })).toBeNull()
  })
})

describe('everyday reading still needs nobody', () => {
  it.each<[string, string]>([
    ['reads and counts', `python -c 'print(len(open("a.txt",encoding="utf-8").read()))'`],
    ['several files in a loop', `python -c "[print(p,len(open(p).read())) for p in ['a.txt']]"`],
    ['a table', `python -c "import csv; r=list(csv.reader(open('a.txt'))); print(len(r), sum(len(x) for x in r))"`],
    ['a pattern with a backslash', String.raw`python -c "import re; print(len(re.findall('\d+', open('a.txt').read())))"`],
    ['plain helpers for map and sort', `python -c "import math; print(sorted(map(math.floor, [2.5, 1.5]), key=abs))"`],
    ['an empty text', `python -c 'print("".join(open("a.txt",encoding="utf-8").read().split()))'`],
    ['a file name that ends like an import', `python -c 'import json,os;print(os.path.exists("data.json"))'`],
    ['a pattern letter that is also a name', String.raw`python -c 'import re;d=1;print(d,re.findall(r"\d+","a1"))'`],
    ['a text marked as raw', `python -c 'print(len(open(r"a.txt","r").read()))'`],
    ['a name used as a text too', `python -c "n=1; print({'n': n})"`]
  ])('%s', (_name, command) => {
    expect(readOnlyPythonCommandOpens(command, scope)).not.toBeNull()
  })

  it('keeps a loop over files free when its name stays the same', () => {
    expect(
      inspectReadOnlyPythonSource(
        lines('n = 0', 'for p in ["a.txt", "b.txt"]:', ' for row in open(p):', '  n += len(row)', 'print(n)')
      )?.opens
    ).toEqual(['a.txt', 'b.txt'])
  })
})

describe('a single file the owner named', () => {
  it('is read by a script, and nothing beside it is', () => {
    const named = { ...scope, readonlyAllowedFiles: [join(root, 'secret.txt').replaceAll('\\', '/')] }
    const read = (file: string): string => `python -c "print(len(open('${root.replaceAll('\\', '/')}/${file}').read()))"`
    writeFileSync(join(root, 'other.txt'), 'x')
    expect(readOnlyPythonCommandOpens(read('secret.txt'), scope)).toBeNull()
    expect(readOnlyPythonCommandOpens(read('secret.txt'), named)).toHaveLength(1)
    expect(readOnlyPythonCommandOpens(read('other.txt'), named)).toBeNull()
  })
})
