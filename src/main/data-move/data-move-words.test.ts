// The sentences of the window in the three languages, through the real catalogs.
import { expect, it } from 'vitest'
import { mainI18n, setMainUiLanguage, translateMain } from '../i18n/main-i18n'
import { movedView, offerView, orcaView, putOffView } from './data-move-words'

const COUNT = { files: 10, bytes: 2e9, needed: 1, free: 2, enough: true, withoutDownloads: false }
const words = async (language: 'zh' | 'zh-Hant' | 'en') => {
  await setMainUiLanguage(language)
  return { lang: mainI18n.language, t: translateMain }
}

it('names the other program by its own name, in every language', async () => {
  for (const language of ['en', 'zh', 'zh-Hant'] as const) {
    const view = orcaView(await words(language))
    expect(view.title).toContain('Orca')
    expect(view.text).toContain('Orca')
  }
})

it('speaks Chinese to a Chinese owner', async () => {
  const port = await words('zh')
  expect(offerView(port, COUNT)).toMatchObject({
    title: '公司数据迁移到新文件夹',
    facts: [
      { label: '大小', value: '1.86 GB' },
      { label: '用时', value: '不到 1 分钟' }
    ],
    buttons: [{ label: '开始' }, { label: '稍后' }]
  })
  expect(putOffView(port, 'no-space', null, 1e9).facts).toEqual([
    { label: '缺少空间', value: '954 MB' }
  ])
  expect(
    JSON.stringify(
      movedView(port, { employees: ['a'], chats: 3, bytes: 1 } as unknown as Parameters<
        typeof movedView
      >[1])
    )
  ).not.toMatch(/[a-z]{4,}(?=[^"]*[\u4e00-\u9fff])/)
})
