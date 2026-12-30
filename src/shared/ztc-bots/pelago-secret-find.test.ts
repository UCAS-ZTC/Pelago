import { describe, expect, it } from 'vitest'
import { findSecrets } from './pelago-secret-find'

// Put together here, so that no secret-shaped text stands in the file.
const WORD = ['Tr1al', 'Only', '9931'].join('')
const HARD = ['aB3', '$x', '!Q9z'].join('')

const kept = (text: string): string[] =>
  findSecrets(text).parts.flatMap((part) => (typeof part === 'string' ? [] : [part.value]))

describe('a login inside a sentence', () => {
  it.each([
    ['words around it', `服务器 203.0.113.7:22:deploy:${WORD} 帮我看一下它能不能连上`],
    ['no space before the sentence goes on', `服务器203.0.113.7:22:deploy:${WORD}，帮我看一下`],
    ['a user name of its own', `203.0.113.7:22:zhang:${WORD}`],
    ['a user name of its own, in a sentence', `use 203.0.113.7:22:zhang:${WORD}, then tell me`],
    ['dashes', `新机器 203.0.113.7----zhang----${WORD} 登记一下`],
    ['bars', `203.0.113.7|22|zhang|${WORD} 登记一下`],
    ['full-width colons', `203.0.113.7：22：zhang：${WORD} 登记一下`],
    ['a name for the host', `vps.example.com:22:zhang:${WORD} 登记一下`],
    ['words in a line', `机器 203.0.113.7 22 root ${WORD} 帮我登记`],
    ['a comma behind words in a line', `机器 203.0.113.7 22 root ${WORD}，帮我登记`]
  ])('is found: %s', (_, text) => {
    expect(kept(text)).toEqual([WORD])
  })

  it('takes a password with signs to its end', () => {
    expect(kept(`203.0.113.7:22:zhang:${HARD}`)).toEqual([HARD])
    expect(kept(`203.0.113.7:22:zhang:${HARD} 帮我看`)).toEqual([HARD])
  })

  it.each([
    ['a mapped port', 'docker run -p 127.0.0.1:8080:80 web'],
    ['a line of a log', '203.0.113.7:443:GET:/index.html 200'],
    ['an address and a sentence', '203.0.113.7 root 帮我看看这台机器'],
    ['an address, a port and a sentence', '203.0.113.7:22 root is the user name there'],
    ['a table with bars', 'example.com|open|filtered|closed'],
    ['a time', 'at 10:22:33 the server example.com answered']
  ])('finds nothing in %s', (_, text) => {
    expect(kept(text)).toEqual([])
  })

  it('stays fast on a long text without an address', () => {
    const start = performance.now()
    kept('a-'.repeat(60_000))
    kept('-'.repeat(120_000))
    kept('a.'.repeat(60_000))
    expect(performance.now() - start).toBeLessThan(3000)
  })
})
