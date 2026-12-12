// Unit tests for SOP Pipeline `{{input.*}}` variable extraction & prototype-safe runtime input record builder.
import { describe, expect, it } from 'vitest'
import type { PelagoPipelineSequenceNode } from './pelago-pipeline-contract'
import {
  buildPipelineRunInputRecord,
  extractPipelineInputVariables
} from './pelago-pipeline-input-vars'

describe('pelago-pipeline-input-vars', () => {
  it('discovers nested {{input.*}} variables, classifies filePath/multiline/text, and merges defaultState', () => {
    const root: PelagoPipelineSequenceNode = {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 's1',
          kind: 'agent_step',
          title: 'Extract',
          botTarget: '$chief',
          outputMode: 'verified_artifact',
          promptTemplate: 'Analyze {{input.topic}} for {{input.quarter}}',
          extractConfig: {
            filePathTemplate: '{{input.filePath}}',
            textTemplate: '{{input.sourceText}}'
          }
        },
        {
          id: 'b1',
          kind: 'branch',
          title: 'Check priority',
          when: { path: 'input.priority', op: '=', value: 'high' },
          thenSteps: [
            {
              id: 'r1',
              kind: 'remote_agent_step',
              title: 'Partner',
              peerId: 'a2apeer_legal',
              promptTemplate: 'Verify {{input.topic}}',
              verifyAgainstSourcePathTemplate: '{{input.sourceFile}}'
            }
          ]
        }
      ]
    }
    const vars = extractPipelineInputVariables(root, {
      topic: 'Q4 Earnings',
      maxItems: 5,
      __proto__: 'ignored'
    })
    expect(vars.map((v) => [v.key, v.kind, v.defaultValue, v.fromTemplate])).toEqual([
      ['topic', 'text', 'Q4 Earnings', true],
      ['quarter', 'text', '', true],
      ['filePath', 'filePath', '', true],
      ['sourceText', 'multiline', '', true],
      ['priority', 'text', '', true],
      ['sourceFile', 'filePath', '', true],
      ['maxItems', 'text', '5', false]
    ])

    const payload = buildPipelineRunInputRecord(
      vars,
      { topic: 'Q4 Earnings', quarter: '2026-Q4', filePath: ' C:\\docs\\q4.pdf ', maxItems: '5' },
      { topic: 'Q4 Earnings', maxItems: 5 }
    )
    expect(payload).toEqual({
      topic: 'Q4 Earnings',
      quarter: '2026-Q4',
      filePath: 'C:\\docs\\q4.pdf',
      maxItems: 5
    })
  })

  it('ignores forbidden prototype keys inside templates, supports hyphenated keys, and emits explicit clears', () => {
    const root: PelagoPipelineSequenceNode = {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 's1',
          kind: 'agent_step',
          title: 'Bad',
          botTarget: '$chief',
          promptTemplate: '{{input.__proto__}} {{input.constructor}} {{input.safe-key}}'
        }
      ]
    }
    const vars = extractPipelineInputVariables(root, { 'safe-key': 'default-val' })
    expect(vars.map((v) => v.key)).toEqual(['safe-key'])
    // Clearing a field that had a non-empty defaultState must explicitly pass '' so runtime fallback does not resurrect it.
    expect(
      buildPipelineRunInputRecord(vars, { 'safe-key': '   ' }, { 'safe-key': 'default-val' })
    ).toEqual({
      'safe-key': ''
    })
  })
})
