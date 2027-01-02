import { describe, expect, it } from 'vitest'
import { memorySubjects } from './pelago-memory-subjects'

const of = (text: string): string[] => memorySubjects(text).subjects

describe('what a memory is about', () => {
  it('names the subjects of dated Chinese lines without headings, and not what is said about them', () => {
    expect(
      of(`- 2026-10-22 椅子放在二楼储物间，共 90 把。
- 2026-11-12 场地布置收费：40 人以内 1280 元，41 到 80 人 1960 元，81 到 120 人 2750 元，含搬运和收场。
- 2026-11-30 合作过的客户打九折。云帆公司去年合作过两次。
- 2026-12-20 发票在活动后三个工作日开。
`)
    ).toEqual(['椅子', '场地布置收费', '合作过的客户打九折', '发票'])
    expect(
      of(`- 2026-11-03 会议室周五下午例行打扫，不安排外人。
- 2026-11-18 约客户见面只约周二、周四上午 10:00 到 11:30，别的时间不约。
- 2026-12-09 云帆公司的联系人换了：原来的沈经理已经离职，现在是周敏女士。
- 2026-12-15 读书日是 4 月 23 日，当天一楼可以用到 18:00。
`)
    ).toEqual(['会议室', '约客户见面', '云帆公司的联系人换了', '读书日'])
    expect(
      of(`- 2026-10-30 对外邮件落款写“青禾活动工作室”，不写别的名字。
- 2026-11-07 对外文字一律用“您”，不用感叹号。
- 2026-12-02 报价和邮件里金额写阿拉伯数字，单位写“元”。
- 2026-12-11 海报底色用浅色。
`)
    ).toEqual(['对外邮件落款', '对外文字', '报价和邮件里金额', '海报底色'])
  })

  it('takes headings, labels, tables and prose as they come, and English as well', () => {
    expect(
      of(`# 执行处记忆

## 价格
- **椅子租金**：每把 5 元
- 注意：押金必须先收

## 供应商
| 名称 | 电话 |
| --- | --- |
| 大华 | 555 |
`)
    ).toEqual(['价格', '椅子租金', '押金', '供应商', '名称 / 电话'])
    expect(
      of(`- [2026-11-12] Venue price list: up to 40 people 1280
- Chairs are stored on the second floor
  - ninety of them
- Ask Li for the key of the hall, she is in on Mondays

Invoices must go out within three days.
The second line of the same paragraph.
`)
    ).toEqual(['Venue price list', 'Chairs', 'Ask Li for the key of the hall', 'Invoices'])
  })

  it('names nothing of an empty file, of code and of comments, and every subject once', () => {
    expect(of('')).toEqual([])
    expect(of('<!-- kept by Pelago -->\n```\n- 密码箱在楼上\n```\n- 发票：三天\n- 发票：改为两天\n')).toEqual(['发票'])
  })

  it('leaves nothing out below sixty subjects, and says how many are not named above it', () => {
    const notes = (n: number): string => Array.from({ length: n }, (_, i) => `- 客户${'甲乙丙丁戊己庚辛'[i % 8]}${'天地人和春夏秋冬'[Math.floor(i / 8) % 8]}资料${i}：在柜子里`).join('\n')
    expect(memorySubjects(notes(60))).toMatchObject({ left: 0 })
    const many = memorySubjects(notes(64))
    expect(many.subjects).toHaveLength(60)
    expect(many.left).toBe(4)
    expect(many.subjects.at(-1)).toContain('63')
    const sorted = memorySubjects(`# M\n## 客户\n${notes(64)}\n## 价格\n- 椅子：5 元\n`)
    expect(sorted).toEqual({ subjects: ['客户', '价格'], left: 0 })
  })
})
