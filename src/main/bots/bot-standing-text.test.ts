// What an employee carries in every call is paid for in every call. Nothing here forbids it to grow: a number that may
// not be passed once made us cut useful sentences. Instead a reviewer sees what grew and why, no rule stands twice in
// what one employee gets, and nobody is told of a tool that its post does not have.
//
// When a section changed on purpose, write the record anew and say why:
//   STANDING_TEXT_WHY="managers read who does a piece of work" vitest run src/main/bots/bot-standing-text.test.ts
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { windowsSandboxCliEscalationRule } from '../../shared/cli/windows-sandbox-cli-escalation'
import { TOOL_CARDS } from '../pelago-tools'
import { BOT_ORCA_CLI } from './bot-preamble'
import {
  ALL_SERVICES,
  STANDING_ENGINES,
  STANDING_POSTS,
  standingTextOf
} from './bot-standing-text.test-fixture'

const RECORD_PATH = path.resolve(import.meta.dirname, 'bot-standing-text-record.json')
type Sizes = Record<string, Record<string, number>>
type Record_ = { lastChange: { why: string; sections: string[] }; characters: Sizes }

/** A word more or less is no news. */
const NOISE = 60

/** Without what only one system has: the command's name differs, and two lines are for Windows or macOS alone. */
const plain = (text: string): string =>
  text
    .replace(`- ${windowsSandboxCliEscalationRule(BOT_ORCA_CLI, `\`${BOT_ORCA_CLI} bot reply\``)}\n`, '')
    .replace(/^- On macOS, .*\n/m, '')
    .replaceAll(BOT_ORCA_CLI, 'pelago')

const everybody = STANDING_ENGINES.flatMap((engine) =>
  STANDING_POSTS.flatMap((post) =>
    [true, false].flatMap((entrance) =>
      engine === 'pelago-direct' && !entrance
        ? []
        : [{ engine, post, entrance, who: `${engine}${entrance ? '' : ' with commands'}, ${post}` }]
    )
  )
)
const textOf = async ({ engine, post, entrance }: (typeof everybody)[number]) => {
  const { text, tools, mine } = await standingTextOf(engine, post, { entrance, services: ALL_SERVICES })
  return { text: plain(text), tools: plain(tools), mine }
}

function sectionSizes(text: string): Record<string, number> {
  const sizes: Record<string, number> = {}
  let heading = 'Beginning'
  for (const line of text.split('\n')) {
    heading = /^##+ (.+)$/.exec(line)?.[1]?.replace(/ \(.*$/, '') ?? heading
    sizes[heading] = (sizes[heading] ?? 0) + line.length + 1
  }
  return sizes
}

async function sizesNow(): Promise<Sizes> {
  const sizes: Sizes = {}
  // One after the other: whether the tools are switched on holds for the whole company.
  for (const one of everybody) {
    const { text, tools } = await textOf(one)
    sizes[one.who] = {
      ...sectionSizes(text),
      ...(one.entrance ? { 'Tool list': JSON.stringify(JSON.parse(tools)).length } : {})
    }
  }
  return sizes
}

function changes(before: Sizes, now: Sizes): string[] {
  return Object.keys({ ...before, ...now }).flatMap((who) =>
    Object.keys({ ...before[who], ...now[who] }).flatMap((section) => {
      const [was, is] = [before[who]?.[section] ?? 0, now[who]?.[section] ?? 0]
      return Math.abs(is - was) > NOISE ? [`${who}: ${section} ${was} -> ${is}`] : []
    })
  )
}

describe('what every employee carries in every call', () => {
  it('is on record, section by section, with the reason of its last change', async () => {
    const now = await sizesNow()
    const record = JSON.parse(readFileSync(RECORD_PATH, 'utf8')) as Record_
    const changed = changes(record.characters, now)
    const why = process.env.STANDING_TEXT_WHY?.trim()
    if (why) {
      writeFileSync(RECORD_PATH, `${JSON.stringify({ lastChange: { why, sections: changed }, characters: now }, null, 2)}\n`)
      return
    }
    expect(
      changed,
      'Every employee of these posts reads this in every call. Does the post need it in each one, or only at a moment that a receipt or a notice can speak to? If it belongs here, run this test once with STANDING_TEXT_WHY="<the reason>" and commit the record.'
    ).toEqual([])
    expect(record.lastChange.why.length).toBeGreaterThan(20)
  })

  it.each(everybody)('says nothing twice ($who)', async (one) => {
    const { text } = await textOf(one)
    const sentences = text
      .split(/\n|(?<=[.;:])\s+/)
      .map((sentence) => sentence.replace(/^- (?:\*\*[^*]+\*\*: )?/, '').trim())
      .filter((sentence) => sentence.length >= 40)
    // A command with what it takes is a rule too; its bare name may come up wherever it is meant.
    const commands = [...text.matchAll(/`([^`\n]{30,})`/g)].map(([, code]) => code!).filter((code) => !code.includes('skills get'))
    const twice = (list: readonly string[]): string[] => [...new Set(list.filter((entry, i) => list.indexOf(entry) !== i))]
    expect(twice(sentences)).toEqual([])
    expect(twice(commands)).toEqual([])
  })

  it.each(everybody.filter(({ entrance }) => entrance))('names no tool that the post does not have ($who)', async (one) => {
    const { text, mine } = await textOf(one)
    const named = new Set(text.match(/\b[a-z0-9]+(?:_[a-z0-9]+)+\b/g) ?? [])
    expect(TOOL_CARDS.map(({ name }) => name).filter((name) => named.has(name) && !mine.includes(name))).toEqual([])
  })
})
