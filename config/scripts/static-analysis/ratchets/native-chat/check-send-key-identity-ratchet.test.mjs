import { describe, expect, it } from 'vitest'
import {
  collectUnsafeSendKeyCounts,
  countUnsafeSendKeys,
  main,
  verifySendKeyAnchors
} from './check-send-key-identity-ratchet.mjs'

describe('check-send-key-identity-ratchet', () => {
  it('flags mutable array indexes and transient key generators in structured chat message lists', () => {
    const badIndex = `
      export function List({ messages }) {
        return <div>{messages.map((msg, index) => <MessageRow key={index} message={msg} />)}</div>
      }
    `
    expect(countUnsafeSendKeys('List.tsx', badIndex)).toBe(1)

    const badTemplateIndex = `
      export function List({ slots }) {
        return <div>{slots.map((slot, i) => <NativeChatTranscriptRow key={\`row-\${i}\`} slot={slot} />)}</div>
      }
    `
    expect(countUnsafeSendKeys('List.tsx', badTemplateIndex)).toBe(1)

    const badVirtualIndex = `
      export function List({ virtualItems }) {
        return <div>{virtualItems.map((item) => <div key={item.index}><NativeChatTranscriptRow /></div>)}</div>
      }
    `
    expect(countUnsafeSendKeys('List.tsx', badVirtualIndex)).toBe(1)

    const badTransient = `
      export function List({ messages }) {
        return (
          <div>
            {messages.map((msg) => <MessageRow key={Math.random()} message={msg} />)}
            {messages.map((msg) => <MessageRow key={Date.now()} message={msg} />)}
          </div>
        )
      }
    `
    expect(countUnsafeSendKeys('List.tsx', badTransient)).toBe(2)

    const badKeyExtractor = `
      export function MobileList({ rows }) {
        return <FlatList data={rows} keyExtractor={(_, idx) => String(idx)} />
      }
    `
    expect(countUnsafeSendKeys('MobileList.tsx', badKeyExtractor)).toBe(1)
  })

  it('allows stable SendKey / clientMessageId / nativeChatSlotKey / message.id keys', () => {
    const good = `
      export function List({ messages, slots, virtualItems, rows }) {
        return (
          <div>
            {messages.map((msg) => <MessageRow key={msg.id} message={msg} />)}
            {messages.map((msg) => <MessageRow key={agentJournalSubmissionKey(msg.clientMessageId)} message={msg} />)}
            {slots.map((slot, index) => <div key={nativeChatSlotKey(slot)} data-idx={index}><NativeChatTranscriptRow slot={slot} /></div>)}
            {virtualItems.map((item) => <Fragment key={item.key}><NativeChatTranscriptRow /></Fragment>)}
            <FlatList data={rows} keyExtractor={(row) => row.item.id} />
          </div>
        )
      }
    `
    expect(countUnsafeSendKeys('GoodList.tsx', good)).toBe(0)
  })

  it('passes cleanly on the real Pelago repository with zero SendKey anchor or key violations', () => {
    expect(verifySendKeyAnchors(process.cwd())).toEqual([])
    expect([...collectUnsafeSendKeyCounts(process.cwd()).entries()]).toEqual([])
    expect(main(process.cwd())).toBe(0)
  })
})
