// What somebody does in the first minutes after installing: choose a language, connect a model, pick a
// team, hand over a task and accept the result. The words are those on the Chinese screen.

/** `model` is a stand-in AI service on this computer: no account and no money are needed. */
export async function walkThroughFirstUse(app, model) {
  await app.waitForText('Pelago', 60_000)
  await app.click('简体中文')
  await app.waitForText('你好，欢迎来到 Pelago')
  await app.click('下一步')

  await app.click('接入模型')
  await app.click('自定义服务')
  await app.type('#pmf-add-url', model.baseUrl)
  await app.type('#pmf-add-key', model.key)
  await app.click('接入')
  await app.waitUntilGone('选择你用的 AI 服务')
  await app.shot('model-connected')
  await app.click('下一步')

  await app.click('一人自媒体公司')
  await app.click('下一步')
  await app.waitForText('使用的 AI')
  await app.click('启动 AI 公司')
  // The welcome window stays while it hires the team.
  await app.waitUntilGone('快速上手', 120_000)
  // Before the first briefing (09:00) a new company sees the quiet page, afterwards the three cards: both greet the owner.
  await app.waitForText('好，创始人', 60_000)
  await app.shot('company-started')

  const { bots } = await app.call('bots.list')
  if (bots.length < 2) {
    throw new Error(`The chosen team should bring several employees, found ${bots.length}.`)
  }

  await app.type('textarea', '请写三句欢迎新同事的话')
  await app.click('发送')
  await app.click('查看结果', 90_000)
  await app.waitForText(model.replyPrefix)
  await app.click('验收通过', 60_000)
  await waitForTask(app, 'accepted')
  await app.shot('task-accepted')
  return snapshotCompany(app)
}

/** Everything a person would miss if it were gone after a restart or an update. */
export async function snapshotCompany(app) {
  const [{ bots }, org, { delegations }, fabric, { automations }] = [
    await app.call('bots.list'),
    await app.call('bots.org.state'),
    await app.call('bots.delegation.list'),
    await app.call('pelago.modelFabric.list'),
    await app.call('automation.list')
  ]
  return {
    employees: bots.map((bot) => `${bot.id} ${bot.name}`).sort(),
    departments: (org.departments ?? []).map((unit) => `${unit.deptId} ${unit.name}`).sort(),
    tasks: delegations.map((task) => `${task.delegationId} ${task.status} ${task.title}`).sort(),
    models: (fabric.providers ?? [])
      .map((provider) => `${provider.id} ${provider.baseUrl} keys:${provider.keys?.length ?? 0}`)
      .sort(),
    schedules: automations.map((entry) => `${entry.id} ${entry.name} ${entry.rrule}`).sort()
  }
}

async function waitForTask(app, status) {
  const deadline = Date.now() + 30_000
  let seen = []
  while (Date.now() < deadline) {
    seen = (await app.call('bots.delegation.list')).delegations.map((task) => task.status)
    if (seen.includes(status)) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  throw new Error(`No task became ${status}: ${seen.join(', ')}`)
}
