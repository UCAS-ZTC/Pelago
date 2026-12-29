import { expect, it } from 'vitest'
import { isRewritableBotCommand } from './pelago-direct-bot-command-rewrite'
import { isEmployeeToolCommand } from './pelago-direct-engine-commands'

const raw = String.raw

it('knows Pelago\u2019s own tool commands as employees really write them on Windows', () => {
  for (const command of [
    raw`pelago bot doc write --file D:\bots\bot-5\exam2.docx --from D:\bots\bot-5\exam2.md --title "2026-12-29 \u95e8\u5e97\u8ba2\u5355"`.replaceAll('\\u95e8\\u5e97\\u8ba2\\u5355', '\u95e8\u5e97\u8ba2\u5355'),
    raw`pelago bot doc write --file "D:\my bots\x.docx" --from D:\bots\.orca\x.md --json`,
    'pelago bot vault list'
  ]) {
    expect(isEmployeeToolCommand(command), command).toBe(true)
  }
})

it('takes nothing for a path that a shell could read as more', () => {
  for (const command of [
    raw`pelago bot doc write --file D:\bots\ --from x.md`,
    raw`pelago bot doc write --file D:\bots\x.docx\" --from "y`,
    raw`pelago bot doc write --file D:\bots\$env:TOKEN --from x.md`,
    raw`pelago bot doc write --file D:\bots\x.docx; rm D:\bots`,
    raw`pelago bot doc write --file \\server\share\x.docx --from x.md`,
    raw`D:\bots\pelago bot doc write --file x.docx`,
    raw`pelago bot doc write --file D:\a\b.docx --other D:\c`
  ]) {
    expect(isEmployeeToolCommand(command), command).toBe(false)
  }
})

it('sends a command back for its quotes instead of asking the owner about it', () => {
  expect(isRewritableBotCommand(raw`pelago bot web search --query "\"Yunnan coffee\" price" --max 8`)).toBe(true)
  expect(isRewritableBotCommand(raw`pelago bot web search --query "a" ; rm -rf x`)).toBe(false)
  expect(isRewritableBotCommand('pelago bot web search --query "a"')).toBe(false)
})
