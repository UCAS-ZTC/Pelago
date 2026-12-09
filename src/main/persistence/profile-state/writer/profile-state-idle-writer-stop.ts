import type { ProfileStateWriteWorkerClient } from './profile-state-writer-worker-client'

export class ProfileStateIdleWriterStop {
  private timer: ReturnType<typeof setTimeout> | undefined
  private stoppingWriter: ProfileStateWriteWorkerClient | null = null

  constructor(
    private readonly options: {
      delay: () => number | undefined
      getWriter: () => ProfileStateWriteWorkerClient | null
      shouldSchedule: () => boolean
      stop: (writer: ProfileStateWriteWorkerClient) => void
    }
  ) {}

  get pending(): boolean {
    return this.timer !== undefined
  }

  isStoppingWriter(writer: ProfileStateWriteWorkerClient): boolean {
    return this.stoppingWriter === writer
  }

  beginStop(
    writer: ProfileStateWriteWorkerClient,
    canStop: () => boolean,
    onClosed: (revision: number) => void
  ): Promise<void> | undefined {
    const stopping = closeIdleProfileStateWriter(writer, canStop, onClosed, () => {
      this.stoppingWriter = writer
    })
    return stopping?.finally(() => {
      if (this.stoppingWriter === writer) {
        this.stoppingWriter = null
      }
    })
  }

  scheduleAfterReady(): void {
    void this.options.getWriter()?.ready.then(
      () => this.schedule(),
      () => {}
    )
  }

  schedule(): void {
    const delay = this.options.delay()
    if (
      delay === undefined ||
      this.timer ||
      this.options.shouldSchedule() ||
      !this.options.getWriter()
    ) {
      return
    }
    this.timer = setTimeout(() => {
      this.timer = undefined
      const writer = this.options.getWriter()
      if (writer) {
        this.options.stop(writer)
      }
    }, delay)
    this.timer.unref?.()
  }

  cancel(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }
}

export function closeIdleProfileStateWriter(
  writer: ProfileStateWriteWorkerClient,
  canStop: () => boolean,
  onClosed: (revision: number) => void,
  onBegin?: () => void
): Promise<void> | undefined {
  if (!canStop()) {
    return undefined
  }
  let revision: number
  try {
    writer.assertWritable()
    revision = writer.acknowledgedRevision
  } catch {
    return undefined
  }
  onBegin?.()
  return writer
    .close({ refreshLegacyDocuments: true })
    .catch(() => {
      // Idle close failed after `revision` was already committed; abort and retire so the next write reopens cleanly.
      return writer.abort().catch(() => {})
    })
    .then(() => onClosed(revision))
}
