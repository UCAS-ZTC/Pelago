import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { summarizeReleaseBody } from './release-body-summary'

describe('summarizeReleaseBody', () => {
  it('turns the published v0.1.39 page into an introduction and one line per change', () => {
    const page = readFileSync(
      resolve(import.meta.dirname, '../../../../docs/releases/v0.1.39.md'),
      'utf8'
    )
    const body = `${page}\n---\n- **Commit**: \`1d9a2032\`\n- **Installer**: \`Pelago-0.1.39-windows-setup.exe\``
    expect(summarizeReleaseBody(body).split('\n')).toEqual([
      '修复从 v0.1.37 或更早版本升级后无法派活的问题，建议所有 v0.1.38 用户升级。第一次使用更容易上手，审批改为按事项进行并可在聊天里直接回答，定时任务失败有人跟进。',
      '• 升级后派活恢复正常',
      '• 第一次使用更容易',
      '• 说明换成大白话',
      '• 定时任务容易找到',
      '• 汇报会送达上级',
      '• 审批按事项，不再一步一问'
    ])
  })

  it('stops between items when the text gets long, never inside a sentence', () => {
    const item = (name: string): string => `- ${name}${'字'.repeat(60)}。${'尾'.repeat(200)}。`
    const lines = summarizeReleaseBody([item('甲'), item('乙'), item('丙')].join('\n'), 150).split(
      '\n'
    )
    expect(lines).toEqual([`• 甲${'字'.repeat(60)}。`, `• 乙${'字'.repeat(60)}。`])
  })

  it('never shows headings, rules, tables, nested points or build details', () => {
    const body = [
      '# Pelago v9.9.9',
      'First line of the',
      'introduction.',
      '## Highlights',
      '| a | b |',
      '1. Numbered point',
      '* Starred point',
      '  - nested detail',
      '***',
      '- **Commit**: `abcdef`'
    ].join('\n')
    expect(summarizeReleaseBody(body)).toBe(
      'First line of the introduction.\n• Numbered point\n• Starred point'
    )
  })

  it('is empty when the page has only headings', () => {
    expect(summarizeReleaseBody('# Pelago v9.9.9\n\n## Changes')).toBe('')
  })

  it('strips formatting and markup', () => {
    expect(summarizeReleaseBody('> [!NOTE]\n> - **Fast** [Link](https://a.b)')).toBe('• Fast Link')
    expect(summarizeReleaseBody('Safe <img src=x onerror=alert(1)> text here.')).toBe(
      'Safe text here.'
    )
  })

  it('stays fast and short on hostile input', () => {
    const start = Date.now()
    const summary = summarizeReleaseBody(`- Clean bullet\n- ${'['.repeat(60_000)}`)
    expect(Date.now() - start).toBeLessThan(250)
    expect(summary).toBe('• Clean bullet')
    expect(summarizeReleaseBody('字'.repeat(5_000)).length).toBeLessThanOrEqual(340)
  })
})
