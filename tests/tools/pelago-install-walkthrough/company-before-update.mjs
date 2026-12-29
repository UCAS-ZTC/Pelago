// A small company made with the older version, and what must still be there after the update.
import { isDeepStrictEqual } from 'node:util'
import { snapshotCompany } from './first-use.mjs'

const CHIEF = '小周'
const WRITER = '小林'

/** Makes a model service, two employees, a department, a chat, a finished task and a schedule. */
export async function buildOlderCompany(app, model) {
  await app.waitForText('Pelago', 60_000)
  await app.click('简体中文')
  await app.click('稍后再说')

  await app.call('pelago.modelFabric.upsertProvider', {
    id: 'stand-in',
    label: '测试服务',
    presetId: 'custom',
    protocol: 'openai-chat',
    baseUrl: model.baseUrl,
    authHeaderMode: 'bearer',
    models: [{ id: 'fake-chat' }]
  })
  await app.call('pelago.modelFabric.addKey', { providerId: 'stand-in', secret: model.key })
  const hired = {}
  for (const name of [CHIEF, WRITER]) {
    const { bot } = await app.call('bots.create', {
      name,
      agent: 'pelago-direct',
      skipFirstRun: true,
      botLanguage: 'zh',
      permissionMode: 'accept-edits',
      modelFabric: { providerId: 'stand-in', modelId: 'fake-chat' }
    })
    hired[name] = bot.id
  }
  await app.call('bots.org.assign', { botId: hired[CHIEF], role: 'chief', title: '总裁助理' })
  await app.call('bots.org.departments.upsert', {
    name: '内容部',
    headBotId: hired[WRITER],
    memberBotIds: [hired[WRITER]],
    promoteHeadToLead: true
  })
  await app.call('automation.create', {
    name: '每天的待办',
    prompt: '列出今天最该做的三件事。',
    agentId: 'pelago-direct',
    bot: { botId: hired[WRITER], runsIn: 'new', resultsTo: 'none' },
    workspaceMode: 'existing',
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: Date.now(),
    enabled: true
  })
  await app.call('bots.chat.send', { botId: hired[WRITER], text: '你好，请介绍一下自己。' })
  await finishTask(app, hired[WRITER], '更新前的任务')
  await openEmployee(app, WRITER)
  await app.waitForText(model.replyPrefix, 60_000)
  await app.shot('chat-before-update')
  return snapshotCompany(app)
}

/** Compares with `before`, reads the old chat, then works on: a new message and a new task. */
export async function checkCompanyAfterUpdate(app, model, before) {
  await app.waitForText(WRITER, 90_000)
  await app.shot('first-screen-after-update')
  const after = await snapshotCompany(app)
  for (const part of Object.keys(before)) {
    if (!isDeepStrictEqual(before[part], after[part])) {
      throw new Error(
        `${part} changed in the update.\nBefore: ${before[part].join('; ')}\nAfter: ${after[part].join('; ')}`
      )
    }
  }
  await openEmployee(app, WRITER)
  await app.waitForText('你好，请介绍一下自己。', 60_000)
  await app.shot('old-chat-after-update')

  const { bots } = await app.call('bots.list')
  const writer = bots.find((bot) => bot.name === WRITER)
  const asked = model.requestCount()
  await app.call('bots.chat.send', { botId: writer.id, text: '更新之后还记得我吗？' })
  await waitUntil('an answer after the update', () => model.requestCount() > asked)
  await app.waitForText('更新之后还记得我吗？')
  await finishTask(app, writer.id, '更新后的任务')
  await app.shot('work-goes-on')
}

async function finishTask(app, botId, title) {
  const { delegation } = await app.call('bots.delegation.dispatch', {
    toBot: botId,
    title,
    body: '请写一句欢迎语。'
  })
  const task = async () =>
    (await app.call('bots.delegation.list')).delegations.find(
      (entry) => entry.delegationId === delegation.delegationId
    )
  await waitUntil(`the task "${title}" to be handed in`, async () => (await task())?.status === 'submitted')
  await app.call('bots.delegation.action', {
    delegationId: delegation.delegationId,
    action: 'accept'
  })
}

/** Opens the chat from the list on the left. */
function openEmployee(app, name) {
  return waitUntil(`the employee ${name}`, () =>
    app.evaluate(`(() => {
      const row = [...document.querySelectorAll('*')].filter(
        (el) => !el.children.length && el.textContent.trim() === ${JSON.stringify(name)} && el.getBoundingClientRect().left < 300
      ).at(-1)
      row?.click()
      return Boolean(row)
    })()`)
  )
}

async function waitUntil(what, check, waitMs = 90_000) {
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    if (await check()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`Gave up waiting for ${what}.`)
}
