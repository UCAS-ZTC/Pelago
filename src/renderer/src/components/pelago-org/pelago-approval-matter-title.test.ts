import { expect, it } from 'vitest'
import { englishTranslate } from '../../../../shared/i18n/english-translate'
import { approvalMatterTitle } from './pelago-approval-matter-title'

const COMMAND = "Remove-Item -LiteralPath 'D:\\shop\\.orca\\bots\\_shared\\deliverables\\draft.txt'"
const sheet = (payload: object) =>
  ({ action: 'exec.shell', targetId: COMMAND, summary: COMMAND, actorBotName: 'Ada', payloadJson: JSON.stringify({ command: COMMAND, ...payload }) }) as never

it('says what a request is about, not the command, and keeps the words of one that cannot say it', () => {
  const t = englishTranslate as never
  const named = approvalMatterTitle(
    sheet({ boundary: 'lasting_delete', boundaryTarget: 'draft.txt', boundaryDetail: { actionKind: 'lasting_delete', target: 'draft.txt' } }),
    t
  )
  expect(named).toContain('draft.txt')
  expect(named).not.toContain('Remove-Item')
  for (const payload of [{}, { boundary: 'unclear', boundaryDetail: { actionKind: 'unclear', target: 'x' } }, { boundary: 'lasting_delete', boundaryDetail: { actionKind: 'lasting_delete' } }]) {
    expect(approvalMatterTitle(sheet(payload), t)).toContain('Remove-Item')
  }
})
