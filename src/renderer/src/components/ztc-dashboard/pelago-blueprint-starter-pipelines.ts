// Declarative 1-click starter SOP pipelines bundled with each Pelago AI Company Blueprint.
import type { PelagoPipelineSchedule } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoCompanyBlueprintId } from './pelago-company-blueprints'

export type BlueprintStarterPipelineSpec = {
  pipelineId: string
  blueprintId: PelagoCompanyBlueprintId
  nameKey: string
  nameFallback: string
  descKey: string
  descFallback: string
  cardId: string
  cardTitleKey: string
  cardTitleFallback: string
  tags: readonly string[]
  defaultInputKey: string
  defaultInputValueKey: string
  defaultInputValueFallback: string
  /** Bind the host's primary local repository/workspace as `defaultWorktreeId` when deploying. */
  bindWorkspace?: boolean
  schedule?: PelagoPipelineSchedule
  steps: readonly {
    id: string
    titleKey: string
    titleFallback: string
    roleId: string | '$chief'
    tier: 'economy' | 'balanced'
    promptKey: string
    promptFallback: string
  }[]
}

export const BLUEPRINT_STARTER_PIPELINES: Record<
  PelagoCompanyBlueprintId,
  readonly BlueprintStarterPipelineSpec[]
> = {
  'solo-media': [
    {
      pipelineId: 'bp-solo-media-daily-briefing',
      blueprintId: 'solo-media',
      nameKey: 'pelago.blueprints.pipelines.mediaBriefing.name',
      nameFallback: 'Daily Editorial & Growth Briefing',
      descKey: 'pelago.blueprints.pipelines.mediaBriefing.desc',
      descFallback:
        'Lists what to publish today, what to watch out for and the three things to do first. The result appears on Home.',
      cardId: 'sop-bp-media-briefing',
      cardTitleKey: 'pelago.blueprints.pipelines.mediaBriefing.cardTitle',
      cardTitleFallback: 'Editorial & Growth Briefing',
      tags: ['blueprint', 'briefing', 'solo-media'],
      defaultInputKey: 'focus',
      defaultInputValueKey: 'pelago.blueprints.pipelines.mediaBriefing.defaultFocus',
      defaultInputValueFallback:
        'This week’s flagship topic slate, short-form repurposing cadence, and retention risks',
      steps: [
        {
          id: 'editorial_briefing',
          titleKey: 'pelago.blueprints.pipelines.mediaBriefing.step1',
          titleFallback: 'Compile Executive Editorial Briefing',
          roleId: '$chief',
          tier: 'balanced',
          promptKey: 'pelago.blueprints.pipelines.mediaBriefing.prompt1',
          promptFallback:
            'Prepare a crisp, decision-ready editorial briefing for the founder focused on: {{input.focus}}.\nOutput concise Markdown in the team language with 3 short sections:\n1. **Core Focus & Opportunities**\n2. **Risks & Quality Guardrails**\n3. **Top 3 Next Actions (with owner roles)**\nKeep it grounded, actionable, and under 220 words.'
        }
      ]
    },
    {
      pipelineId: 'bp-solo-media-topic-sprint',
      blueprintId: 'solo-media',
      nameKey: 'pelago.blueprints.pipelines.mediaSprint.name',
      nameFallback: 'Openings and Publishing Plan for a Topic',
      descKey: 'pelago.blueprints.pipelines.mediaSprint.desc',
      descFallback:
        'One employee writes three openings and an outline, another turns them into a publishing list for each platform. The result appears on Home.',
      cardId: 'sop-bp-media-sprint',
      cardTitleKey: 'pelago.blueprints.pipelines.mediaSprint.cardTitle',
      cardTitleFallback: 'Topic Hooks & Distribution Plan',
      tags: ['blueprint', 'editorial', 'solo-media'],
      defaultInputKey: 'topic',
      defaultInputValueKey: 'pelago.blueprints.pipelines.mediaSprint.defaultTopic',
      defaultInputValueFallback:
        'How a one-person creator runs an AI editorial team without losing authentic voice',
      steps: [
        {
          id: 'draft_hooks',
          titleKey: 'pelago.blueprints.pipelines.mediaSprint.step1',
          titleFallback: 'Draft 3 Hooks & Core Outline',
          roleId: 'media-script-writer',
          tier: 'balanced',
          promptKey: 'pelago.blueprints.pipelines.mediaSprint.prompt1',
          promptFallback:
            'Draft a punchy content brief for topic: {{input.topic}}.\nProvide:\n- 3 distinct opening hooks (curiosity, contrarian, practical)\n- A 4-point script outline\n- 2 claims that must be fact-checked before publishing.\nBe concise and concrete.'
        },
        {
          id: 'distribution_plan',
          titleKey: 'pelago.blueprints.pipelines.mediaSprint.step2',
          titleFallback: 'Build Multi-Channel Launch Checklist',
          roleId: 'media-social-ops',
          tier: 'economy',
          promptKey: 'pelago.blueprints.pipelines.mediaSprint.prompt2',
          promptFallback:
            'Turn the editorial brief below into an execution-ready multi-channel launch plan for X and Xiaohongshu.\n\nEditorial brief:\n{{prev.summary}}\n\nOutput clean Markdown with:\n1. **Selected Best Hook & Angle**\n2. **Platform Adaptation (X thread + Xiaohongshu post)**\n3. **Publish & Engagement Checklist**\nKeep it concise and ready for founder sign-off.'
        }
      ]
    }
  ],
  'indie-studio': [
    {
      pipelineId: 'bp-indie-studio-daily-briefing',
      blueprintId: 'indie-studio',
      nameKey: 'pelago.blueprints.pipelines.studioBriefing.name',
      nameFallback: 'Engineering Executive Briefing',
      descKey: 'pelago.blueprints.pipelines.studioBriefing.desc',
      descFallback:
        'Lists what matters most this week, the risks of releasing and the three things to do first. The result appears on Home.',
      cardId: 'sop-bp-studio-briefing',
      cardTitleKey: 'pelago.blueprints.pipelines.studioBriefing.cardTitle',
      cardTitleFallback: 'Engineering Executive Briefing',
      tags: ['blueprint', 'briefing', 'indie-studio'],
      bindWorkspace: true,
      defaultInputKey: 'focus',
      defaultInputValueKey: 'pelago.blueprints.pipelines.studioBriefing.defaultFocus',
      defaultInputValueFallback:
        'Current sprint delivery health, regression risk areas, and top 3 engineering priorities',
      steps: [
        {
          id: 'eng_briefing',
          titleKey: 'pelago.blueprints.pipelines.studioBriefing.step1',
          titleFallback: 'Synthesize Engineering Briefing',
          roleId: '$chief',
          tier: 'balanced',
          promptKey: 'pelago.blueprints.pipelines.studioBriefing.prompt1',
          promptFallback:
            'Prepare a crisp, decision-ready engineering briefing for the founder focused on: {{input.focus}}.\nOutput concise Markdown in the team language with 3 short sections:\n1. **Delivery Status & Focus**\n2. **Technical Risks & Guardrails**\n3. **Top 3 Recommended Actions (with owning squad)**\nKeep it grounded, concrete, and under 220 words.'
        }
      ]
    },
    {
      pipelineId: 'bp-indie-studio-health-check',
      blueprintId: 'indie-studio',
      nameKey: 'pelago.blueprints.pipelines.studioHealth.name',
      nameFallback: 'Release Readiness & Risk Check',
      descKey: 'pelago.blueprints.pipelines.studioHealth.desc',
      descFallback:
        'One employee lists what to check in the project, another judges the risks and whether it can be released.',
      cardId: 'sop-bp-studio-health',
      cardTitleKey: 'pelago.blueprints.pipelines.studioHealth.cardTitle',
      cardTitleFallback: 'Release Readiness & Risk Review',
      tags: ['blueprint', 'engineering', 'indie-studio'],
      bindWorkspace: true,
      defaultInputKey: 'scope',
      defaultInputValueKey: 'pelago.blueprints.pipelines.studioHealth.defaultScope',
      defaultInputValueFallback:
        'Pre-release checklist covering core UI flows, data persistence safety, and cross-platform packaging',
      steps: [
        {
          id: 'builder_scope',
          titleKey: 'pelago.blueprints.pipelines.studioHealth.step1',
          titleFallback: 'Draft Implementation & Health Checklist',
          roleId: 'studio-builder',
          tier: 'balanced',
          promptKey: 'pelago.blueprints.pipelines.studioHealth.prompt1',
          promptFallback:
            'Create a focused engineering health & readiness checklist for: {{input.scope}}.\nCover architecture invariants, state persistence, and error-handling hotspots in concise bullet points.'
        },
        {
          id: 'qa_audit',
          titleKey: 'pelago.blueprints.pipelines.studioHealth.step2',
          titleFallback: 'Audit Regression Risks & Go/No-Go Gate',
          roleId: 'studio-qa',
          tier: 'balanced',
          promptKey: 'pelago.blueprints.pipelines.studioHealth.prompt2',
          promptFallback:
            'Review the engineering checklist below and produce a concise Release Readiness Review card.\n\nChecklist:\n{{prev.summary}}\n\nOutput clean Markdown with:\n1. **Top 3 Regression Risks**\n2. **Verification Matrix (must-pass checks)**\n3. **Release Gate Recommendation**\nKeep it scannable and actionable.'
        }
      ]
    }
  ],
  'research-lab': [
    {
      pipelineId: 'bp-research-lab-daily-briefing',
      blueprintId: 'research-lab',
      nameKey: 'pelago.blueprints.pipelines.labBriefing.name',
      nameFallback: 'Lab Research & Experiment Briefing',
      descKey: 'pelago.blueprints.pipelines.labBriefing.desc',
      descFallback:
        'Lists the main research question, what may not hold up and which experiments to do next. The result appears on Home.',
      cardId: 'sop-bp-lab-briefing',
      cardTitleKey: 'pelago.blueprints.pipelines.labBriefing.cardTitle',
      cardTitleFallback: 'Lab Research Briefing',
      tags: ['blueprint', 'briefing', 'research-lab'],
      bindWorkspace: true,
      defaultInputKey: 'focus',
      defaultInputValueKey: 'pelago.blueprints.pipelines.labBriefing.defaultFocus',
      defaultInputValueFallback:
        'Active baseline comparisons, citation audit status, and upcoming ablation priorities',
      steps: [
        {
          id: 'lab_briefing',
          titleKey: 'pelago.blueprints.pipelines.labBriefing.step1',
          titleFallback: 'Compile Lab Executive Briefing',
          roleId: '$chief',
          tier: 'balanced',
          promptKey: 'pelago.blueprints.pipelines.labBriefing.prompt1',
          promptFallback:
            'Prepare a crisp lab operating briefing for the PI focused on: {{input.focus}}.\nOutput concise Markdown in the team language with 3 short sections:\n1. **Research Priorities**\n2. **Reproducibility & Citation Guardrails**\n3. **Next 3 Concrete Lab Actions**\nKeep it rigorous and under 220 words.'
        }
      ]
    },
    {
      pipelineId: 'bp-research-lab-study-plan',
      blueprintId: 'research-lab',
      nameKey: 'pelago.blueprints.pipelines.labStudy.name',
      nameFallback: 'Topic Framing & Experiment Protocol',
      descKey: 'pelago.blueprints.pipelines.labStudy.desc',
      descFallback:
        'One employee sorts out the question and the methods to compare with, another designs an experiment others can repeat.',
      cardId: 'sop-bp-lab-study',
      cardTitleKey: 'pelago.blueprints.pipelines.labStudy.cardTitle',
      cardTitleFallback: 'Research Framing & Experiment Protocol',
      tags: ['blueprint', 'research', 'research-lab'],
      defaultInputKey: 'topic',
      defaultInputValueKey: 'pelago.blueprints.pipelines.labStudy.defaultTopic',
      defaultInputValueFallback:
        'Evaluating multi-agent verification reliability vs single-model prompting on structured tasks',
      steps: [
        {
          id: 'lit_framing',
          titleKey: 'pelago.blueprints.pipelines.labStudy.step1',
          titleFallback: 'Frame Baselines & Verification Criteria',
          roleId: 'lab-lit-scout',
          tier: 'balanced',
          promptKey: 'pelago.blueprints.pipelines.labStudy.prompt1',
          promptFallback:
            'Frame a structured study scoping memo for topic: {{input.topic}}.\nList core hypotheses, 3 essential baseline families, and citation/evidence pitfalls to verify.'
        },
        {
          id: 'exp_protocol',
          titleKey: 'pelago.blueprints.pipelines.labStudy.step2',
          titleFallback: 'Design Deterministic Ablation Protocol',
          roleId: 'lab-exp-eng',
          tier: 'balanced',
          promptKey: 'pelago.blueprints.pipelines.labStudy.prompt2',
          promptFallback:
            'Convert the scoping memo below into a reproducible experiment protocol card.\n\nScoping memo:\n{{prev.summary}}\n\nOutput clean Markdown with:\n1. **Controlled Ablation Matrix**\n2. **Seeds, Splits & Evaluation Metrics**\n3. **Negative-Result & Leakage Guardrails**\nKeep it clear and ready to execute.'
        }
      ]
    }
  ]
}

const ALL_STARTER_PIPELINE_IDS = new Set<string>(
  Object.values(BLUEPRINT_STARTER_PIPELINES).flatMap((list) => list.map((item) => item.pipelineId))
)

export function isBlueprintStarterPipelineId(pipelineId: string): boolean {
  return ALL_STARTER_PIPELINE_IDS.has(pipelineId)
}
