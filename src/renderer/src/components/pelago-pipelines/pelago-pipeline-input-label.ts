// Everyday names for the inputs of the ready-made workflows; any other input keeps its own name.
import type { Translate } from '@/i18n/use-translate'

export function pipelineInputLabel(t: Translate, key: string): string {
  switch (key) {
    case 'topic':
      return t('pelago.pipelines.inputLabels.topic', 'Topic')
    case 'sourceText':
      return t('pelago.pipelines.inputLabels.sourceText', 'Source text')
    case 'filePath':
      return t('pelago.pipelines.inputLabels.filePath', 'File')
    case 'sourceFile':
      return t('pelago.pipelines.inputLabels.sourceFile', 'File')
    case 'task':
      return t('pelago.pipelines.inputLabels.task', 'Task')
    case 'testCommand':
      return t('pelago.pipelines.inputLabels.testCommand', 'Test command')
    case 'channelA':
      return t('pelago.pipelines.inputLabels.channelA', 'What the first employee looks up')
    case 'channelB':
      return t('pelago.pipelines.inputLabels.channelB', 'What the second employee looks up')
    case 'context':
      return t('pelago.pipelines.inputLabels.context', 'Extra notes')
    default:
      return key
  }
}
