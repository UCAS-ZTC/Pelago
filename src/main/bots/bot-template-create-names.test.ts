import { describe, expect, it } from 'vitest'
import { proposalCreateParams, type BotProposal } from '../../shared/bots/bot-proposal'
import { botTemplateNamesShown } from '../../shared/bots/bot-template-text'
import { botTemplate } from '../../shared/bots/bot-templates'
import { templatePackage } from './bot-template-create'

const template = botTemplate('executive-secretary')!
/** The reader's language, as a prefix. */
const t = (_key: string, english: string): string => `zh:${english}`

describe('an employee hired from a template', () => {
  it('has its schedules named as the owner read them', () => {
    const params = proposalCreateParams(
      { name: 'Ada', purpose: '', templateId: template.id } as unknown as BotProposal,
      'pelago-direct',
      { templatePackages: true, ...botTemplateNamesShown(template, t) }
    )
    const made = templatePackage(template, [], {
      language: 'zh',
      shownName: params.templateNameShown,
      scheduleNames: params.fromTemplate!.scheduleNames
    })
    const name = 'zh:Executive secretary: zh:Daily top-3 priorities'
    expect(made.schedules.map((schedule) => schedule.name)).toEqual([name])
    expect(made.setup!.schedulesOff).toEqual([name])
  })

  it('keeps the English names when an older client sends none', () => {
    expect(templatePackage(template, []).schedules[0]!.name).toBe(
      'Executive secretary: Daily top-3 priorities'
    )
  })
})
