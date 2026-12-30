// Flat 4-dialect-safe JSON Schema for `dashboard_card_upsert` native Pelago Direct collab tool.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const PELAGO_DIRECT_DASHBOARD_CARD_TOOL: ModelFabricIrTool = {
  name: 'dashboard_card_upsert',
  description:
    'Create or update a live executive Briefing Dashboard card visible to the owner on the Company Mode Home page. It writes text and metrics; for a chart, add points to the saved card with the shell command `pelago bot card patch <card-id> --series <id> --x <label> --y <num> --create-chart`. Saving a card again replaces all of it, its charts too.',
  inputSchema: {
    type: 'object',
    properties: {
      card_id: {
        type: 'string',
        description: 'Stable slug ID matching `[a-z0-9][a-z0-9_-]{0,63}` (e.g. `q4-executive-brief`).'
      },
      title: { type: 'string', description: 'Clear card title.' },
      subtitle: { type: 'string', description: 'Optional short subtitle or timestamp context.' },
      status: {
        type: 'string',
        enum: ['ok', 'warn', 'error', 'info', 'neutral'],
        description: 'Visual status tone (default `info`).'
      },
      markdown: {
        type: 'string',
        description: 'Structured Markdown summary body rendered inside the card.'
      },
      metrics: {
        type: 'array',
        description: 'Optional KPI metrics displayed as compact tiles.',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string', description: 'Metric label.' },
            value: { type: 'string', description: 'Formatted metric value.' },
            delta: { type: 'string', description: 'Optional delta string (e.g. `+12%`).' },
            trend: { type: 'string', enum: ['up', 'down', 'flat'] }
          },
          required: ['label', 'value']
        }
      },
      tags: {
        type: 'array',
        description: 'Optional short topic tags (up to 6).',
        items: { type: 'string' }
      },
      shared: {
        type: 'boolean',
        description: 'Publish into shared company briefing feed instead of only your employee scope.'
      },
      span: {
        type: 'integer',
        enum: [1, 2],
        description: 'Card column width: `1` (normal) or `2` (wide).'
      }
    },
    required: ['card_id', 'title']
  }
}
