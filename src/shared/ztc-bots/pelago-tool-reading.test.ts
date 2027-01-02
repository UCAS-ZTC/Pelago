import { describe, expect, it } from 'vitest'
import { PelagoCompanyToolDraftSchema } from './pelago-company-tool'
import { findSecrets } from './pelago-secret-find'
import { readToolConfig } from './pelago-tool-reading'
import { withOtherKey } from './pelago-tool-reading-address'

// Put together here, so that no secret-shaped text stands in the file.
const WORD = ['Tr1al', 'Only', '9931'].join('-')
const HARD = ['aB3', '$x', '!Q9z'].join('')
const KEY = ['0571', 'b196', 'b718', '46f9', '82a4'].join('-')
const SK = ['sk', 'proj', 'a1b2c3d4e5f6g7h8i9'].join('-')
const PEM = [`-----BEGIN OPENSSH PRIVATE ${'KEY'}-----`, 'b3BlbnNzaC1rZXktdjEAAAAA', 'QyNTUxOQ==', `-----END OPENSSH PRIVATE ${'KEY'}-----`].join('\n')

/** As the chat box and the dialog do it. */
function masked(source: string, sign = (code: string) => code): { text: string; values: string[]; privateKeys: Set<string>; hosts: string[] } {
  const { parts, hosts } = findSecrets(source)
  const values: string[] = []
  const privateKeys = new Set<string>()
  const text = parts
    .map((part) => {
      if (typeof part === 'string') {
        return part
      }
      const known = values.indexOf(part.value)
      const code = `k${known === -1 ? values.push(part.value) - 1 : known}abcdef`
      if (part.kind === 'private_key') {
        privateKeys.add(code)
      }
      return sign(code)
    })
    .join('')
  return { text, values, privateKeys, hosts }
}

function read(source: string) {
  const { text, values, privateKeys } = masked(source)
  const reading = readToolConfig(text, 'win32', privateKeys)
  // The chat puts the code into a sign, looks at the text once more before it sends, and an employee may paste it on.
  const signed = masked(source, (code) => `\u3014\u5bc6\u7801 ${code}\u3015`).text
  for (const once of [text, signed]) {
    expect(findSecrets(once).parts.filter((part) => typeof part !== 'string')).toEqual([])
  }
  expect(readToolConfig(signed, 'win32', privateKeys)).toEqual(reading)
  for (const value of values) {
    expect(JSON.stringify(reading)).not.toContain(value)
  }
  if (reading.is === 'tools') {
    for (const { draft } of reading.tools) {
      expect(PelagoCompanyToolDraftSchema.safeParse(draft).error).toBeUndefined()
    }
  }
  return { reading, values, tool: reading.is === 'tools' ? reading.tools[0] : undefined }
}

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64')
const LOGIN = { host: '203.0.113.7', port: 22022, username: 'agent', password: WORD }

describe('the login of a server', () => {
  it.each([
    ['JSON', JSON.stringify(LOGIN)],
    ['JSON in a sentence of its own lines', JSON.stringify(LOGIN, null, 2)],
    ['base64 of JSON', b64(JSON.stringify(LOGIN))],
    ['ssh:// address', `ssh://agent:${WORD}@203.0.113.7:22022`],
    ['base64 of an ssh:// address', b64(`ssh://agent:${WORD}@203.0.113.7:22022`)],
    ['ssh command and a labelled password', `ssh -p 22022 agent@203.0.113.7\n密码：${WORD}`],
    ['ssh command, port behind, password alone below', `ssh agent@203.0.113.7 -p 22022\n${WORD}`],
    ['sshpass', `sshpass -p '${WORD}' ssh -o StrictHostKeyChecking=no -p 22022 agent@203.0.113.7`],
    ['Chinese labels', `公网IP：203.0.113.7\n端口：22022\n用户名：agent\n密码：${WORD}`],
    ['Chinese labels on one line', `服务器地址: 203.0.113.7, SSH端口: 22022, 账号: agent, 密码: ${WORD}`],
    ['English labels', `Host: 203.0.113.7\nPort: 22022\nUsername: agent\nPassword: ${WORD}`],
    ['address with port', `IP: 203.0.113.7:22022\nUser: agent\nPassword: ${WORD}`],
    ['words in a line', `203.0.113.7 22022 agent ${WORD}`],
    ['colons', `203.0.113.7:22022:agent:${WORD}`],
    ['dashes', `203.0.113.7----22022----agent----${WORD}`],
    ['user:password@host', `agent:${WORD}@203.0.113.7:22022`],
    ['environment lines', `SSH_HOST=203.0.113.7\nSSH_PORT=22022\nSSH_USER=agent\nSSH_PASSWORD=${WORD}`],
    ['a sentence around it', `我有一台给你们专用的 VPS，配置是：ssh -p 22022 agent@203.0.113.7，密码是 ${WORD}。登记成公司的工具`]
  ])('%s', (_name, source) => {
    const { tool, values } = read(source)
    expect(values).toEqual([WORD])
    expect(tool?.missing).toEqual([])
    expect(tool?.draft).toMatchObject({ kind: 'computer', host: '203.0.113.7', port: 22022, user: 'agent', signIn: 'password', secretRef: 'k0abcdef' })
  })

  it('takes a private key with its passphrase', () => {
    const { tool, values } = read(`Host box\n  HostName vps.example.com\n  User ubuntu\n  Port 2200\n\n${PEM}\npassphrase: ${WORD}`)
    expect(values).toEqual([PEM, WORD])
    expect(tool?.draft).toMatchObject({ name: 'box', host: 'vps.example.com', port: 2200, user: 'ubuntu', signIn: 'key', secretRef: 'k0abcdef', passphraseRef: 'k1abcdef' })
  })
  it('takes a private key out of JSON with its line ends', () => {
    const { tool, values } = read(JSON.stringify({ name: 'Agent box', host: 'vps.example.com', user: 'root', privateKey: PEM }))
    expect(values).toEqual([PEM])
    expect(tool?.draft).toMatchObject({ name: 'Agent box', port: 22, signIn: 'key', secretRef: 'k0abcdef' })
  })
  it('takes several', () => {
    const { reading } = read(`203.0.113.7 22 root ${WORD}\n203.0.113.8 22 root ${HARD}`)
    expect(reading.is === 'tools' && reading.tools.map(({ draft }) => draft.kind === 'computer' && [draft.host, draft.secretRef])).toEqual([
      ['203.0.113.7', 'k0abcdef'],
      ['203.0.113.8', 'k1abcdef']
    ])
  })
  it('says what is missing', () => {
    expect(read('ssh agent@203.0.113.7').tool?.missing).toEqual(['secret'])
    expect(read(`IP: 203.0.113.7\n密码: ${WORD}`).tool).toMatchObject({ missing: ['user'], draft: { user: 'root' } })
  })
})

describe('a web service', () => {
  it('reads the words of the owner', () => {
    const { tool, values } = read(`搜索工具，其密钥是${KEY} POST https://api.exa.ai/search`)
    expect(values).toEqual([KEY])
    expect(tool).toMatchObject({
      missing: [],
      draft: { kind: 'web_service', name: 'Exa', method: 'POST', address: 'https://api.exa.ai/search', keyGoes: { as: 'header', name: 'x-api-key' }, secretRef: 'k0abcdef' }
    })
  })
  it('reads curl, and keeps the rest of it as the way to call it', () => {
    const { tool, values } = read(
      `curl -X POST 'https://api.example.com/v1/run?a=1' \\\n  -H 'Authorization: Bearer ${SK}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"q":"coffee"}'`
    )
    expect(values).toEqual([SK])
    expect(tool?.missing).toEqual([])
    expect(tool?.draft).toMatchObject({ method: 'POST', address: 'https://api.example.com/v1/run', keyGoes: { as: 'bearer' } })
    expect(tool?.draft.howToUse).toBe('POST https://api.example.com/v1/run\nContent-Type: application/json\n{"q":"coffee"}')
  })
  it.each([
    [`curl https://api.example.com/items -H "X-Token: ${KEY}"`, { as: 'header', name: 'X-Token' }],
    [`curl "https://api.example.com/items?api_key=${KEY}"`, { as: 'query', name: 'api_key' }],
    [`curl -u me:${WORD} https://api.example.com/items`, { as: 'basic', account: 'me' }],
    [`https://api.example.com/items\nx-api-key: ${KEY}`, { as: 'header', name: 'x-api-key' }],
    [`https://api.example.com/items\nAuthorization: Bearer ${KEY}`, { as: 'bearer' }]
  ])('finds where the key goes: %#', (source, keyGoes) => {
    const { tool } = read(source)
    expect(tool).toMatchObject({ missing: [], draft: { kind: 'web_service', address: 'https://api.example.com/items', keyGoes } })
  })
  it('says when it guesses', () => {
    expect(read(`https://api.example.com/v1\nAPI Key: ${KEY}`).tool?.missing).toEqual(['keyGoes'])
  })
})

describe('a server of tools', () => {
  it('reads the usual JSON with its keys', () => {
    const { tool, values } = read(
      JSON.stringify({ mcpServers: { box: { command: 'npx', args: ['-y', 'box-mcp'], env: { BOX_API_KEY: KEY, HOST: '203.0.113.7' } } } })
    )
    expect(values).toEqual([KEY])
    expect(tool?.draft).toMatchObject({ kind: 'tool_server', name: 'box', run: { by: 'command', command: 'npx', env: { BOX_API_KEY: 'k0abcdef' } } })
  })
  it('reads an address with the key in it, and one with a header', () => {
    expect(read(`https://mcp.example.com/mcp?exaApiKey=${KEY}`).tool?.draft).toMatchObject({
      run: { by: 'url', url: 'https://mcp.example.com/mcp?exaApiKey=k0abcdef' }
    })
    expect(
      read(JSON.stringify({ mcpServers: { a: { url: 'https://a.example.com/mcp', headers: { Authorization: `Bearer ${SK}` } } } })).tool?.draft
    ).toMatchObject({ run: { by: 'url', headers: { Authorization: 'Bearer k0abcdef' } } })
  })
})

describe('what is not recognized', () => {
  it('keeps the secret back all the same', () => {
    const { reading, values } = read(`BOXCLOUD_API_KEY=${KEY}`)
    expect(values).toEqual([KEY])
    expect(reading).toEqual({ is: 'unknown', hasSecret: true, why: { is: 'needs_address' } })
  })
  it.each([
    '帮我写一份今天的日报，发给 zhang@example.com',
    '密码忘了怎么办？',
    '密码：见附件',
    'password: ********',
    'api_key: YOUR_API_KEY',
    'The token count is max_tokens: 4096',
    'const password = process.env.PASSWORD',
    '开会时间 10:30，地点 203 会议室',
    'email:foo@bar.com',
    'git clone git@github.com:UCAS-ZTC/Pelago.git',
    '密码 k3f9a2b7 已收好',
    'https://example.com/docs?page=2'
  ])('leaves alone: %s', (source) => {
    expect(findSecrets(source).parts).toEqual([source])
  })
})

it('gives a repeated password the same value, and names the hosts without it', () => {
  const { parts, hosts } = findSecrets(`密码: ${HARD}\n再说一遍 ${HARD} 主机 vps.example.com`)
  expect(parts.filter((part) => typeof part !== 'string').map((part) => part.value)).toEqual([HARD, HARD])
  expect(hosts).toEqual(['vps.example.com'])
})

describe('a tool as the owner has it in hand', () => {
  it('reads the picture: a name, an address and a key on lines of their own', () => {
    const { tool, values } = read(`订单系统\nhttps://orders.example.com/mcp\n密钥 ${KEY}`)
    expect(values).toEqual([KEY])
    expect(tool).toEqual({
      missing: [],
      draft: {
        kind: 'tool_server',
        name: '订单系统',
        forWhom: { who: 'everyone' },
        run: { by: 'url', url: 'https://orders.example.com/mcp', headers: { Authorization: 'Bearer k0abcdef' } }
      }
    })
  })
  it('keeps an address of tools alone, and one with the name of its header', () => {
    expect(read('https://orders.example.com/mcp').tool?.draft).toMatchObject({ run: { by: 'url', url: 'https://orders.example.com/mcp' } })
    expect(read(`https://orders.example.com/mcp\nx-api-key: ${KEY}`).tool?.draft).toMatchObject({
      kind: 'tool_server', run: { headers: { 'x-api-key': 'k0abcdef' } }
    })
  })
  it.each([
    ['a block', (json: string) => `\`\`\`json\n${json}\n\`\`\``],
    ['words around it', (json: string) => `Put this into your settings:\n\n${json}\n\nThen start again.`]
  ])('cuts JSON out of %s', (_name, around) => {
    const json = JSON.stringify({ mcpServers: { box: { command: 'npx', args: ['-y', 'box-mcp'], env: { BOX_API_KEY: KEY } }, map: { url: 'https://map.example.com/mcp' } } }, null, 2)
    const { reading } = read(around(json))
    expect(reading.is === 'tools' && reading.tools.map(({ draft }) => draft.name)).toEqual(['box', 'map'])
  })
  it('names what it leaves out of several, and why', () => {
    const json = JSON.stringify({ mcpServers: { box: { command: 'npx', args: ['box-mcp'] }, old: { type: 'sse', url: 'https://old.example.com/sse' } } })
    expect(read(json).reading).toMatchObject({ is: 'tools', skipped: ['old'], why: { is: 'unsupported', what: 'sse' } })
  })
  it.each([
    [JSON.stringify({ mcpServers: { a: { type: 'sse', url: 'https://a.example.com/sse' } } }), 'sse'],
    [JSON.stringify({ mcpServers: { a: { command: 'npx', args: ['a-mcp'], env: { HOME_DIR: '${HOME}' } } } }), 'variable'],
    [JSON.stringify({ mcpServers: { a: { type: 'http', url: 'https://a.example.com/mcp', oauth: { clientId: 'abc' } } } }), 'own_sign_in'],
    ['[mcp_servers.box]\ncommand = "npx"\nargs = ["box-mcp"]', 'toml']
  ])('says why it cannot read this: %#', (source, what) => {
    expect(read(source).reading).toEqual({ is: 'unknown', hasSecret: false, why: { is: 'unsupported', what } })
  })
  it.each([
    ['cmd /c npx -y box-mcp', 'box', 'cmd'],
    ['"C:\\Program Files\\Orders\\orders.exe" --stdio', 'orders', 'C:\\Program Files\\Orders\\orders.exe'],
    ['C:\\tools\\orders.exe --stdio', 'orders', 'C:\\tools\\orders.exe']
  ])('starts a program: %s', (source, name, command) => {
    expect(read(source).tool?.draft).toMatchObject({ kind: 'tool_server', name, run: { by: 'command', command } })
  })
  it('takes a curl example of a server of tools for one', () => {
    const { tool } = read(`curl -X POST https://orders.example.com/mcp -H 'Content-Type: application/json' -H 'Authorization: Bearer ${SK}' -d '{"method":"tools/list"}'`)
    expect(tool?.draft).toMatchObject({
      kind: 'tool_server', run: { url: 'https://orders.example.com/mcp', headers: { Authorization: 'Bearer k0abcdef' } }
    })
  })
  it('asks for the key of an address without one', () => {
    expect(read('https://api.example.com/v1/items').tool).toMatchObject({ missing: ['secret', 'keyGoes'], draft: { kind: 'web_service', name: 'Example' } })
    expect(read('天气\nhttps://api.example.com/v1').tool?.draft.name).toBe('天气')
  })
  it('asks which of two keys it is', () => {
    const { tool } = read(`https://api.example.com/v1\nApp key: ${KEY}\nApp secret: ${SK}`)
    expect(tool?.missing).toContain('whichKey')
    expect(tool?.keys).toEqual([{ ref: 'k0abcdef', label: 'App key' }, { ref: 'k1abcdef', label: 'App secret' }])
    expect(withOtherKey(tool!.draft, 'k1abcdef')).toMatchObject({ secretRef: 'k1abcdef' })
  })
  it.each([
    'https://github.com/acme/mcp-server',
    'https://gitlab.com/acme/mcp',
    'https://www.npmjs.com/package/box-mcp',
    'https://github.com/acme/orders'
  ])('never takes the page of a project for a tool: %s', (source) => {
    const why = { is: 'project_page', address: source }
    expect(read(source).reading).toEqual({ is: 'unknown', hasSecret: false, why })
    expect(read(`${source}\nkey: ${KEY}`).reading).toMatchObject({ is: 'unknown', why })
  })
  it('keeps the addresses of GitHub and GitLab that are tools', () => {
    expect(read('https://api.githubcopilot.com/mcp/').tool?.draft.kind).toBe('tool_server')
    expect(read('https://gitlab.com/api/v4/mcp').tool?.draft.kind).toBe('tool_server')
  })
  it.each([
    ['https://acme.atlassian.net/jira/software', 'jira', 'https://acme.atlassian.net'],
    ['https://linear.app/acme/team', 'linear', 'https://linear.app'],
    ['https://gitea.acme.dev/', 'gitea', 'https://gitea.acme.dev']
  ])('leads to the online service: %s', (source, service, address) => {
    expect(read(source).reading).toMatchObject({ is: 'unknown', why: { is: 'online_service', service, address } })
  })
})
