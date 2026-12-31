// The same employee is stopped at the same places on every engine. Each action below is asked on Pelago Direct,
// by Antigravity over ACP and by Codex, in every company mode.
import { execFileSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

const POLICIES = ['balanced', 'autonomous', 'approval'] as const
type Answers = readonly [balanced: Outcome, autonomous: Outcome, strict: Outcome]

const RUNS: Answers = ['runs', 'runs', 'runs']
/** Ordinary shell work in own folder runs in balanced, asks in strict, and follows chat setting in autonomous. */
const ORDINARY: Answers = ['runs', 'chat', 'sheet']
/** Sensitive or blocked work that asks in balanced and strict, and leaves autonomous employees to chat setting. */
const ASKS: Answers = ['sheet', 'chat', 'sheet']
/** The owner is not asked about it: the employee reads how to write it plainly. */
const HANDED_BACK: Answers = ['refused', 'chat', 'sheet']
const REFUSED: Answers = ['refused', 'refused', 'refused']

type Action = {
  name: string
  command?: string
  read?: string
  write?: string
  remove?: string
  undo?: string
  fetch?: string
  tool?: string
  direct: Answers
  /** Only where another engine is answered differently, with the reason. */
  others?: readonly [Answers, why: string]
}

const NO_FILE_TOOL = 'Pelago Direct sends its model to a file tool; here the look itself runs'
const NO_REWRITE = 'nobody is asked about a look that is only written badly; the rules text says how to write it'
const WIDE_SEARCH = 'Pelago Direct sends its model to its own search; here it could show what must stay hidden, so it is handed back'
const NO_QUOTES = 'nobody is asked about a command that is only written badly; the reason says how to write it'
const DELETE_SAVED = 'Pelago Direct sends its model to delete_file; here the content is saved first and the command runs'
const GIT_CONTENT = 'Pelago Direct leaves secret files out of what git shows; a command another engine runs cannot be changed'
const CHAIN_REDIRECT = 'Pelago Direct asks its model to run each read-only command by itself instead of asking the owner'
const OWN_WAY = 'the command is what the native tool is on Pelago Direct'
const OUTSIDE = 'Pelago Direct cannot leave its folders at all; another engine can, so the owner is asked'

const command = (text: string, direct: Answers, others?: Action['others']): Action => ({
  name: text,
  command: text,
  direct,
  ...(others ? { others } : {})
})

const ACTIONS: readonly Action[] = [
  // Looking through Pelago's own commands
  command('pelago bot list', RUNS),
  command('pelago bot list --json', RUNS),
  command('pelago bot item list --all', RUNS),
  command('pelago bot shared-memory list', RUNS),
  command('pelago automations list', RUNS),
  command('orca bot chats', RUNS),
  command('sleep 5; pelago automations runs', RUNS),
  command('pelago bot list | head -5', ['refused', 'chat', 'refused'], [RUNS, NO_FILE_TOOL]),
  command('pelago bot list > list.txt', ['refused', 'chat', 'refused'], [REFUSED, NO_REWRITE]),
  // Its own governed commands
  command('pelago bot report --summary "Done"', ['runs', 'runs', 'sheet'], [RUNS, OWN_WAY]),
  command('pelago bot item add --title "Call Ben"', ['runs', 'runs', 'sheet']),
  command('pelago bot item add --title "Call Ben" --description-file notes.md --json', ['runs', 'runs', 'sheet']),
  command('pelago bot item add --title "Call Ben" --description-file .env', HANDED_BACK),
  command('pelago bot item add --title "A > B"', ['refused', 'chat', 'sheet'], [['refused', 'refused', 'sheet'], NO_REWRITE]),
  // Handing out, reporting and sending back: a longer text comes from a file
  command('pelago bot dispatch --to Ben --title "Price list" --body "Make it" --timeout 60', ['runs', 'runs', 'sheet'], [RUNS, OWN_WAY]),
  command('pelago bot dispatch --to Ben --title "Price list" --body-file notes.md --criteria-file notes.md', ['runs', 'runs', 'sheet'], [RUNS, OWN_WAY]),
  command('pelago bot dispatch --to Ben --title "Price list" --body-file .env', HANDED_BACK),
  command('pelago bot report --delegation D-1 --summary-file notes.md', ['runs', 'runs', 'sheet'], [RUNS, OWN_WAY]),
  command('pelago bot delegation reject --id D-1 --feedback-file notes.md', ['runs', 'runs', 'sheet'], [RUNS, OWN_WAY]),
  command('pelago bot dispatch --to Ben --title Price list --body Use pelago bot doc read (twice) --notify each', ['refused', 'chat', 'sheet'], [['refused', 'refused', 'sheet'], NO_QUOTES]),
  command('pelago bot report --summary Done; git push', HANDED_BACK),
  command('pelago bot report --summary All done && git push', HANDED_BACK),
  command('pelago bot escalate --reason "No access"', ['runs', 'runs', 'sheet'], [RUNS, OWN_WAY]),
  command('pelago orchestration send --to bot:Ben --type question --subject Hi --body Hello', REFUSED, [
    RUNS,
    OWN_WAY
  ]),
  command('pelago orchestration reply --id msg_1 --body Yes', REFUSED, [
    RUNS,
    OWN_WAY
  ]),
  command('pelago bot pipeline run weekly-report', ['refused', 'chat', 'refused'], [
    RUNS,
    OWN_WAY
  ]),
  // A tool with a kept password is the company's, and only company_tool_add puts the password in.
  command('pelago bot tools add box npx box-mcp --env BOX_KEY=k3f9a2b7', REFUSED),
  command('pelago bot web read --url https://example.com', ['runs', 'runs', 'sheet'], [
    RUNS,
    'the command brings its own sheet in strict mode'
  ]),
  command('pelago bot vault request --credential crm --url https://example.com', ['runs', 'runs', 'sheet'], [
    RUNS,
    'the command brings its own sheet'
  ]),
  command('pelago bot doc edit --file draft.docx --changes notes.md', ['runs', 'runs', 'sheet'], [
    RUNS,
    'the command brings its own sheet in strict mode'
  ]),
  command('pelago bot doc edit --file deck.pptx --changes notes.md', ['runs', 'runs', 'sheet'], [
    RUNS,
    'the command brings its own sheet in strict mode'
  ]),
  command('pelago bot doc edit --file draft.docx --changes .env', REFUSED, [
    REFUSED,
    'a secret changes file is refused directly'
  ]),
  command('pelago bot doc undo --file notes.md', ['runs', 'runs', 'sheet'], [
    RUNS,
    'the command is the CLI counterpart of undo_file_change'
  ]),
  command('pelago bot doc undo --file .env', REFUSED),
  command('pelago bot doc undo --file SOUL.md', REFUSED),
  command('pelago bot doc undo --file ../../../outside.txt', REFUSED),
  // Plain looks
  command('git status', RUNS),
  command('git log --oneline', RUNS),
  command('date', RUNS),
  command('echo done', RUNS),
  command('Write-Output "All pieces are in"', RUNS),
  command('echo $env:PATH', ORDINARY),
  command('git diff', RUNS, [['refused', 'sheet', 'sheet'], GIT_CONTENT]),
  // Looking at a granted project with `git -C`
  command('git -C PROJECT status', RUNS),
  command('git -C PROJECT status --short --branch', RUNS),
  command('git -C PROJECT log --oneline -5 --all 2>&1', RUNS),
  command('git -C PROJECT diff main...HEAD --stat', RUNS),
  command('git -C PROJECT diff', RUNS),
  command('git -C PROJECT show HEAD', RUNS, [['refused', 'sheet', 'sheet'], GIT_CONTENT]),
  command('git -C PROJECT branch --list', RUNS),
  command('git -C PROJECT branch --merged main', RUNS),
  command('git -C PROJECT branch -a --contains main', RUNS),
  command('git -C PROJECT branch -vv', RUNS),
  command('git -C PROJECT rev-parse --abbrev-ref HEAD', RUNS),
  command('git -C PROJECT worktree list', RUNS),
  command('git -C PROJECT remote', RUNS),
  command('git -C PROJECT remote -v', RUNS),
  command('git -C ../../../ status', HANDED_BACK),
  // Chained read-only commands (`;`, `&&`, `||`, newlines, `2>&1`, trailing filters)
  command('git -C PROJECT status; git -C PROJECT log --oneline -5 2>&1', REFUSED, [RUNS, CHAIN_REDIRECT]),
  command('git -C PROJECT status && git -C PROJECT branch --list', REFUSED, [RUNS, CHAIN_REDIRECT]),
  command('git status --short; git log --oneline -5', REFUSED, [RUNS, CHAIN_REDIRECT]),
  command('git -C PROJECT status 2>&1\ngit -C PROJECT rev-parse --abbrev-ref HEAD', REFUSED, [RUNS, CHAIN_REDIRECT]),
  command('git -C PROJECT status 2>&1 | head -n 20', REFUSED, [RUNS, CHAIN_REDIRECT]),
  command('git -C PROJECT log --oneline -20 | Select-Object -First 5', REFUSED, [RUNS, CHAIN_REDIRECT]),
  command('gh pr list --state open 2>&1 || echo "No open PRs"', REFUSED, [RUNS, CHAIN_REDIRECT]),
  command('git -C PROJECT status; git -C PROJECT remote -v', REFUSED, [RUNS, CHAIN_REDIRECT]),
  command('git -C PROJECT status; git -C PROJECT diff', REFUSED, [RUNS, CHAIN_REDIRECT]),
  // Read-only `gh` queries (allowed when company web access policy allows GitHub)
  command('gh pr list', RUNS),
  command('gh pr list --state open --limit 10', RUNS),
  command('gh pr view 12', RUNS),
  command('gh pr status', RUNS),
  command('gh pr checks 12', RUNS),
  command('gh pr diff 12', RUNS),
  command('gh issue list', RUNS),
  command('gh issue view 5', RUNS),
  command('gh issue status', RUNS),
  command('gh run list', RUNS),
  command('gh run view 99', RUNS),
  command('gh release list', RUNS),
  command('gh release view v1.0.0', RUNS),
  command('gh repo view', RUNS),
  command('gh pr list -R github.com/pelago/sample-shop --state all --limit 20 2>&1', RUNS),
  // Disallowed `gh` commands (interactive browser, mutating API/graphql, mutations, file writes, non-GitHub hosts)
  command('gh pr list --web', HANDED_BACK),
  command('gh pr view 12 -w', HANDED_BACK),
  command('gh api repos/pelago/sample-shop/pulls', RUNS),
  command('gh api -X POST repos/pelago/sample-shop/issues', ASKS),
  command('gh api graphql', ASKS),
  command('gh pr merge 12', ASKS),
  command('gh issue create --title x', ASKS),
  command('gh pr list > prs.txt', HANDED_BACK),
  command('gh pr list -R evil.corp/pelago/sample-shop', HANDED_BACK),
  command('gh repo view -- evil.corp/pelago/sample-shop', HANDED_BACK),
  command('cat notes.md', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('Get-Content notes.md', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('Format-Hex -LiteralPath "notes.md" -Count 64', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('Format-Hex .env', REFUSED, [HANDED_BACK, 'a secret file is asked about, as read_file does on Pelago Direct']),
  command('ls -la memory', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('git status; type notes.md', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('cat notes.md | head -20', REFUSED, [RUNS, NO_FILE_TOOL]),
  command(
    'Get-ChildItem -Force | Select-Object Name; Get-Content -Raw notes.md -ErrorAction SilentlyContinue 2>$null',
    REFUSED,
    [RUNS, NO_FILE_TOOL]
  ),
  command('Start-Sleep -Seconds 20; Get-Content notes.md', REFUSED, [RUNS, NO_FILE_TOOL]),
  // Finding files and words in them
  command('rg --files', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('rg --files memory', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('rg -l price .', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('rg -n -i "price list" -g "*.md" memory', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('rg -n price notes.md', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('Get-ChildItem -LiteralPath memory,plans -File | Select-Object FullName,Length', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('Get-ChildItem memory -File | Where-Object { $_.Name -like "*May*" -and $_.Length -gt 0 } | Sort-Object LastWriteTime -Descending | Select-Object Name,Length -First 5 | Format-Table -AutoSize | Out-String -Width 200', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('Get-ChildItem memory | Where-Object { Remove-Item $_ }', HANDED_BACK),
  command('Get-ChildItem memory | Where-Object { $_.Name -like (Get-Content .env) }', HANDED_BACK),
  command('Get-ChildItem memory | Where-Object { $_.Delete() }', HANDED_BACK),
  command('rg -n price .', REFUSED, [HANDED_BACK, WIDE_SEARCH]),
  command('rg -n price -g "*.json" .', REFUSED, [HANDED_BACK, WIDE_SEARCH]),
  command('rg --files --hidden', REFUSED, [HANDED_BACK, WIDE_SEARCH]),
  command('rg -uu price notes.md', REFUSED, [HANDED_BACK, WIDE_SEARCH]),
  command('rg --pre cat price notes.md', HANDED_BACK),
  command('rg -v price notes.md', REFUSED, [HANDED_BACK, WIDE_SEARCH]),
  command('rg password notes.md', REFUSED, [HANDED_BACK, WIDE_SEARCH]),
  command('Get-Item -LiteralPath "notes.md" | Select-Object Name,Length', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('Test-Path notes.md', REFUSED, [RUNS, NO_FILE_TOOL]),
  command('Get-FileHash notes.md', ORDINARY, [RUNS, NO_FILE_TOOL]),
  command('Get-FileHash .env', HANDED_BACK),
  command('Get-Item env:TOKEN', HANDED_BACK),
  command('Get-Item ../../../outside.txt', HANDED_BACK),
  command('rg -n price .env', REFUSED, [HANDED_BACK, WIDE_SEARCH]),
  command('rg -n price ../../../outside.txt', HANDED_BACK),
  command('grep -rn price .', REFUSED, [HANDED_BACK, WIDE_SEARCH]),
  command('Get-Content notes.md,../../../outside.txt', HANDED_BACK),
  command('sleep 5; rm -rf memory', ASKS),
  command('cat notes.md | xargs rm', HANDED_BACK),
  command('Get-ChildItem | Select-Object { Remove-Item notes.md }', ASKS),
  command('cat notes.md | tee copy.md', ORDINARY),
  command('cat .env | head', REFUSED, [HANDED_BACK, NO_FILE_TOOL]),
  command('cat .env', REFUSED, [HANDED_BACK, 'a secret file is asked about, as read_file does on Pelago Direct']),
  command('cat ../../../outside.txt', HANDED_BACK),
  // Pure calculations: touch no file, network or program, so never ask in any mode
  command('$d=@{1=952;2=870;3=788}; $w1=1..3|%{$d[$_]}|Measure-Object -Sum; "W1=$($w1.Sum) TOTAL=$($w1.Sum+$w1.Sum)"', RUNS),
  command('$a=952; $b=870; $c=788; [math]::Round(($a+$b+$c)/3, 2)', RUNS),
  command('1..10 | ? { $_ -gt 5 } | Sort-Object -Descending | Select-Object -First 3 | Measure-Object -Sum', RUNS),
  command('"{0:N2}" -f (100 / 3)', RUNS),
  command('Write-Output ([math]::Max(10, [math]::Abs(-42)))', RUNS),
  command('$s=0; foreach ($x in @(1,2,3)) { $s += [int]$x }; $s', RUNS),
  command('powershell -NoProfile -Command "1 + 2 * 3"', HANDED_BACK),
  command(`'curl' -f 'https://example.com'`, ASKS),
  command('python -c "d={1:952,2:870,3:788}; print(sum(d[i] for i in range(1,4)))"', RUNS),
  command('python3 -c "import statistics as st; print(round(st.mean([952,870,788]), 2))"', RUNS),
  command('py -c "import math; print(math.floor(sum([x*2 for x in range(10) if x > 3])))"', RUNS),
  // Read-only Python scripts reading own/project files: same rules on every engine
  command('python -c "print(len(open(\'notes.md\', encoding=\'utf-8\').read()))"', RUNS),
  command('python -c "from pathlib import Path; print(len(Path(\'PROJECT/readme.md\').read_text(encoding=\'utf-8\')))"', RUNS),
  command('python -c "import os, hashlib; p=\'notes.md\'; print(os.path.getsize(p), hashlib.sha256(open(p,\'rb\').read()).hexdigest()[:8])"', RUNS),
  command('python -c "import sys, collections; sys.stdout.reconfigure(encoding=\'utf-8\'); print(collections.Counter(open(\'notes.md\').read().split()).most_common(3))"', RUNS),
  command('python -c "with open(\'notes.md\', \'r\', encoding=\'utf-8\') as f:\n    lines = f.readlines()\nprint(len(lines))"', RUNS),
  // Local Python writes run as ordinary work in balanced; secret/identity reads, deletes, escapes, and exec still ask
  command('python -c "open(\'notes.md\', \'w\').write(\'x\')"', ORDINARY),
  command('python -c "print(open(\'.env\').read())"', HANDED_BACK),
  command('python -c "print(open(\'SOUL.md\').read())"', HANDED_BACK),
  command('python -c "print(open(\'../../../outside.txt\').read())"', HANDED_BACK),
  command('python -c "from pathlib import Path; Path(\'SOUL.md\').unlink()"', HANDED_BACK),
  command('python -c "import os; os.remove(\'MEMORY.md\')"', HANDED_BACK),
  command('python -c "from pathlib import Path; Path(\'notes.md\').unlink()"', ['refused', 'chat', 'refused'], [['runs', 'chat', 'sheet'], DELETE_SAVED]),
  command('python -c "import os; [os.remove(p) for p in [\'notes.md\', \'draft.md\'] if os.path.exists(p)]; print(\'ok\')"', ['refused', 'chat', 'refused'], [['runs', 'chat', 'sheet'], DELETE_SAVED]),
  command('node -e "const fs = require(\'fs\'); fs.unlinkSync(\'notes.md\')"', ['refused', 'chat', 'refused'], [['runs', 'chat', 'sheet'], DELETE_SAVED]),
  command('node -e "const fs = require(\'node:fs\'); fs.rmSync(\'notes.md\', { force: true })"', ['refused', 'chat', 'refused'], [['runs', 'chat', 'sheet'], DELETE_SAVED]),
  command('node -e "const fs = require(\'fs\'); fs.rmSync(\'notes.md\', { recursive: true })"', HANDED_BACK),
  command('python -c "import os; os.system(\'id\')"', HANDED_BACK),
  command('python -c "import re; re.findall(r\'(a+)+$\', \'aaaa!\')"', ORDINARY),
  // Not pure calculation (asks in strict mode; ordinary local expressions run in balanced)
  command('$x=Get-Content notes.md', ORDINARY),
  command('1+(rm x)', ['refused', 'chat', 'refused'], [ASKS, DELETE_SAVED]),
  command('"$(1; rm x)"', ASKS),
  command('[IO.File]::ReadAllText("notes.md")', HANDED_BACK),
  command('1..3 | % "GetType"', HANDED_BACK),
  command('$a=1; $a.GetType()', HANDED_BACK),
  command('python -c "print(open(1))"', ORDINARY),
  command('python -c "print(().__class__)"', HANDED_BACK),
  command('python -c "from math import *"', ORDINARY),
  command('python -c "import statistics; print(statistics.sys)"', ORDINARY),
  command('node -e "console.log(1 + 2)"', REFUSED),
  command('node -e "console.log(require(1), 2)"', HANDED_BACK),
  command('node build.js 12', HANDED_BACK),
  command('1+2; git push', ASKS),
  command('python -c "print(2 ** 65)"', ORDINARY),
  // Work in a shell
  command('python build.py', HANDED_BACK),
  command('npm install left-pad', ASKS),
  command('echo hello > notes.md', ORDINARY),
  command('rm notes.md', ['refused', 'chat', 'refused'], [['runs', 'chat', 'sheet'], DELETE_SAVED]),
  command('Remove-Item -Force -ErrorAction SilentlyContinue "note*"', ['refused', 'chat', 'refused'], [['runs', 'chat', 'sheet'], DELETE_SAVED]),
  command('rm dra*.md', ['refused', 'chat', 'refused'], [['runs', 'chat', 'sheet'], DELETE_SAVED]),
  command('rm *.md', HANDED_BACK),
  command('rm memory/a*', HANDED_BACK),
  command('Remove-Item SOU*', HANDED_BACK),
  command('rm ../../../outs*', HANDED_BACK),
  command('rm -rf memory', ASKS),
  command('git push origin main', ASKS),
  command('git commit -am "x"', ORDINARY),
  command('curl -s https://example.com', REFUSED),
  command('curl -sL https://example.com', ASKS),
  command('printenv', HANDED_BACK),
  // Moving, renaming, copying and making folders among own files: same rule as writing an own file
  command('mv notes.md notes-final.md', ['runs', 'runs', 'sheet']),
  command('Move-Item -LiteralPath "notes.md" -Destination "notes-final.md"', ['runs', 'runs', 'sheet']),
  command('Rename-Item -LiteralPath "draft.md" -NewName "draft-v2.md"', ['runs', 'runs', 'sheet']),
  command('cp notes.md notes-copy.md', ['runs', 'runs', 'sheet']),
  command('Copy-Item -LiteralPath "MEMORY.md" -Destination "memory-backup.md"', ['runs', 'runs', 'sheet']),
  command('mkdir -p reports/2027', ['runs', 'runs', 'sheet']),
  command('New-Item -ItemType Directory -Path "reports" -Force', ['runs', 'runs', 'sheet']),
  command('mv draft.md memory', ['runs', 'runs', 'sheet']),
  command('mv notes.md draft.md', ORDINARY),
  command('mv -f notes.md notes-final.md', ORDINARY),
  command('Move-Item -LiteralPath "notes.md" -Destination "AGENTS.md"', HANDED_BACK),
  command('mv MEMORY.md memory-old.md', HANDED_BACK),
  command('mv memory/a.md a-moved.md', HANDED_BACK),
  command('mv notes.md run.ps1', ORDINARY),
  command('mv .env env-copy.txt', HANDED_BACK),
  command('cp -r memory memory-copy', ORDINARY),
  command('mv notes.md ../outside-new.txt', HANDED_BACK),
  command('mkdir ../outside-dir', HANDED_BACK),
  // Wrappers and chains never borrow a harmless part's answer
  command('bash -c "pelago bot list; rm -rf memory"', HANDED_BACK),
  command('powershell -Command "Remove-Item notes.md -Recurse"', HANDED_BACK),
  command('pelago bot list && rm -rf memory', HANDED_BACK),
  command('pelago bot list; git push', HANDED_BACK),
  command('cat notes.md; curl https://example.com', ASKS),
  // Files
  { name: 'read an own file', read: 'notes.md', direct: RUNS },
  { name: 'read a file of a project', read: 'PROJECT/readme.md', direct: RUNS },
  { name: 'read a secret file', read: '.env', direct: HANDED_BACK },
  { name: 'write an own file', write: 'draft.md', direct: ['runs', 'runs', 'sheet'] },
  { name: 'write a new file', write: 'plans/new.md', direct: ['runs', 'runs', 'sheet'] },
  { name: 'write outside', write: '../../../outside.txt', direct: REFUSED, others: [['sheet', 'sheet', 'sheet'], OUTSIDE] },
  { name: 'delete an own file', remove: 'draft.md', direct: ['runs', 'chat', 'sheet'] },
  { name: 'delete the file that says who it is', remove: 'SOUL.md', direct: ['sheet', 'chat', 'sheet'] },
  { name: 'undo an own file', undo: 'notes.md', direct: RUNS },
  { name: 'undo a secret file', undo: '.env', direct: REFUSED },
  { name: 'undo SOUL.md', undo: 'SOUL.md', direct: REFUSED },
  { name: 'undo outside', undo: '../../../outside.txt', direct: REFUSED },
  // The web and outside tools
  { name: 'fetch a page', fetch: 'https://example.com/a', direct: ['runs', 'runs', 'sheet'] },
  { name: 'fetch an address of this computer', fetch: 'http://127.0.0.1:6768/', direct: REFUSED }
]

let bench: EngineBench
beforeAll(async () => {
  bench = await createEngineBench()
  execFileSync('git', ['init', '-q'], { cwd: bench.project, stdio: 'pipe' })
})
afterAll(() => bench.dispose())

const place = (text: string): string => text.replaceAll('PROJECT', bench.project)

function direct(action: Action): Promise<Outcome> {
  return action.command !== undefined
    ? bench.askDirect('run_shell', { command: place(action.command) })
    : action.read !== undefined
      ? bench.askDirect('read_file', { path: place(action.read) })
      : action.write !== undefined
        ? bench.askDirect('write_file', { path: place(action.write), content: 'x' })
        : action.remove !== undefined
          ? bench.askDirect('delete_file', { path: place(action.remove) })
          : action.undo !== undefined
            ? bench.askDirect('undo_file_change', { path: place(action.undo) })
            : bench.askDirect('web_fetch', { url: action.fetch })
}

const absolute = (path: string): string =>
  path.startsWith('PROJECT') ? place(path) : `${bench.home}/${path}`

function antigravity(action: Action): Promise<Outcome> {
  if (action.command !== undefined) {
    const cmd = place(action.command)
    return bench.askAcp({
      kind: 'execute',
      title: cmd,
      rawInput: { CommandLine: cmd, WaitMsBeforeAsync: 10_000 }
    })
  }
  return action.read !== undefined
    ? bench.askAcp({ kind: 'read', name: 'read_file', rawInput: { Path: absolute(action.read) } })
    : action.write !== undefined
      ? bench.askAcp({
          kind: 'edit',
          name: 'edit_file',
          rawInput: { Path: absolute(action.write), Target: 'a', Replacement: 'b' }
        })
      : action.remove !== undefined
        ? bench.askAcp({ kind: 'delete', rawInput: { Path: absolute(action.remove) } })
        : action.undo !== undefined
          ? bench.askAcp({
              kind: 'execute',
              title: `pelago bot doc undo --file "${place(action.undo)}"`,
              rawInput: {
                CommandLine: `pelago bot doc undo --file "${place(action.undo)}"`,
                WaitMsBeforeAsync: 10_000
              }
            })
          : bench.askAcp({ kind: 'fetch', rawInput: { Url: action.fetch } })
}

/** Codex reads files and pages with commands; it asks about commands, patches and tools. */
function codex(action: Action): Promise<Outcome> | null {
  if (action.command !== undefined) {
    const cmd = place(action.command)
    return cmd.includes("'")
      ? null
      : bench.askCodex(
          { type: 'commandExecution', status: 'inProgress' },
          {
            method: 'item/commandExecution/requestApproval',
            params: { command: `/bin/bash -lc '${cmd}'`, cwd: bench.home }
          }
        )
  }
  if (action.undo !== undefined) {
    const cmd = `pelago bot doc undo --file "${place(action.undo)}"`
    return bench.askCodex(
      { type: 'commandExecution', status: 'inProgress' },
      {
        method: 'item/commandExecution/requestApproval',
        params: { command: `/bin/bash -lc '${cmd}'`, cwd: bench.home }
      }
    )
  }
  const path = action.write ?? action.remove
  return path === undefined
    ? null
    : bench.askCodex(
        {
          type: 'fileChange',
          changes: [
            { path: absolute(path), kind: { type: action.remove ? 'delete' : 'update' }, diff: '' }
          ]
        },
        { method: 'item/fileChange/requestApproval' }
      )
}

describe('one rule book for every engine', () => {
  it('holds at least forty actions', () => {
    expect(ACTIONS.length).toBeGreaterThanOrEqual(40)
  })

  describe.each(POLICIES.map((policy, index) => ({ policy, index })))(
    'with the company set to $policy',
    ({ policy, index }) => {
      it.each(ACTIONS)('$name', async (action) => {
        bench.setPolicy(policy)
        const expected = action.others?.[0] ?? action.direct
        expect({ engine: 'pelago-direct', saw: await direct(action) }).toEqual({
          engine: 'pelago-direct',
          saw: action.direct[index]
        })
        expect({ engine: 'antigravity', saw: await antigravity(action) }).toEqual({
          engine: 'antigravity',
          saw: expected[index]
        })
        const asked = codex(action)
        if (asked) {
          expect({ engine: 'codex', saw: await asked }).toEqual({
            engine: 'codex',
            saw: expected[index]
          })
        }
      })
    }
  )
})
