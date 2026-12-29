// What a small model hands in: slips are put right, everything else is refused with the field and what belongs there.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { parseCompanyToolDraft } from './pelago-company-tool-draft'
import { assertNoSecretInDraft } from './pelago-company-tool-secrets'
import {
  bots,
  computerDraft,
  departments,
  fakeKey,
  openCompanyToolBench,
  toolServerDraft,
  webDraft,
  type CompanyToolBench
} from './pelago-company-tool.test-fixture'

const directory = {
  employees: bots,
  departments: departments.map(({ deptId, name }) => ({ id: deptId, name }))
}
const parse = (draft: unknown) => parseCompanyToolDraft(draft, directory)
const CODE = 'k3f9a2b7'

let bench: CompanyToolBench
beforeEach(() => {
  bench = openCompanyToolBench()
})
afterEach(() => bench.close())

describe('a draft is put right', () => {
  it('takes the code out of the sign the chat shows for it', () => {
    for (const secretRef of [`\u3014\u5bc6\u7801 ${CODE}\u3015`, `\u3014password ${CODE}\u3015`, CODE]) {
      expect(parse(computerDraft({ secretRef }))).toMatchObject({ secretRef: CODE })
    }
    const run = { url: `https://mcp.example.com/mcp?apiKey=\u3014\u5bc6\u94a5 ${CODE}\u3015`, headers: { Authorization: `Bearer \u3014key ${CODE}\u3015` } }
    expect(parse(toolServerDraft(run))).toMatchObject({
      run: { by: 'url', url: `https://mcp.example.com/mcp?apiKey=${CODE}`, headers: { Authorization: `Bearer ${CODE}` } }
    })
  })

  it('accepts names, short forms and JSON as text', () => {
    expect(parse(webDraft({ forWhom: { who: 'departments', departmentIds: ['research'] } }))).toMatchObject({
      forWhom: { departmentIds: ['dept-a'] }
    })
    expect(parse(webDraft({ forWhom: { who: 'employees', employeeIds: ['Emil', 'bot-1'] } }))).toMatchObject({
      forWhom: { employeeIds: ['bot-2', 'bot-1'] }
    })
    expect(parse(JSON.stringify(computerDraft({ port: '22022', forWhom: 'everyone', id: null })))).toMatchObject({
      port: 22_022,
      forWhom: { who: 'everyone' }
    })
    expect(parse(webDraft({ keyGoes: 'bearer', method: 'post', withoutAsking: undefined }))).toMatchObject({
      keyGoes: { as: 'bearer' },
      method: 'POST',
      withoutAsking: false
    })
  })
})

describe('a draft that does not fit', () => {
  it.each<[string, unknown, RegExp]>([
    ['no object', 'x', /"draft": must be a JSON object/],
    ['kind', { kind: 'vps' }, /"kind": must be "computer"/],
    ['use', computerDraft({ use: undefined }), /"use": is missing: "free" when/],
    ['host', computerDraft({ host: 'ssh://root@1.2.3.4' }), /"host": does not fit: the host name or IP address alone/],
    ['forWhom', webDraft({ forWhom: { who: 'all' } }), /"forWhom.*": does not fit: \{"who":"everyone"\}/],
    ['keyGoes', webDraft({ keyGoes: { as: 'header' } }), /"keyGoes.name": does not fit: \{"as":"bearer"\}/],
    ['address', webDraft({ address: 'api.exa.ai/search' }), /"address": does not fit: the full address/],
    ['secretRef', webDraft({ secretRef: 'the password' }), /"secretRef": does not fit: the code/],
    ['another field', webDraft({ port: 443 }), /"port": is no field of a web_service. Its fields: id, name/],
    ['a department', webDraft({ forWhom: { who: 'departments', departmentIds: ['Legal'] } }), /there is no "Legal". The departments are: Research, Sales/],
    ['run', toolServerDraft({}), /"run.*": does not fit: \{"by":"url"/]
  ])('names the field: %s', (_name, draft, words) => {
    expect(() => parse(draft)).toThrow(words)
  })

  it('keeps its examples readable where texts are cleaned of secrets', () => {
    for (const draft of [webDraft({ secretRef: 'x' }), toolServerDraft({ by: 'url', url: 'https://x.example', headers: 'x' })]) {
      let words = ''
      try {
        parse(draft)
      } catch (error) {
        words = String(error)
      }
      expect(words).toContain(CODE)
      expect(scrubDirectToolText(words, [])).toBe(words)
    }
  })
})

describe('a password in a draft', () => {
  const known = fakeKey()
  it.each<[string, () => unknown]>([
    ['name', () => webDraft({ name: `Exa ${fakeKey()}` })],
    ['howToUse', () => webDraft({ howToUse: `Send ${known}` })],
    ['address', () => webDraft({ address: `https://api.exa.ai/s?api_key=${fakeKey()}` })],
    ['run.headers.Authorization', () => toolServerDraft({ by: 'url', url: 'https://m.example.com', headers: { Authorization: `Bearer ${fakeKey()}` } })],
    ['run.headers.x-api-key', () => toolServerDraft({ by: 'url', url: 'https://m.example.com', headers: { 'x-api-key': 'hunter2hunter2' } })],
    ['run.env.API_KEY', () => toolServerDraft({ by: 'command', command: 'npx', args: [], env: { API_KEY: 'hunter2hunter2' } })],
    ['run.args.1', () => toolServerDraft({ by: 'command', command: 'npx', args: ['--api-key', 'hunter2hunter2'] })],
    ['run.args.0', () => toolServerDraft({ by: 'command', command: 'npx', args: ['--token=hunter2hunter2'] })],
    ['run.url', () => toolServerDraft({ by: 'url', url: `https://m.example.com/mcp?apiKey=${fakeKey()}` })]
  ])('is refused in %s, without repeating it', (field, make) => {
    const draft = parse(make())
    expect(() => assertNoSecretInDraft(draft, [known])).toThrow(`"${field}": holds a password`)
    try {
      assertNoSecretInDraft(draft, [known])
    } catch (error) {
      expect(String(error)).not.toMatch(/hunter2|fake-/)
    }
  })

  it('is not seen in codes and plain settings', () => {
    for (const draft of [
      webDraft({ secretRef: CODE, howToUse: 'POST {"query":"..."}; the key is added.' }),
      computerDraft({ secretRef: CODE }),
      toolServerDraft({ by: 'url', url: `https://m.example.com/mcp?apiKey=${CODE}&region=eu`, headers: { Authorization: `Bearer ${CODE}`, 'x-region': 'eu' } }),
      toolServerDraft({ by: 'command', command: 'npx', args: ['-y', '@example/mcp', '--api-key', CODE, `--token=${CODE}`, '--port', '80'], env: { API_KEY: CODE, LOG: 'debug' } })
    ]) {
      expect(() => assertNoSecretInDraft(parse(draft), [known])).not.toThrow()
    }
  })
})
