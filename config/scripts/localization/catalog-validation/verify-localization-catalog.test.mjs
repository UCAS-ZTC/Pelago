import { describe, expect, it, vi } from 'vitest'
import { verifyPelagoOverlayCatalogs } from './verify-localization-catalog.mjs'

describe('[R2-23] verifyPelagoOverlayCatalogs strict 3-locale parity gate', () => {
  const baseEnCatalog = { app: { name: 'Pelago' } }
  const baseZhCatalog = { app: { name: 'Pelago' } }
  const baseZhHantCatalog = { app: { name: 'Pelago' } }

  it('passes when all three overlays match and cover static pelago.* / ztc.* references', () => {
    const code = verifyPelagoOverlayCatalogs({
      baseEnCatalog,
      baseZhCatalog,
      baseZhHantCatalog,
      pelagoEnCatalog: { pelago: { greeting: 'Hello {{name}}' } },
      pelagoZhCatalog: { pelago: { greeting: '你好 {{name}}' }, ztc: { ok: '确定' } },
      pelagoZhHantCatalog: { pelago: { greeting: '你好 {{name}}' }, ztc: { ok: '確定' } },
      references: [
        { filePath: 'src/a.tsx', line: 1, column: 1, key: 'pelago.greeting', fallback: 'Hello {{name}}' },
        { filePath: 'src/a.tsx', line: 2, column: 1, key: 'ztc.ok', fallback: 'OK' }
      ]
    })
    expect(code).toBe(0)
  })

  it('fails when a key is missing in pelago-zh.json or pelago-zh-Hant.json', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(
        verifyPelagoOverlayCatalogs({
          baseEnCatalog,
          baseZhCatalog,
          baseZhHantCatalog,
          pelagoEnCatalog: { pelago: { a: 'A', b: 'B' } },
          pelagoZhCatalog: { pelago: { a: '甲' } },
          pelagoZhHantCatalog: { pelago: { a: '甲', b: '乙' } },
          references: []
        })
      ).toBe(1)

      expect(
        verifyPelagoOverlayCatalogs({
          baseEnCatalog,
          baseZhCatalog,
          baseZhHantCatalog,
          pelagoEnCatalog: { pelago: { a: 'A' } },
          pelagoZhCatalog: { pelago: { a: '甲' } },
          pelagoZhHantCatalog: { pelago: {} },
          references: []
        })
      ).toBe(1)
    } finally {
      errSpy.mockRestore()
    }
  })

  it('fails when a static t("pelago....") source reference is absent from zh/zh-Hant or placeholders drift', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(
        verifyPelagoOverlayCatalogs({
          baseEnCatalog,
          baseZhCatalog,
          baseZhHantCatalog,
          pelagoEnCatalog: { pelago: { known: 'Known' } },
          pelagoZhCatalog: { pelago: { known: '已知' } },
          pelagoZhHantCatalog: { pelago: { known: '已知' } },
          references: [
            { filePath: 'src/new.tsx', line: 10, column: 5, key: 'pelago.untranslated.key', fallback: 'New' }
          ]
        })
      ).toBe(1)

      expect(
        verifyPelagoOverlayCatalogs({
          baseEnCatalog,
          baseZhCatalog,
          baseZhHantCatalog,
          pelagoEnCatalog: { pelago: { count: 'Total {{count}}' } },
          pelagoZhCatalog: { pelago: { count: '总计' } },
          pelagoZhHantCatalog: { pelago: { count: '總計' } },
          references: []
        })
      ).toBe(1)
    } finally {
      errSpy.mockRestore()
    }
  })
})
