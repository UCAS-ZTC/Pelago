// Default factories and localized badge labels for what a workflow step does with its result.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelineStepSink } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { nextPelagoNodeId } from './pelago-pipeline-step-helpers'

export type PelagoCreatableSinkKind = 'upsert_card' | 'append_memory' | 'notify_im' | 'write_file'

export function createDefaultPipelineSink(kind: PelagoCreatableSinkKind): PelagoPipelineStepSink {
  if (kind === 'upsert_card') {
    return {
      kind: 'upsert_card',
      // Its own card: with one shared number, two workflows would overwrite each other's results.
      cardId: nextPelagoNodeId('card'),
      shared: true,
      titleTemplate: '{{pipeline.name}}',
      statusTemplate: 'ok',
      markdownTemplate: '{{prev.summary}}',
      attachEvidence: true
    }
  }
  if (kind === 'append_memory') {
    return {
      kind: 'append_memory',
      scope: 'shared',
      factTemplate: '{{prev.summary}}',
      linkArtifact: true
    }
  }
  if (kind === 'write_file') {
    return {
      kind: 'write_file',
      pathTemplate: 'reports/{{pipeline.name}}/{{step.title}}.md',
      contentTemplate: '{{prev.summary}}',
      mode: 'overwrite'
    }
  }
  return {
    kind: 'notify_im',
    titleTemplate: '{{pipeline.name}}',
    messageTemplate: '{{prev.summary}}',
    severity: 'info'
  }
}

export function pelagoSinkKindLabel(kind: PelagoPipelineStepSink['kind'], t: Translate): string {
  switch (kind) {
    case 'upsert_card':
      return t('pelago.pipelines.sinkKindCard', 'Card on Home')
    case 'append_memory':
      return t('pelago.pipelines.sinkKindMemory', 'Remember it')
    case 'notify_im':
      return t('pelago.pipelines.sinkKindIm', 'Message me')
    case 'write_file':
      return t('pelago.pipelines.sinkKindFile', 'Save as a file')
    case 'patch_card':
      return t('pelago.pipelines.sinkKindPatchCard', 'Point in a chart')
  }
}
