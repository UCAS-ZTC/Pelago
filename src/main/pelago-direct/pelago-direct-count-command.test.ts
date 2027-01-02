// "At most 50 characters": employees wrote scripts to count, and each one asked the owner. Commands as they came.
import { describe, expect, it } from 'vitest'
import { countingReason } from './pelago-direct-count-command'

const POST = '新豆到啦！埃塞俄比亚耶加雪菲，水洗浅烘，下周三（1月6日）上架，手冲 38 元一杯'
const HAN = [...POST].filter((char) => /\p{Script=Han}/u.test(char)).length
const ALL = [...POST].filter((char) => char.trim()).length

describe('counting a text', () => {
  it.each([
    `python -c "import re;s='${POST}';print(len(re.findall(r'[\\u4e00-\\u9fff]',s)))"`,
    `python -c "s='${POST}'; import re; han=[c for c in s if '\\u4e00'<=c<='\\u9fff']; print(len(han))"`,
    `python -c 'print(len("${POST}"))'`,
    `powershell -NoProfile -Command "'${POST}'.Length"`,
    `[regex]::Matches('${POST}', '[\\u4e00-\\u9fff]').Count`
  ])('is answered at once: %s', (command) => {
    const reason = countingReason(command)
    expect(reason).toContain(`${ALL} characters with punctuation, without spaces, ${HAN} of them Chinese`)
    expect(reason).toContain('Nothing was run')
  })

  it.each([
    'python -c \'import re;t=open("drafts/winter.md",encoding="utf-8").read().split("\\n",1)[1];print(len(re.findall(r"[\\u4e00-\\u9fff]",t)), len(re.sub(r"\\s","",t)))\'',
    "[regex]::Matches((Get-Content -Raw -LiteralPath '2026-12-营业额总结.md'), '[\\u4e00-\\u9fff]').Count",
    "python -c \"import zipfile,re;z=zipfile.ZipFile(r'D:\\x\\总结.docx');x=z.read('word/document.xml').decode('utf-8');print(len(re.findall('[\\u4e00-\\u9fff]',x)))\"",
    'Get-Content notes.txt | Measure-Object -Character'
  ])('of a file is sent to reading it: %s', (command) => {
    expect(countingReason(command)).toContain('the read_file tool')
    expect(countingReason(command, true)).toContain('pelago bot doc read --file')
  })

  it.each([
    'python count.py',
    'python -c "import csv;print(len(list(csv.reader(open(\'sales.csv\')))))"',
    `python -c "s='${POST}'; open('post.txt','w').write(s); print(len(s))"`,
    `python -c "import re,os;t=open('a.md').read();os.remove('a.md');print(len(re.findall('[\\u4e00-\\u9fff]',t)))"`,
    `python -c "import urllib.request as u;t=u.urlopen('https://x.example/a.txt').read();print(len(t))"`,
    `python -c "import re;t=open('a.md').read();print(len(re.findall('[\\u4e00-\\u9fff]',t)))" > out.txt`,
    `Get-Content a.md | Set-Content b.md; (Get-Content b.md).Length`,
    `echo "${POST}"`
  ])('leaves anything else to the rules: %s', (command) => {
    expect(countingReason(command)).toBeNull()
  })
})
