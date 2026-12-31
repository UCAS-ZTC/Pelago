import { describe, expect, it } from 'vitest'
import { translateZh as t } from '@/i18n/catalog-translate.test-fixture'
import { fenceQuotedText, inlineUntrusted } from '../../../../../../shared/quoted-text-fence'
import { localizePelagoChatLine } from './pelago-chat-line-i18n'
import { localizePelagoDirectTurnNotice } from './pelago-direct-notice-i18n'

/** As the host saves it: its header on one line without brackets, then what the model said. */
const saved = (header: string, said?: string): string =>
  said ? `${inlineUntrusted(header)}\n${fenceQuotedText(said)}` : inlineUntrusted(header)

describe('lines Pelago writes into a chat', () => {
  it('says which model did a step and what it answered, without levels or marks', () => {
    expect(
      localizePelagoChatLine(
        saved('[Model subtask completed] pelago-direct@openrouter/z-ai/glm-5 \u00b7 3 files', '写好了。\n第二行'),
        t
      )
    ).toBe('交给 z-ai/glm-5 的这一步已经做完。 改动了 3 个文件。\n写好了。\n第二行')
  })

  it('reads the lines of older versions', () => {
    const line = (header: string, said?: string) => localizePelagoChatLine(saved(header, said), t)
    expect(line('[Model subtask completed] pelago-direct@p/gm (economy)')).toBe('交给 gm 的这一步已经做完。')
    expect(line('[Model subtask completed \u00b7 escalated economy\u2192balanced] pelago-direct@p/gm')).toBe(
      '换了更强的模型 gm，这一步已经做完。'
    )
    expect(line('[Model subtask failed] codex (frontier)', 'Subrun ended before creating a turn.')).toBe(
      '交给 另一个模型 的这一步没有做成。\n还没做完就中断了。'
    )
    expect(line('[Model subtask timeout] claude/opus (frontier)')).toBe(
      '交给 opus 的这一步用时太久，已经停下。'
    )
  })

  it('reads the lines about looking around and tidying up', () => {
    expect(
      localizePelagoChatLine('Look around turned off: the last 10 looks failed. Turn it back on in Settings.', t)
    ).toBe('巡视连续失败了 10 次，已经自动关闭。可以在这位员工的设置里重新打开。')
    expect(localizePelagoChatLine('Look around turned on', t)).toBe('已打开巡视。')
    expect(
      localizePelagoChatLine('Look around updated: looks for: PRs; Each morning at 8 AM, weekdays', t)
    ).toBe('已修改巡视的设置。')
    expect(
      localizePelagoChatLine(
        "Tidy-up turned off: the last 10 tidy-ups failed. The last tidy-up didn't finish.",
        (key, fallback) => (key === 'bots.failures.tidyUpUnfinished' ? '上次整理没有完成。' : fallback!)
      )
    ).toBe('Memory tidy-up was turned off because it failed {{count}} times in a row. {{reason}}')
  })

  it('explains company model settings without ids and levels', () => {
    expect(
      localizePelagoDirectTurnNotice(
        'Model downgraded by organization policy (maxTier: economy): p1/big (frontier) \u2192 p2/small (economy).',
        t
      )
    ).toBe('公司设置不允许在这里使用 big，这个聊天改用 small。')
  })

  it('reads the line earlier versions wrote at the start of every turn', () => {
    const line = 'Host MCP server(s) unavailable for this turn: consensus, bitbrowser, notion'
    expect(localizePelagoDirectTurnNotice(line, t)).toBe('当时没接上：Consensus, Bitbrowser, Notion。没用到就不用管。')
  })

  it('leaves everything else alone', () => {
    expect(localizePelagoChatLine('Look around the shop and tell me', t)).toBeNull()
    expect(localizePelagoChatLine('Model subtask', t)).toBeNull()
  })
})
