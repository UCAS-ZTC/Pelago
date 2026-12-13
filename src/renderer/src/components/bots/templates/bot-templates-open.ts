import { useAppStore } from '@/store'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'

export type OpenBotTemplatesOptions = {
  departmentId?: string
  departmentName?: string
  hostId?: ExecutionHostId | string
}

/** Opens Bot templates over the app, optionally targeting a specific department for the created bot. */
export function openBotTemplates(templateId?: string, options?: OpenBotTemplatesOptions): void {
  const modalData: Record<string, unknown> = {}
  if (templateId) {
    modalData.templateId = templateId
  }
  if (options?.departmentId && options?.departmentName) {
    modalData.departmentId = options.departmentId
    modalData.departmentName = options.departmentName
    if (options.hostId) {
      modalData.targetHostId = options.hostId
    }
  }
  useAppStore.getState().openModal('bot-templates', modalData)
}
