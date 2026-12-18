// Default factories and localized badge labels for SOP Pipeline output sinks.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoPipelineStepSink } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export type PelagoCreatableSinkKind = 'upsert_card' | 'append_memory' | 'notify_im' | 'write_file'

export function createDefaultPipelineSink(kind: PelagoCreatableSinkKind): PelagoPipelineStepSink {
  if (kind === 'upsert_card') {
    return {
      kind: 'upsert_card',
      cardId: 'sop-card',
      shared: true,
      titleTemplate: 'SOP Output · {{input.topic}}',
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
      pathTemplate: 'reports/sop-output.md',
      contentTemplate: '{{prev.summary}}',
      mode: 'overwrite'
    }
  }
  return {
    kind: 'notify_im',
    titleTemplate: 'SOP Update',
    messageTemplate: '{{prev.summary}}',
    severity: 'info'
  }
}

export function pelagoSinkKindLabel(kind: PelagoPipelineStepSink['kind'], t: Translate): string {
  switch (kind) {
    case 'upsert_card':
      return t('pelago.pipelines.sinkKindCard', 'Briefing Card')
    case 'append_memory':
      return t('pelago.pipelines.sinkKindMemory', 'Append Memory')
    case 'notify_im':
      return t('pelago.pipelines.sinkKindIm', 'IM Notification')
    case 'write_file':
      return t('pelago.pipelines.sinkKindFile', 'Write File')
    case 'patch_card':
      return t('pelago.pipelines.sinkKindPatchCard', 'Patch Chart')
  }
}
