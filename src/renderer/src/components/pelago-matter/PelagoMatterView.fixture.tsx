// Pictures of a matter's page: one that needs the owner, a single task, an order of a schedule, a crowded one, narrow.
import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { defineFixture } from '@/component-fixtures/component-fixture'
import type { PelagoMatterDetails } from '../../../../shared/ztc-bots/pelago-matter-contract'
import { buildPelagoNeedsYouItems } from '../ztc-dashboard/pelago-needs-you-inbox-items'
import {
  crowdedMatter,
  FIXTURE_NOW,
  fixtureQuestion,
  fixtureTask,
  handedOnAgainMatter,
  saleMatter,
  scheduleMatter,
  singleMatter,
  workflowMatter
} from './pelago-matter-fixture-data'
import { PelagoMatterInstructions } from './PelagoMatterInstructions'
import { PelagoMatterHead, PelagoMatterView, type PelagoMatterViewActions } from './PelagoMatterView'

const NO_ACTIONS: PelagoMatterViewActions = {
  onOpenItem: () => {},
  onTaskAction: async () => false,
  onOpenPart: () => {},
  onOpenResult: () => {},
  onOpenWorkflow: () => {},
  onOpenRun: () => {},
  onOpenChat: () => {},
  onInspect: () => {},
  onInstruct: async () => ({ outcome: 'now', name: '林知夏' }),
  onAnswer: async () => true,
  onResume: () => {},
  onStop: () => {},
  onRetry: () => {}
}
const NAMES = new Map([
  ['lin', '林知夏'],
  ['ye', '叶青']
])
const NOBODY: ReadonlySet<string> = new Set()

function Stage({ matter }: { matter: PelagoMatterDetails }): React.JSX.Element {
  const t = useTranslate()
  const { ownerWaits } = matter
  const items = buildPelagoNeedsYouItems({
    hostId: 'local',
    orgState: { pendingProposals: ownerWaits.sheets, pendingDelegationQuestions: ownerWaits.questions },
    accessRequests: [],
    botNeedsYou: [],
    dashboardCards: [],
    waitingDelegations: ownerWaits.tasks,
    liveBotById: new Map(),
    botNameById: NAMES,
    t,
    now: FIXTURE_NOW
  })
  return (
    <div className="flex max-h-[980px] flex-col gap-4 overflow-hidden rounded-[10px] border border-floating-border bg-dialog-surface p-5 text-foreground">
      <PelagoMatterHead matter={matter} now={FIXTURE_NOW} Title="h2" />
      <PelagoMatterView
        matter={matter}
        items={items}
        now={FIXTURE_NOW}
        error={null}
        busyIds={NOBODY}
        isStopping={false}
        canOpenLocalFile
        actions={NO_ACTIONS}
      />
    </div>
  )
}

const handedIn = fixtureTask({
  title: '核对 12 月门店账目', body: '核对 12 月门店账目', status: 'submitted', settledAt: FIXTURE_NOW - 600_000,
  updatedAt: FIXTURE_NOW - 600_000, summary: '账目已核对，差额 36 元，出自 12 月 18 日一笔重复入账。'
})

/** The page in one of the three languages its words are kept in. */
const picture = (matter: PelagoMatterDetails, width = 640, language: 'zh' | 'zh-Hant' | 'en' = 'zh') =>
  defineFixture({
    width,
    render: () => <Stage matter={matter} />,
    interact: async () => {
      await i18n.changeLanguage(await loadRendererUiLanguage(language))
    }
  })

export const needsOwner = picture(saleMatter())
export const needsOwnerEnglish = picture(saleMatter(), 640, 'en')
export const needsOwnerTraditional = picture(saleMatter(), 640, 'zh-Hant')
export const single = picture(singleMatter())
export const toAccept = picture(
  singleMatter({
    title: handedIn.title, asked: handedIn.body, task: handedIn, state: 'needs_owner', endedAt: null, files: [], events: [],
    ownerWaits: { tasks: [handedIn], sheets: [], questions: [], schedules: [], workflows: [] },
    result: { summary: handedIn.summary!, isCorrected: false }
  })
)
export const schedule = picture(scheduleMatter())
export const crowded = picture(crowdedMatter())
export const crowdedNarrow = picture(crowdedMatter(), 360)
export const narrow = picture(saleMatter(), 360)
export const workflow = picture(workflowMatter())
export const handedOnAgain = picture(handedOnAgainMatter())

/** More instructions while one question waits: the owner says which of the two the words are. */
export const openQuestion = defineFixture({
  width: 640,
  render: () => (
    <div className="rounded-[10px] border border-floating-border bg-dialog-surface p-5 text-foreground">
      <PelagoMatterInstructions
        matterKey="D-root"
        name="林知夏"
        isLocal={false}
        question={fixtureQuestion()}
        onSend={async () => ({ outcome: 'now', name: '林知夏' })}
        onAnswer={async () => true}
        onClose={() => {}}
      />
    </div>
  ),
  interact: async () => {
    await i18n.changeLanguage(await loadRendererUiLanguage('zh'))
  }
})
