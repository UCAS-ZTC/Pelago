// Verification of single-quoted shell file-write recognition for Codex & other engines:
// `@'\n...\n'@ | Set-Content ...` and `cat > file <<'EOF'\n...\nEOF`, including >1200-char payloads,
// write_file audit & undo snapshot recording, trailing command composition, and strict security fences.
import { symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { innerCodexCommand } from '../codex/structured/prompts/codex-employee-action-reader'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'
import { parseSingleQuotedShellFileWrite } from './employee-shell-file-write'

let bench: EngineBench

beforeAll(async () => {
  bench = await createEngineBench()
  await writeFile(join(bench.home, 'bars2.py'), '# old script\n')
  await symlink(join(bench.root, 'outside.txt'), join(bench.home, 'link-out.py'))
})

beforeEach(() => {
  bench.setPolicy('balanced')
  bench.setApprove(true)
  bench.setOwner(true)
  bench.sheets.length = 0
  bench.audits.length = 0
})

afterAll(() => bench.dispose())

const runCodexRaw = (command: string, cwd = bench.home): Promise<Outcome> =>
  bench.askCodex(
    { type: 'commandExecution', status: 'inProgress', command, cwd },
    { method: 'item/commandExecution/requestApproval', params: { command, cwd } }
  )

const runAgy = (command: string): Promise<Outcome> =>
  bench.askAcp({
    kind: 'execute',
    title: command,
    rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 }
  })

describe('single-quoted PowerShell here-string and POSIX heredoc file-write recognition', () => {
  it('allows long (>2000-char) PowerShell Set-Content and POSIX cat heredoc writes in own folder and records undo snapshots', async () => {
    const longBody = Array.from(
      { length: 80 },
      (_, idx) => `print('line ${idx}: price is $5 and \`literal\`')`
    ).join('\n')
    expect(longBody.length).toBeGreaterThan(2000)

    const pwshWrite = `@'\n${longBody}\n'@ | Set-Content -LiteralPath bars2.py -Encoding utf8`
    expect(await runCodexRaw(pwshWrite)).toBe('runs')
    expect(bench.sheets).toHaveLength(0)

    // Verify pre-write snapshot and file audit are recorded when the command finishes.
    bench.desk.ended({
      sessionId: 'chat-1',
      callId: 'item-1',
      folder: bench.home,
      failed: false,
      action: { kind: 'command', command: pwshWrite, cwd: bench.home }
    })
    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(bench.audits).toContainEqual(
      expect.objectContaining({
        kind: 'overwrite',
        target: 'bars2.py',
        before: expect.objectContaining({ kind: 'exec_file_before', blobId: 'blob-1' })
      })
    )

    // Also works when wrapped by Codex's pwsh.exe -Command "..." shell wrapper.
    const wrappedPwsh =
      `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "` +
      `@'\nprint('hello $world')\n'@ | Set-Content -LiteralPath bars2.py -Encoding utf8"`
    expect(innerCodexCommand(wrappedPwsh)).toBe(
      `@'\nprint('hello $world')\n'@ | Set-Content -LiteralPath bars2.py -Encoding utf8`
    )
    expect(await runCodexRaw(wrappedPwsh)).toBe('runs')

    // POSIX heredoc: both `cat > file <<'EOF'` and `cat <<'EOF' > file`.
    const posixA = `cat > bars2.py <<'EOF'\n${longBody}\nEOF`
    const posixB = `cat <<'PY_END' > scripts/plot.py\n${longBody}\nPY_END`
    expect(await runCodexRaw(posixA)).toBe('runs')
    expect(await runCodexRaw(posixB)).toBe('runs')
    expect(await runAgy(posixA)).toBe('runs')
    expect(bench.sheets).toHaveLength(0)
  })

  it('asks as exec.file_write in strict (approval) mode and blocks external triggers', async () => {
    const cmd = `cat > bars2.py <<'EOF'\nprint(1)\nEOF`
    bench.setPolicy('approval')
    expect(await runCodexRaw(cmd)).toBe('sheet')
    expect(bench.sheets.at(-1)?.action).toBe('exec.file_write')
    expect(bench.sheets.at(-1)?.matter).toBe('work')

    bench.setPolicy('balanced')
    bench.setOwner(false)
    expect(await runCodexRaw(cmd)).toBe('chat')
    expect(await runAgy(cmd)).toBe('chat')
  })

  it('judges trailing commands separately and takes the strictest verdict without the 1200-char penalty', async () => {
    const longBody = Array.from({ length: 60 }, (_, idx) => `x_${idx} = ${idx}`).join('\n')
    expect(longBody.length).toBeGreaterThan(500)
    const longPadded = `${longBody}\n${'# '.padEnd(1300, 'a')}`
    expect(longPadded.length).toBeGreaterThan(1500)

    // Write + python execution: ordinary work in balanced mode; asks for `python bars2.py` with matter='work' in strict mode (NOT single-approval!).
    const writeAndRun = `@'\n${longPadded}\n'@ | Set-Content -LiteralPath bars2.py -Encoding utf8; python bars2.py`
    expect(await runCodexRaw(writeAndRun)).toBe('runs')
    bench.setPolicy('approval')
    expect(await runCodexRaw(writeAndRun)).toBe('sheet')
    expect(bench.sheets.at(-1)?.action).toBe('exec.shell')
    expect(bench.sheets.at(-1)?.command).toBe('python bars2.py')
    expect(bench.sheets.at(-1)?.matter).toBe('work')
    bench.setPolicy('balanced')

    // Write + dangerous trailing command -> asks with matter=null (single approval).
    const writeAndRm = `cat > bars2.py <<'EOF'\nprint(1)\nEOF\nrm -rf memory`
    expect(await runCodexRaw(writeAndRm)).toBe('sheet')
    expect(bench.sheets.at(-1)?.matter).toBeNull()

    // Write + harmless read-only command -> both pass without asking.
    const writeAndLook = `cat > bars2.py <<'EOF'\nprint(1)\nEOF\npelago bot list`
    expect(await runCodexRaw(writeAndLook)).toBe('runs')

    // A second heredoc write in the trailing command runs as ordinary work in balanced mode, still asks in strict mode.
    const twoWrites = `cat > a.py <<'EOF'\n1\nEOF\ncat > b.py <<'EOF'\n2\nEOF`
    expect(await runCodexRaw(twoWrites)).toBe('runs')
    bench.setPolicy('approval')
    expect(await runCodexRaw(twoWrites)).toBe('sheet')
    bench.setPolicy('balanced')
  })

  it('still asks for identity files, secrets, outside paths, symlinks, and dynamic targets; ordinary writes run in balanced and ask in strict', async () => {
    const mustAsk = [
      // Identity / core files and secret files.
      `cat > SOUL.md <<'EOF'\nhijack\nEOF`,
      `cat > AGENTS.md <<'EOF'\nhijack\nEOF`,
      `cat > CLAUDE.md <<'EOF'\nhijack\nEOF`,
      `cat > MEMORY.md <<'EOF'\nwipe\nEOF`,
      `cat > USER.md <<'EOF'\nhijack\nEOF`,
      `cat > bot.json <<'EOF'\n{}\nEOF`,
      `cat > .env <<'EOF'\nKEY=1\nEOF`,
      `@'\nhijack\n'@ | Set-Content -LiteralPath SOUL.md -Encoding utf8`,
      // Outside employee home and symlink escape.
      `cat > ../outside.py <<'EOF'\nprint(1)\nEOF`,
      `cat > "${join(bench.root, 'outside.txt')}" <<'EOF'\nprint(1)\nEOF`,
      `cat > link-out.py <<'EOF'\nprint(1)\nEOF`,
      // Dynamic variable destination cannot be verified inside own folder.
      `@'\nprint(1)\n'@ | Set-Content -LiteralPath $target`
    ]
    for (const cmd of mustAsk) {
      expect(await runCodexRaw(cmd), `must ask: ${cmd}`).toBe('refused')
    }

    // Own-folder writes that are not single-quoted shell file writes still bypass resolveOwnShellFileWrite
    // and ask in strict mode, while running as ordinary work in balanced mode.
    const ordinaryOwnWrites = [
      `cat > bars2.py <<EOF\nprint(1)\nEOF`,
      `cat > bars2.py <<"EOF"\nprint(1)\nEOF`,
      `cat >> bars2.py <<'EOF'\nprint(1)\nEOF`,
      `@"\nprint(1)\n"@ | Set-Content -LiteralPath bars2.py -Encoding utf8`,
      `@'\nprint(1)\n'@ | Set-Content -LiteralPath a.py,b.py`,
      `@'\nprint(1)\n'@ | Set-Content -LiteralPath bars2.py -PassThru`,
      `@'\nprint(1)\n'@ | Set-Content -LiteralPath bars2.py | Out-Null`,
      `@'\nprint(1)\n'@ | Out-File bars2.py`
    ]
    for (const cmd of ordinaryOwnWrites) {
      expect(parseSingleQuotedShellFileWrite(cmd), `not single-quoted write: ${cmd}`).toBeNull()
      bench.setPolicy('balanced')
      expect(await runCodexRaw(cmd), `ordinary in balanced: ${cmd}`).toBe('runs')
      bench.setPolicy('approval')
      expect(await runCodexRaw(cmd), `asks in strict: ${cmd}`).toBe('sheet')
    }
    bench.setPolicy('balanced')

    // Sanity check on parser rejection of unterminated blocks.
    expect(parseSingleQuotedShellFileWrite(`cat > bars2.py <<'EOF'\nprint(1)`)).toBeNull()
    expect(parseSingleQuotedShellFileWrite(`@'\nprint(1)`)).toBeNull()
  })
})
