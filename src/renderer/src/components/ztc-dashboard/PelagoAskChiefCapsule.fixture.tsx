import { useRef, useState } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { PelagoAskChiefCapsule } from './PelagoAskChiefCapsule'
import {
  DEFAULT_ASK_CHIEF_CAPSULE_POSITION,
  setAskChiefCapsulePosition
} from './pelago-ask-chief-capsule-position'
import { writeAskChiefDraft } from './pelago-dashboard-session-storage'

const noop = (): void => {}
const noopAsync = async (): Promise<void> => {}

function makeSampleChief(paused = false): Bot {
  return {
    id: 'fixture-chief',
    name: '林知夏',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'fixture-chief',
    folderWorkspaceId: 'fw-fixture-chief',
    agent: 'pelago-direct',
    avatar: 'mascot:A1',
    paused,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: 'sess-fixture-chief',
    createdAt: 1,
    updatedAt: 1
  }
}

function CapsuleStage({
  hostId,
  chiefBot,
  initialDraft = '',
  offline = false,
  themeClass,
  heightClass = 'h-60'
}: {
  hostId: string
  chiefBot: Bot | null
  initialDraft?: string
  offline?: boolean
  themeClass?: 'light' | 'dark'
  heightClass?: string
}): React.JSX.Element {
  const boundsRef = useRef<HTMLDivElement>(null)
  useState(() => {
    setAskChiefCapsulePosition(DEFAULT_ASK_CHIEF_CAPSULE_POSITION)
    writeAskChiefDraft(hostId, initialDraft, 'dispatch')
  })
  return (
    <div
      ref={boundsRef}
      className={cn(
        'relative overflow-hidden rounded-xl border border-border bg-background text-foreground',
        heightClass,
        themeClass
      )}
    >
      <div className="grid grid-cols-2 gap-3 p-4 opacity-85">
        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="text-sm font-semibold text-foreground">Needs your decision</div>
          <div className="mt-2 space-y-2 text-xs text-muted-foreground">
            <div className="rounded-lg border border-border/70 px-3 py-2">
              Approve Q1 campaign pricing sheet
            </div>
            <div className="rounded-lg border border-border/70 px-3 py-2">
              Reply to store restock schedule question
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card p-3.5">
          <div className="text-sm font-semibold text-foreground">Spend & alerts</div>
          <div className="mt-2 text-2xl font-semibold text-foreground tabular-nums">$54.60</div>
          <div className="mt-1 text-xs text-muted-foreground">This week · All systems clear</div>
        </div>
      </div>
      <PelagoAskChiefCapsule
        hostId={hostId}
        chiefBot={chiefBot}
        target={{ kind: 'local' }}
        offline={offline}
        boundsRef={boundsRef}
        inline
        onNavigateSection={noop}
        onDispatched={noopAsync}
      />
    </div>
  )
}

function focusCapsuleInput(frame: HTMLElement): void {
  const textarea = frame.querySelector<HTMLTextAreaElement>('[data-pelago-chief-capsule-input]')
  textarea?.focus()
}

export const idle = defineFixture({
  width: 960,
  render: () => <CapsuleStage hostId="fixture-idle" chiefBot={makeSampleChief(false)} />
})

export const typing = defineFixture({
  width: 960,
  interact: focusCapsuleInput,
  render: () => (
    <CapsuleStage
      hostId="fixture-typing"
      chiefBot={makeSampleChief(false)}
      initialDraft="Summarize last week's store sales into a spreadsheet before 5 PM."
    />
  )
})

export const multiline = defineFixture({
  width: 960,
  interact: focusCapsuleInput,
  render: () => (
    <CapsuleStage
      hostId="fixture-multiline"
      chiefBot={makeSampleChief(false)}
      heightClass="h-72"
      initialDraft={[
        '1. Gather store sales numbers from East, South, and North regions.',
        '2. Flag the five products whose margin dropped most week over week.',
        '3. Check whether any supplier invoices are still awaiting confirmation.',
        '4. Draft a short one-page brief for the Monday morning standup.',
        '5. Attach the raw spreadsheet so finance can verify totals directly.'
      ].join('\n')}
    />
  )
})

export const paused = defineFixture({
  width: 960,
  render: () => <CapsuleStage hostId="fixture-paused" chiefBot={makeSampleChief(true)} />
})

export const noChief = defineFixture({
  width: 960,
  render: () => <CapsuleStage hostId="fixture-no-chief" chiefBot={null} />
})

export const offline = defineFixture({
  width: 960,
  render: () => (
    <CapsuleStage
      hostId="fixture-offline"
      chiefBot={makeSampleChief(false)}
      initialDraft="Check inventory sync status"
      offline
    />
  )
})

export const lightAndDark = defineFixture({
  width: 960,
  render: () => (
    <div className="flex flex-col gap-4">
      <CapsuleStage
        hostId="fixture-light"
        chiefBot={makeSampleChief(false)}
        themeClass="light"
        heightClass="h-52"
      />
      <CapsuleStage
        hostId="fixture-dark"
        chiefBot={makeSampleChief(false)}
        themeClass="dark"
        heightClass="h-52"
      />
    </div>
  )
})
