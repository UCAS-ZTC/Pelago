import { EDIT_PRESENTATION_SHARED_CARD } from '../../../shared/pelago-tools/cards/edit_presentation'
import type { PelagoToolCard } from '../tool-card-types'
import { OFFICE_EDIT_EXISTING_PATH_SUFFIX, PRESENTATION_KEYWORDS } from './shared-snippets'

export const EDIT_PRESENTATION_CARD = {
  ...EDIT_PRESENTATION_SHARED_CARD,
  group: 'presentation' as const,
  model: {
    description:
      'Edit an existing .pptx in place or save a copy via save_as; untouched slides, masters, themes, animations, and media stay byte-identical. All changes are validated before writing once. Ordered changes: 1) {"slide"?:3,"replace":"old","with":"new","all"?:true} (cross-run across boxes, tables, groups, notes); 2) {"add_slide":{"after":5|"end","title":"...","bullets"?:[...],"notes"?:...,"layout"?:...}} (inherits deck layout/style), {"delete_slide":5}, {"move_slide":5,"to":2}, {"duplicate_slide":2}; 3) {"slide":3,"add_picture":"img.jpg","place"?:"right"|"left"|"bottom"|"full"|"center","alt"?:...} (keeps aspect ratio; auto fills empty placeholder/open space/right; shrinks body box without overlap), {"slide":3,"picture":1|"name","replace_with":"img.jpg","fit"?:"crop"|"contain"} or {"delete":true}; 4) {"slide":3,"set_title":"..."}, {"slide":3,"bullets":[...]}, {"slide":3,"notes":"..."}; 5) {"slide":3,"table":1,"cell":"B2","value":"..."}; 6) {"slide":4,"chart":1,"set":{"Series":{"Dec":1400}}} or {"slide":4,"chart":1,"categories":[...],"series":[{"name":"...","values":[...]}]} (column/bar/line/area/pie/doughnut; updates chart & embedded Excel). Read with read_file first.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: `Existing .pptx path ${OFFICE_EDIT_EXISTING_PATH_SUFFIX}`
        },
        changes: {
          type: 'array',
          description:
            'Atomic edit list: replace, add_slide, delete_slide, move_slide, duplicate_slide, add_picture, picture, set_title, bullets, notes, table+cell, or chart.',
          items: {
            type: 'object',
            properties: {
              slide: {
                type: 'integer',
                description: '1-based slide number (optional for replace).'
              },
              replace: { type: 'string', description: 'Exact text to find.' },
              with: { type: 'string', description: 'Replacement text.' },
              all: { type: 'boolean', description: 'Replace every match.' },
              add_slide: {
                type: 'object',
                description: '{after: n|"end", title, bullets?, notes?, layout?}.'
              },
              delete_slide: { type: 'integer', description: 'Slide number to delete.' },
              move_slide: { type: 'integer', description: 'Slide number to move.' },
              to: { type: 'integer', description: 'Destination slide number for move_slide.' },
              duplicate_slide: {
                type: 'integer',
                description: 'Slide number to duplicate after itself.'
              },
              add_picture: { type: 'string', description: 'Local PNG/JPG path to insert.' },
              place: {
                type: 'string',
                enum: ['right', 'left', 'bottom', 'full', 'center'],
                description: 'Target area for add_picture (omit for auto).'
              },
              alt: { type: 'string', description: 'Alt text for add_picture.' },
              picture: {
                anyOf: [{ type: 'integer' }, { type: 'string' }],
                description: '1-based picture number, name, alt, or filename.'
              },
              replace_with: { type: 'string', description: 'Replacement PNG/JPG path.' },
              fit: {
                type: 'string',
                enum: ['crop', 'contain'],
                description: 'Fit inside box ("crop" default).'
              },
              delete: { type: 'boolean', description: 'Set true with "picture" to delete.' },
              set_title: { type: 'string', description: 'New slide title.' },
              bullets: {
                type: 'array',
                items: { type: 'string' },
                description: 'Replacement bullet items.'
              },
              notes: { type: 'string', description: 'Replacement speaker notes.' },
              table: { type: 'integer', description: '1-based table number.' },
              cell: { type: 'string', description: 'A1 cell address (e.g. "B2").' },
              value: {
                anyOf: [{ type: 'string' }, { type: 'number' }],
                description: 'New cell value.'
              },
              chart: { type: 'integer', description: '1-based chart number.' },
              set: {
                type: 'object',
                description: 'Partial chart update: {seriesNameOrNum: {category: number}}.'
              },
              categories: {
                type: 'array',
                items: { type: 'string' },
                description: 'Replacement chart categories.'
              },
              series: {
                type: 'array',
                items: { type: 'object' },
                description: 'Replacement chart series: [{name, values}].'
              }
            }
          }
        },
        save_as: { type: 'string', description: 'Optional output .pptx path.' }
      },
      required: ['path', 'changes']
    },
    searchKeywords: [
      ...PRESENTATION_KEYWORDS,
      '\u6539\u5e7b\u706f\u7247',
      '\u4fee\u6539\u5e7b\u706f\u7247',
      '\u4fee\u6539ppt',
      '\u6539ppt'
    ] as const
  },
  descriptor: {
    accessKind: 'edit' as const,
    compactCategory: 'files_extra' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [
      'editpptx',
      'editppt',
      'editpowerpoint',
      'editslides',
      'modifypptx',
      'modifypresentation',
      'updatepresentation'
    ] as const,
    noFuzzyTarget: true
  },
  cliTier: 'routine' as const,
  fromFile: { kind: 'json_array_or_field' as const, field: 'changes' },
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolSlides' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
