// Looks into a moved company for the proofs that only real programs can give. Reads only.
//   node config/scripts/data-move/check-moved-company.mjs codex-index <data folder> [<old data folder>]
//   node config/scripts/data-move/check-moved-company.mjs chats <data folder>
// `codex-index`: do the paths in Codex's own index lead to files? Every count after "missing" must be 0.
// `chats`: the last engine handle of each chat. Run it before and after one message in an old chat: the
// same handle means the engine reopened its conversation, another one that Pelago went on from its own
// record, as after a change of engine.
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const [what, dataFolder, oldFolder] = process.argv.slice(2)
if (!dataFolder || !existsSync(dataFolder)) {
  console.error('Name the data folder, for example %APPDATA%\\Pelago.')
  process.exit(2)
}

const open = (path) => new DatabaseSync(path, { readOnly: true })

function codexIndexes(folder) {
  return readdirSync(folder, { recursive: true })
    .map((name) => join(folder, String(name)))
    .filter((path) => /[\\/]codex-[^\\/]+[\\/].*[\\/]state_\d+\.sqlite$/.test(path))
}

function checkCodexIndex() {
  for (const path of codexIndexes(dataFolder)) {
    const db = open(path)
    const columns = db
      .prepare('PRAGMA table_info(threads)')
      .all()
      .map((row) => row.name)
    if (!columns.includes('rollout_path')) {
      console.log(JSON.stringify({ path, threads: 'no table with paths' }))
      continue
    }
    const rows = db.prepare('SELECT rollout_path, cwd FROM threads').all()
    const old = oldFolder?.toLowerCase()
    console.log(
      JSON.stringify({
        path,
        threads: rows.length,
        missing: rows.filter((row) => !existsSync(String(row.rollout_path))).length,
        old: old
          ? rows.filter((row) => `${row.rollout_path}\n${row.cwd}`.toLowerCase().includes(old))
              .length
          : 'name the old folder to count'
      })
    )
    db.close()
  }
}

function checkChats() {
  const db = open(join(dataFolder, 'agent-session-domain.db'))
  for (const row of db.prepare('SELECT record_json FROM agent_session_records').all()) {
    const record = JSON.parse(String(row.record_json))
    const chain = record.providerHandleChain ?? []
    console.log(
      JSON.stringify({
        chat: record.conversationName ?? record.sessionId,
        provider: record.provider,
        handles: chain.length,
        last: chain.at(-1)?.handle ?? null
      })
    )
  }
  db.close()
}

if (what === 'codex-index') {
  checkCodexIndex()
} else if (what === 'chats') {
  checkChats()
} else {
  console.error('Say codex-index or chats.')
  process.exitCode = 2
}
