// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineRunInputDialog } from './PelagoPipelineRunInputDialog'

afterEach(() => {
  cleanup()
  delete (window as { api?: unknown }).api
})

function clickBeside(): void {
  fireEvent.pointerDown(document.body, { button: 0, pointerType: 'mouse' })
  fireEvent.pointerUp(document.body, { button: 0, pointerType: 'mouse' })
  fireEvent.click(document.body)
}

function makePipeline(): PelagoPipelineDefinition {
  return {
    pipelineId: 'pipe_pdf_audit',
    name: 'PDF Grounded Audit',
    description: 'Audits local PDF',
    version: 1,
    enabled: true,
    rootNode: {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 's1',
          kind: 'agent_step',
          title: 'Extract',
          botTarget: '$chief',
          outputMode: 'verified_artifact',
          promptTemplate: 'Review {{input.topic}}',
          extractConfig: {
            filePathTemplate: '{{input.filePath}}'
          }
        }
      ]
    },
    defaultState: { topic: 'Q4 Report' },
    schedule: null,
    maxTotalCostUsd: 2,
    maxDurationMs: 300_000,
    maxConcurrentRuns: 2,
    cooldownMs: 0,
    ownerBotId: null,
    createdAt: 1,
    updatedAt: 1
  }
}

describe('PelagoPipelineRunInputDialog', () => {
  it('keeps typed text when the reader clicks beside the dialog', async () => {
    const onClose = vi.fn()
    render(
      <PelagoPipelineRunInputDialog
        pipeline={makePipeline()}
        hostId="local"
        offline={false}
        busy={false}
        onRun={vi.fn()}
        onClose={onClose}
      />
    )
    // Radix starts listening for outside clicks one tick after opening.
    await new Promise((resolve) => setTimeout(resolve, 0))
    fireEvent.change(screen.getByDisplayValue('Q4 Report'), { target: { value: 'My topic' } })
    clickBeside()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.change(screen.getByDisplayValue('My topic'), { target: { value: 'Q4 Report' } })
    clickBeside()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('prefills defaultState, shows local Browse button when desktop bridge is present, and submits entered inputs', async () => {
    ;(window as { api?: unknown }).api = {
      fs: { getPathForFile: (file: File) => `C:\\picked\\${file.name}` }
    }
    const onRun = vi.fn().mockResolvedValue(true)
    const onClose = vi.fn()
    render(
      <PelagoPipelineRunInputDialog
        pipeline={makePipeline()}
        hostId="local"
        offline={false}
        busy={false}
        onClose={onClose}
        onRun={onRun}
      />
    )

    const topicInput = screen.getByDisplayValue('Q4 Report') as HTMLInputElement
    expect(topicInput).toBeTruthy()
    expect(screen.getByRole('button', { name: /browse/i })).toBeTruthy()

    const fileInput = screen.getByPlaceholderText(/choose a file/i)
    fireEvent.change(fileInput, { target: { value: 'C:\\reports\\q4.pdf' } })
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }))

    await waitFor(() => expect(onRun).toHaveBeenCalledTimes(1))
    expect(onRun).toHaveBeenCalledWith(
      expect.objectContaining({ pipelineId: 'pipe_pdf_audit' }),
      {
        topic: 'Q4 Report',
        filePath: 'C:\\reports\\q4.pdf'
      },
      null
    )
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps dialog open when onRun returns false and hides Browse without desktop bridge or on remote host', async () => {
    const onRun = vi.fn().mockResolvedValue(false)
    const onClose = vi.fn()
    const { rerender } = render(
      <PelagoPipelineRunInputDialog
        pipeline={makePipeline()}
        hostId="local"
        offline={false}
        busy={false}
        onClose={onClose}
        onRun={onRun}
      />
    )
    expect(screen.queryByRole('button', { name: /browse/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }))
    await waitFor(() => expect(onRun).toHaveBeenCalledTimes(1))
    expect(onClose).not.toHaveBeenCalled()

    ;(window as { api?: unknown }).api = {
      fs: { getPathForFile: (file: File) => `C:\\picked\\${file.name}` }
    }
    rerender(
      <PelagoPipelineRunInputDialog
        pipeline={makePipeline()}
        hostId="runtime:env_1"
        offline={false}
        busy={false}
        onClose={onClose}
        onRun={onRun}
      />
    )
    expect(screen.queryByRole('button', { name: /browse/i })).toBeNull()
  })

  it('shows a Source Input Mode radio toggle for dual filePath/sourceText pipelines and clears the inactive field on submit', async () => {
    const dualPipeline: PelagoPipelineDefinition = {
      ...makePipeline(),
      pipelineId: 'pipe_dual_source',
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 's1',
            kind: 'agent_step',
            title: 'Extract',
            botTarget: '$chief',
            outputMode: 'verified_artifact',
            promptTemplate: 'Review {{input.topic}}',
            extractConfig: {
              filePathTemplate: '{{input.filePath}}',
              textTemplate: '{{input.sourceText}}'
            }
          }
        ]
      }
    }
    const onRun = vi.fn().mockResolvedValue(true)
    render(
      <PelagoPipelineRunInputDialog
        pipeline={dualPipeline}
        hostId="local"
        offline={false}
        busy={false}
        onClose={() => {}}
        onRun={onRun}
      />
    )

    expect(screen.getByRole('radiogroup', { name: /where the material comes from/i })).toBeTruthy()
    const fileInput = screen.getByPlaceholderText(/choose a file/i)
    fireEvent.change(fileInput, { target: { value: 'C:\\docs\\ignored.pdf' } })

    // Switch to Paste Text mode and fill sourceText — filePath must NOT leak into submitted payload!
    fireEvent.click(screen.getByRole('radio', { name: /paste text/i }))
    const textInput = screen.getByPlaceholderText(/enter source text/i)
    fireEvent.change(textInput, { target: { value: 'Revenue grew 18.5%' } })
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }))

    await waitFor(() => expect(onRun).toHaveBeenCalledTimes(1))
    expect(onRun).toHaveBeenCalledWith(
      expect.objectContaining({ pipelineId: 'pipe_dual_source' }),
      { topic: 'Q4 Report', sourceText: 'Revenue grew 18.5%', filePath: '' },
      null
    )
  })

  it('[P1-29] explicitly clears defaultState.filePath when switching to Paste Text and clears defaultState.sourceText when switching to Local File', async () => {
    const dualWithDefaults: PelagoPipelineDefinition = {
      ...makePipeline(),
      pipelineId: 'pipe_dual_defaults',
      defaultState: {
        topic: 'Board Deck',
        filePath: 'C:\\defaults\\board.pdf',
        sourceText: 'Default pasted text'
      },
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 's1',
            kind: 'agent_step',
            title: 'Extract',
            botTarget: '$chief',
            outputMode: 'verified_artifact',
            promptTemplate: 'Review {{input.topic}}',
            extractConfig: {
              filePathTemplate: '{{input.filePath}}',
              textTemplate: '{{input.sourceText}}'
            }
          }
        ]
      }
    }
    const onRun = vi.fn().mockResolvedValue(true)
    const { rerender } = render(
      <PelagoPipelineRunInputDialog
        pipeline={dualWithDefaults}
        hostId="local"
        offline={false}
        busy={false}
        onClose={() => {}}
        onRun={onRun}
      />
    )

    // Switch to Paste Text mode -> must emit filePath: '' so backend defaultState.filePath is NOT resurrected!
    fireEvent.click(screen.getByRole('radio', { name: /paste text/i }))
    fireEvent.change(screen.getByPlaceholderText(/enter source text/i), {
      target: { value: 'Fresh pasted excerpt' }
    })
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }))
    await waitFor(() => expect(onRun).toHaveBeenCalledTimes(1))
    expect(onRun.mock.calls[0]?.[1]).toEqual({
      topic: 'Board Deck',
      sourceText: 'Fresh pasted excerpt',
      filePath: ''
    })

    // Switch back to Local File mode -> must emit sourceText: '' so backend defaultState.sourceText is cleared!
    rerender(
      <PelagoPipelineRunInputDialog
        pipeline={dualWithDefaults}
        hostId="local"
        offline={false}
        busy={false}
        onClose={() => {}}
        onRun={onRun}
      />
    )
    fireEvent.click(screen.getByRole('radio', { name: /local file/i }))
    fireEvent.click(screen.getByRole('button', { name: /^run$/i }))
    await waitFor(() => expect(onRun).toHaveBeenCalledTimes(2))
    expect(onRun.mock.calls[1]?.[1]).toEqual({
      topic: 'Board Deck',
      filePath: 'C:\\defaults\\board.pdf',
      sourceText: ''
    })
  })
})
