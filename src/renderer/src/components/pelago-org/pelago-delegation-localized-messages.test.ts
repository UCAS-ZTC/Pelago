import { describe, expect, it } from 'vitest'
import { translateZh as t } from '@/i18n/catalog-translate.test-fixture'
import en from '../../../../shared/i18n/pelago-en.json'
import zh from '../../../../shared/i18n/pelago-zh.json'
import zhHant from '../../../../shared/i18n/pelago-zh-Hant.json'
import {
  PELAGO_SYSTEM_NOTE_WORDS,
  pelagoSystemNoteText
} from '../../../../shared/ztc-bots/pelago-system-note'
import {
  formatLocalizedDelegationNote,
  localizeDelegationNotesIn
} from './pelago-delegation-localized-messages'

describe('notes Pelago writes about delegated work', () => {
  it.each([
    ['慢速调研员 was paused.', '慢速调研员 已被暂停。'],
    ['Subordinate 质量验证工程师 was paused.', '质量验证工程师 已被暂停。'],
    [
      'No progress for 30 minutes (timeout 30m).',
      '已经 30 分钟没有进展（提醒时间为 30 分钟）。'
    ],
    [
      'Batch fail-fast circuit-breaker triggered by D-119a708a: No progress for 1 minutes (timeout 1m).',
      '同一批任务中有一个失败，这个任务已取消：已经 1 分钟没有进展（提醒时间为 1 分钟）。'
    ],
    ['Exceeded maximum rework revisions (3).', '已经返工 3 次，仍然没有通过。'],
    ['Session start failed: 没有可用的模型', '任务没能开始：没有可用的模型'],
    ['(Subordinate finished its turn without producing text output.)', '工作结束了，但没有留下文字结果。'],
    ['Only thought about it this time, without writing an answer.', '这次只想了想，没有写出回答。'],
    ['Subordinate turn ended with outcome "failure".', '失败了，没有记录原因。打开对话可以看到停在哪里。'],
    ['Agent pelago-direct failure.', '失败了，没有记录原因。打开对话可以看到停在哪里。'],
    ['Agent codex interruption.', '还没做完就中断了，例如 Pelago 被关闭。'],
    ['上游数据缺失', '上游数据缺失']
  ])('%s', (stored, shown) => {
    expect(formatLocalizedDelegationNote(t, stored)).toBe(shown)
    expect(pelagoSystemNoteText(stored, 'zh')).toBe(shown)
  })

  it('translates a note inside a report or a saved Home card and keeps every other word', () => {
    const stored = '**写周报**\n\nNo progress for 30 minutes (timeout 30m).\n\nNo progress for me either.'
    expect(localizeDelegationNotesIn(t, stored)).toBe(
      '**写周报**\n\n已经 30 分钟没有进展（提醒时间为 30 分钟）。\n\nNo progress for me either.'
    )
    expect(
      localizeDelegationNotesIn(t, '**异常说明**：No progress for 30 minutes (timeout 30m).')
    ).toBe('**异常说明**：已经 30 分钟没有进展（提醒时间为 30 分钟）。')
  })

  it('says the same on cards as in the catalogs', () => {
    const says = (index: 0 | 1 | 2) =>
      Object.fromEntries(
        Object.entries(PELAGO_SYSTEM_NOTE_WORDS).map(([id, words]) => [id, words[index]])
      )
    expect(en.ztc.org.delegation.systemError).toEqual(says(0))
    expect(zh.ztc.org.delegation.systemError).toEqual(says(1))
    expect(zhHant.ztc.org.delegation.systemError).toEqual(says(2))
  })
})
