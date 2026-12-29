// The examples the commands print. Tests send each one through the real checks, so what is printed works.

/** `pelago bot pipeline create --example`: a small whole plan. `employee` is a colleague's name. */
export const WORKFLOW_PLAN_EXAMPLE = {
  name: 'Morning news brief',
  goal: 'The owner reads the three most important industry news of the day in two minutes.',
  steps: [
    {
      employee: 'Alice',
      title: 'Collect and write',
      task: 'Find the news from yesterday to today, pick the 3 most important and write a report of at most 300 characters as a Word file.',
      how: 'One sentence and one link for each, in a light tone.',
      tools: ['web', 'documents'],
      cautions: ['Use only what a page really says; invent nothing.'],
      review: {
        employee: 'Bob',
        criteria: 'Every link opens, there are 3 news, at most 300 characters.',
        max_rounds: 3,
        if_still_failing: 'ask_owner'
      }
    }
  ],
  cautions: ['No social media as a source.'],
  assumptions: ['The file goes into the shared deliverables folder.'],
  schedule: '0 9 * * 1-5',
  show_on_home: true
}

/** The smallest full definition `pelago bot pipeline upsert` takes and runs. `botTarget` is an employee's id. */
export function smallestPipelineDefinition(botTarget = '<employee-id>') {
  return {
    name: 'Short note',
    rootNode: {
      id: 'root',
      kind: 'sequence' as const,
      steps: [
        {
          id: 'write',
          kind: 'agent_step' as const,
          title: 'Write the note',
          botTarget,
          promptTemplate: 'Write one friendly sentence about today.'
        }
      ]
    }
  }
}
