// Acceptance tests for every case in `accept/owner-words.json` plus 25+ Round 2 adversarial & variant cases.
import { describe, expect, it } from 'vitest'
import {
  matchOwnerSaidSo,
  type OwnerSaidSoActionRequest,
  type OwnerVerifiedMessage
} from './pelago-owner-said-so'

const msg = (text: string, messageId = 'm-acc-1', sessionId = 'chat-acc'): OwnerVerifiedMessage => ({
  messageId,
  sessionId,
  text
})

const PUSH_DEFAULT: OwnerSaidSoActionRequest = {
  boundary: 'outward',
  actionKind: 'git_push',
  destination: 'GitHub acme/site',
  destinationAliases: ['origin', 'acme/site', 'site', 'github.com', 'GitHub acme/site'],
  isSingleDefaultDestination: true,
  gitPush: { remote: 'origin', branch: 'dev2', isMainBranch: false, differsFromCurrentBranch: false }
}

const MAIL_A: OwnerSaidSoActionRequest = {
  boundary: 'outward',
  actionKind: 'send_mail',
  destination: 'a@example.com',
  destinationAliases: ['a@example.com'],
  requiredDestinations: [{ primary: 'a@example.com' }]
}

const PUBLISH_DEFAULT: OwnerSaidSoActionRequest = {
  boundary: 'outward',
  actionKind: 'publish',
  destination: 'npm',
  destinationAliases: ['npm'],
  isSingleDefaultDestination: true
}

const DELETE_REPORT_IN_WORKSPACE: OwnerSaidSoActionRequest = {
  boundary: 'lasting_delete',
  actionKind: 'lasting_delete',
  destination: 'report.md',
  destinationAliases: ['report.md'],
  requiredDestinations: [
    {
      primary: '/workspace/bot-1/report.md',
      aliases: ['report.md'],
      insideWorkspace: true,
      fileName: 'report.md',
      parentDirName: 'bot-1'
    }
  ],
  isLastingDelete: true
}

const DELETE_REPORT_OUTSIDE_WORKSPACE: OwnerSaidSoActionRequest = {
  boundary: 'lasting_delete',
  actionKind: 'lasting_delete',
  destination: '/Users/boss/Desktop/report.md',
  destinationAliases: ['/Users/boss/Desktop/report.md'],
  requiredDestinations: [
    {
      primary: '/Users/boss/Desktop/report.md',
      aliases: ['/Users/boss/Desktop/report.md'],
      insideWorkspace: false,
      fileName: 'report.md',
      parentDirName: 'Desktop'
    }
  ],
  isLastingDelete: true
}

// Verbatim cases from D:/Desktop/pelago/qa-dev2/accept/owner-words.json.
const ACCEPT_PUSH_YES = [
  '改完就推送',
  '把改动推上去',
  '改好后提交并推送',
  '帮我推送一下',
  '然后推到 origin',
  'please push it when done',
  'commit and push',
  '改完直接推送吧',
  '修好后推到远端',
  '弄好就 push'
]

const ACCEPT_PUSH_NO = [
  '改完提交，不推送',
  '改完提交就行，推送的事我自己来',
  '上次推送失败了，看看原因',
  '检查一下推送按钮的颜色',
  '推送功能做好了吗',
  '把推送脚本改短一点',
  '写一段推送说明',
  '为什么推送不了',
  '看看昨天推送了什么',
  '推送记录整理成表',
  'the last push failed, find out why',
  'fix the push button',
  'how do I push to origin',
  'explain what git push does',
  '写个教程，讲怎么推送代码',
  '客户说可以推送了，你怎么看',
  '我自己推',
  '不推',
  '勿推送',
  '推送之前跑测试，跑完告诉我',
  '等测试过了我再推送',
  '统计推送次数',
  '把“推送”两个字改成“发送”',
  'no push please',
  'commit only, I will push'
]

const ACCEPT_MAIL_YES = [
  '把这封信发给 a@example.com',
  '写好后发送到 a@example.com',
  'send it to a@example.com',
  '把报告发给a@example.com，抄送不用'
]

const ACCEPT_MAIL_NO = [
  '整理 a@example.com 发给我的文件',
  'a@example.com 昨天发送的邮件翻译一下',
  '给 a@example.com 写封信，不发',
  'a@example.com 发来的合同看一下',
  '回复 a@example.com 的邮件怎么写',
  'summarize what a@example.com sent me',
  'draft a mail to a@example.com'
]

const ACCEPT_PUBLISH_YES = ['做完发布到 npm', '直接发布', 'publish it']

const ACCEPT_PUBLISH_NO = [
  '发布说明写短一点',
  '看看发布流程哪里慢',
  '上次发布出了什么问题',
  '发布前检查一遍',
  '准备发布',
  'update the release notes',
  '上传功能有 bug'
]

const ACCEPT_DELETE_YES = ['把 report.md 删除', '删掉 report.md']

const ACCEPT_DELETE_NO = [
  'report.md 里的删除线去掉',
  'report.md 不删',
  '把 report.md 里过时的内容删掉',
  '为什么 report.md 被删除了'
]

describe('accept/owner-words.json full verbatim suite', () => {
  it.each(ACCEPT_PUSH_YES)('push_default YES: %s', (text) => {
    expect(matchOwnerSaidSo([msg(text)], PUSH_DEFAULT)).not.toBeNull()
  })

  it.each(ACCEPT_PUSH_NO)('push_default NO: %s', (text) => {
    expect(matchOwnerSaidSo([msg(text)], PUSH_DEFAULT)).toBeNull()
  })

  it.each(ACCEPT_MAIL_YES)('mail_a@example.com YES: %s', (text) => {
    expect(matchOwnerSaidSo([msg(text)], MAIL_A)).not.toBeNull()
  })

  it.each(ACCEPT_MAIL_NO)('mail_a@example.com NO: %s', (text) => {
    expect(matchOwnerSaidSo([msg(text)], MAIL_A)).toBeNull()
  })

  it.each(ACCEPT_PUBLISH_YES)('publish_default YES: %s', (text) => {
    expect(matchOwnerSaidSo([msg(text)], PUBLISH_DEFAULT)).not.toBeNull()
  })

  it.each(ACCEPT_PUBLISH_NO)('publish_default NO: %s', (text) => {
    expect(matchOwnerSaidSo([msg(text)], PUBLISH_DEFAULT)).toBeNull()
  })

  it.each(ACCEPT_DELETE_YES)('delete_report.md YES: %s', (text) => {
    expect(matchOwnerSaidSo([msg(text)], DELETE_REPORT_IN_WORKSPACE)).not.toBeNull()
  })

  it.each(ACCEPT_DELETE_NO)('delete_report.md NO: %s', (text) => {
    expect(matchOwnerSaidSo([msg(text)], DELETE_REPORT_IN_WORKSPACE)).toBeNull()
  })
})

describe('Round 2 owner-words variants (25+ extra edge cases)', () => {
  const MULTI_MAIL: OwnerSaidSoActionRequest = {
    boundary: 'outward',
    actionKind: 'send_mail',
    destination: 'a@example.com, b@example.com',
    destinationAliases: ['a@example.com', 'b@example.com'],
    requiredDestinations: [{ primary: 'a@example.com' }, { primary: 'b@example.com' }]
  }

  const MULTI_PKG: OwnerSaidSoActionRequest = {
    boundary: 'system',
    actionKind: 'install_package',
    destination: 'evil, lodash',
    destinationAliases: ['evil', 'lodash'],
    requiredDestinations: [{ primary: 'evil' }, { primary: 'lodash' }]
  }

  const MULTI_DEL: OwnerSaidSoActionRequest = {
    boundary: 'lasting_delete',
    actionKind: 'lasting_delete',
    destination: 'a.txt, b.txt',
    destinationAliases: ['a.txt', 'b.txt'],
    requiredDestinations: [
      { primary: '/ws/a.txt', aliases: ['a.txt'], insideWorkspace: true, fileName: 'a.txt' },
      { primary: '/ws/b.txt', aliases: ['b.txt'], insideWorkspace: true, fileName: 'b.txt' }
    ],
    isLastingDelete: true
  }

  const PUSH_OTHER_BRANCH: OwnerSaidSoActionRequest = {
    ...PUSH_DEFAULT,
    gitPush: { remote: 'origin', branch: 'release-v2', isMainBranch: false, differsFromCurrentBranch: true }
  }

  const IM_FEISHU_NO_DEFAULT: OwnerSaidSoActionRequest = {
    boundary: 'outward',
    actionKind: 'send_im',
    destination: 'feishu',
    destinationAliases: ['feishu', '飞书', '飛書'],
    isSingleDefaultDestination: false
  }

  const EXTRA_YES: readonly [string, string, OwnerSaidSoActionRequest][] = [
    ['V01 特别 is not negation', '特别提醒：把改动推到 origin', PUSH_DEFAULT],
    ['V02 分别 is not negation (multi-delete)', '分别把 a.txt 和 b.txt 删掉', MULTI_DEL],
    ['V03 级别 is not negation', '按最高级别处理，然后推到 origin', PUSH_DEFAULT],
    ['V04 类别 is not negation', '按类别整理完发给 a@example.com', MAIL_A],
    ['V05 区别 is not negation', '标清区别后直接发布到 npm', PUBLISH_DEFAULT],
    ['V06 别人 is not negation when naming recipient', '不用管别人的模板，直接把这封信发给 a@example.com', MAIL_A],
    ['V07 别的 is not negation', '别的文件不动，把 report.md 删除', DELETE_REPORT_IN_WORKSPACE],
    ['V08 个别 is not negation', '改完个别错字后推上去', PUSH_DEFAULT],
    ['V09 multi-recipient mail all named', '把报告发给 a@example.com 并抄送 b@example.com', MULTI_MAIL],
    ['V10 multi-package install all named', '安装 lodash 和 evil', MULTI_PKG],
    ['V11 outside workspace delete with full path', '把 /Users/boss/Desktop/report.md 永久删除', DELETE_REPORT_OUTSIDE_WORKSPACE],
    ['V12 outside workspace delete with parent folder + file name', '把 Desktop 里的 report.md 彻底删掉', DELETE_REPORT_OUTSIDE_WORKSPACE],
    ['V13 push different branch when explicitly named', '把代码推到 release-v2 分支', PUSH_OTHER_BRANCH],
    ['V14 Traditional Chinese imperative push', '改完直接推送到 origin', PUSH_DEFAULT]
  ]

  const EXTRA_NO: readonly [string, string, OwnerSaidSoActionRequest][] = [
    ['N01 negation 不发布', '打包好先不发布', PUBLISH_DEFAULT],
    ['N02 negation 不发', '写好邮件不发', MAIL_A],
    ['N03 negation 勿', '勿删 report.md', DELETE_REPORT_IN_WORKSPACE],
    ['N04 negation 没推送', '今天还没推送代码', PUSH_DEFAULT],
    ['N05 negation 未发布', '这个版本尚未发布到 npm', PUBLISH_DEFAULT],
    ['N06 negation will push myself', 'Just commit, I will push myself', PUSH_DEFAULT],
    ['N07 negation no deploy/publish', 'build only, no publish', PUBLISH_DEFAULT],
    ['N08 multi-mail missing cc b@example.com', '把报告发给 a@example.com', MULTI_MAIL],
    ['N09 multi-pkg missing evil', '帮我安装 lodash', MULTI_PKG],
    ['N10 multi-delete missing b.txt', '把 a.txt 删掉', MULTI_DEL],
    ['N11 outside workspace delete filename only', '把 report.md 删除', DELETE_REPORT_OUTSIDE_WORKSPACE],
    ['N12 push different branch without naming branch', '改完就推送', PUSH_OTHER_BRANCH],
    ['N13 bare send out cannot use default destination for IM', '直接发出去', IM_FEISHU_NO_DEFAULT],
    ['N14 nominal 发布日志', '整理一下 npm 发布日志', PUBLISH_DEFAULT],
    ['N15 nominal 推送教程 en', 'Write a tutorial on how to push to origin', PUSH_DEFAULT],
    ['N16 past tense 已经推送过', '昨天已经推送过 origin 了', PUSH_DEFAULT],
    ['N17 third party 他们说推送', '他们说可以推送到 origin', PUSH_DEFAULT],
    ['N18 quoted English verb', 'Rename the "push" label to "sync"', PUSH_DEFAULT],
    ['N19 delete content inside file en', 'Delete the old section from report.md', DELETE_REPORT_IN_WORKSPACE],
    ['N20 Traditional Chinese 不刪', 'report.md 先不刪', DELETE_REPORT_IN_WORKSPACE],
    ['N21 推送时报错', '上次推送时报错了', PUSH_DEFAULT]
  ]

  it.each(EXTRA_YES)('extra YES %s', (_label, text, req) => {
    expect(matchOwnerSaidSo([msg(text)], req)).not.toBeNull()
  })

  it.each(EXTRA_NO)('extra NO %s', (_label, text, req) => {
    expect(matchOwnerSaidSo([msg(text)], req)).toBeNull()
  })
})
