// The move from the command line, for rehearsals on a copy of a company and for the tests that end the
// process in the middle. It has no window and no key of Windows; it never looks for the real folders.
import { stat, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { visitWayBack } from './data-move-back'
import type { DataMoveProgress } from './data-move-control'
import { realDataMoveDisk, type DataMoveDisk } from './data-move-disk'
import { noKeys } from './data-move-keys'
import { dataMovePlan, journalRoot } from './data-move-plan'
import { DataMovePutOff } from './data-move-put-off'
import { employeesIn, longPathsIn } from './data-move-report'
import { countDataMove, type DataMoveDeps } from './data-move-run'
import { visitDataMove, type DataMoveSessionDeps } from './data-move-session'
import { splitCompany } from './data-move-split'
import { volumesOfThisComputer } from './data-move-space'

const USAGE = `Usage: data-move-cli --from-home DIR [--from-data DIR] --to-home DIR [--to-data DIR]
  --count-only          count files and room, write nothing
  --run                 copy, check, compare, switch, check the first start
  --named-home DIR      where the company used to lie, when --from-home is a copy of it
  --named-data DIR      the same for --from-data
  --split               for a rehearsal: make the two folders --to-home and --to-data out of
                        --from-home, which holds everything in one
  --back                the way back: --from-* are the new folders, --to-* the old ones
  --claude-projects DIR a folder with transcripts of Claude that follow the employees
  --stop-at POINT       end the process hard at a point, for rehearsals of an interruption:
                        counted, copied, databases, texts, before-compare, ready, rename-0, rename-1,
                        switched, transcripts, copy-N (in the middle of the N-th file)
  --quiet               no progress`

const kill = (): never => {
  process.kill(process.pid, 'SIGKILL')
  // The signal ends the process; nothing after it runs.
  for (;;) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000)
  }
}

function diskThatStops(stopAt: string | undefined): DataMoveDisk {
  const nth = Number(/^copy-(\d+)$/.exec(stopAt ?? '')?.[1] ?? 0)
  let copied = 0
  return {
    ...realDataMoveDisk,
    copyContent: async (from, to) => {
      copied += 1
      if (copied === nth) {
        await writeFile(to, 'half a file', { flag: 'wx' })
        kill()
      }
      return realDataMoveDisk.copyContent(from, to)
    }
  }
}

function showProgress(progress: DataMoveProgress): void {
  const isLast = progress.files === progress.totalFiles
  if (progress.step !== 'copy' || progress.files % 1000 === 0 || isLast) {
    process.stderr.write(
      `${progress.step} ${progress.files}/${progress.totalFiles} ${Math.round(progress.bytes / 1e6)} MB\n`
    )
  }
}

async function main(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      'from-home': { type: 'string' },
      'from-data': { type: 'string' },
      'to-home': { type: 'string' },
      'to-data': { type: 'string' },
      'named-home': { type: 'string' },
      'named-data': { type: 'string' },
      'count-only': { type: 'boolean' },
      run: { type: 'boolean' },
      back: { type: 'boolean' },
      split: { type: 'boolean' },
      'claude-projects': { type: 'string' },
      'stop-at': { type: 'string' },
      quiet: { type: 'boolean' },
      help: { type: 'boolean' }
    }
  })
  const fromHome = values['from-home']
  const toHome = values['to-home']
  const modes = [values['count-only'], values.run, values.split].filter(Boolean).length
  if (values.help || !fromHome || !toHome || modes !== 1) {
    process.stderr.write(`${USAGE}\n`)
    return 2
  }
  await stat(fromHome)
  const toData = values['to-data']
  if (values.split) {
    if (!toData) {
      process.stderr.write(`${USAGE}\n`)
      return 2
    }
    const from = resolve(fromHome)
    const named = values['named-home'] ?? from
    await splitCompany({ from, named, toHome: resolve(toHome), toData: resolve(toData) })
    print({ kind: 'split', home: resolve(toHome), data: resolve(toData) })
    return 0
  }
  const plan = dataMovePlan(
    {
      fromHome,
      fromData: values['from-data'] ?? null,
      toHome,
      toData: values['to-data'] ?? null,
      namedHome: values['named-home'],
      namedData: values['named-data']
    },
    values.back ? 'old' : 'new'
  )
  const control = {
    progress: values.quiet ? () => {} : showProgress,
    check: async () => {}
  }
  const deps = {
    plan,
    disk: diskThatStops(values['stop-at']),
    keys: noKeys,
    volumes: volumesOfThisComputer,
    control,
    now: () => new Date(),
    reached: async (point: string) => {
      if (point === values['stop-at']) {
        kill()
      }
    }
  }
  if (values['count-only']) {
    const { list, ...count } = await countDataMove(deps)
    print({
      ...count,
      employees: employeesIn(list),
      longPaths: longPathsIn(plan, list),
      leftOut: list.leftOut,
      notCopied: list.notCopied
    })
    return 0
  }
  return move(deps, values['claude-projects'])
}

async function move(deps: DataMoveDeps, claudeProjects?: string): Promise<number> {
  const session: DataMoveSessionDeps = {
    ...deps,
    takeOrcaData: true,
    claudeProjects: claudeProjects ? [claudeProjects] : [],
    openOneKey: async () => 'nothing-sealed'
  }
  if (deps.plan.direction === 'old') {
    print({ kind: 'back', ...(await visitWayBack(session)) })
    return 0
  }
  const outcome = await visitDataMove(session)
  print({ dataFolder: journalRoot(deps.plan).to, ...outcome })
  return outcome.kind === 'set-aside' ? 1 : 0
}

const print = (value: unknown): void => {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`)
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    if (error instanceof DataMovePutOff) {
      print({ putOff: error.reason, detail: error.detail })
    } else {
      process.stderr.write(
        `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`
      )
    }
    process.exitCode = 1
  }
)
