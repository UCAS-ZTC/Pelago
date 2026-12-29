import { describe, expect, it } from 'vitest'
import { companyToolCommandRedirect, botCommandRewriteReason } from './pelago-direct-bot-command-rewrite'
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

it('allows balanced escaped quotes in queries while still rewriting forbidden cmd metachars', () => {
  expect(isEmployeeToolCommand(raw`pelago bot web search --query "\"Yunnan coffee\" price" --max 8`)).toBe(true)
  expect(botCommandRewriteReason(raw`pelago bot web search --query "\"Yunnan coffee\" price" --max 8`)).toBeNull()
  expect(botCommandRewriteReason(raw`pelago bot web search --query "coffee & tea" --max 8`)).toContain('characters that are not allowed')
  expect(isEmployeeToolCommand(raw`pelago bot web search --query "\" ; rm -rf x \"" --max 8`)).toBe(false)
  expect(botCommandRewriteReason(raw`pelago bot web search --query "a" ; rm -rf x`)).toBeNull()
  expect(botCommandRewriteReason('pelago bot web search --query "a"')).toBeNull()
})

describe('a tool of the company typed as a command', () => {
  it('is sent to the one way that can put the kept password in, named as the engine has it', () => {
    const typed = 'pelago bot tools add box npx box-mcp --env BOX_KEY=k3f9a2b7'
    expect(companyToolCommandRedirect(typed, false)).toContain('company_tool_add')
    expect(companyToolCommandRedirect(typed, true)).toContain('pelago bot company-tool add --from')
    expect(companyToolCommandRedirect('pelago bot tools add https://mcp.example.com/mcp', false)).toBeNull()
    expect(companyToolCommandRedirect('echo k3f9a2b7', false)).toBeNull()
  })
})
