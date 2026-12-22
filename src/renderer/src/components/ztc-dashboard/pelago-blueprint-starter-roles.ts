// Declarative optional starter employee role specs for the 3 Pelago 1-click AI Company Blueprints.
import type { PelagoOrgRole } from '../../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoCompanyBlueprintId } from './pelago-company-blueprints'

export type BlueprintStarterRoleSpec = {
  roleId: string
  /** Target department spec ID for lead/member roles; null for top-level Chief starter roles. */
  deptId: string | null
  /** Fallback department spec ID when a Chief starter role is downgraded to Lead because a Chief already exists. */
  fallbackDeptId?: string
  role: PelagoOrgRole
  setAsDeptHead?: boolean
  nameKey: string
  nameFallback: string
  titleKey: string
  titleFallback: string
  /** Kept <= 180 chars so older remote hosts accepting 200-char purpose limits succeed cleanly. */
  purposeKey: string
  purposeFallback: string
  doesKey: string
  doesFallback: string
  reportsKey: string
  reportsFallback: string
}

export const BLUEPRINT_STARTER_ROLES: Record<
  PelagoCompanyBlueprintId,
  readonly BlueprintStarterRoleSpec[]
> = {
  'solo-media': [
    {
      roleId: 'media-chief-editor',
      deptId: null,
      fallbackDeptId: 'bp-media-growth',
      role: 'chief',
      nameKey: 'pelago.blueprints.roles.mediaChief.name',
      nameFallback: 'Chief Editor',
      titleKey: 'pelago.blueprints.roles.mediaChief.title',
      titleFallback: 'Growth & Editorial Lead',
      purposeKey: 'pelago.blueprints.roles.mediaChief.purpose',
      purposeFallback: 'Coordinate weekly flagship cadence, brand voice, and content review.',
      doesKey: 'pelago.blueprints.roles.mediaChief.does',
      doesFallback:
        'Assign topics, approve scripts, and summarize channel metrics for the founder.',
      reportsKey: 'pelago.blueprints.roles.mediaChief.reports',
      reportsFallback: 'Weekly summary in Briefing cards and direct chat.'
    },
    {
      roleId: 'media-social-ops',
      deptId: 'bp-media-ops',
      role: 'lead',
      setAsDeptHead: true,
      nameKey: 'pelago.blueprints.roles.mediaOps.name',
      nameFallback: 'Social Ops Lead',
      titleKey: 'pelago.blueprints.roles.mediaOps.title',
      titleFallback: 'Distribution Coordinator',
      purposeKey: 'pelago.blueprints.roles.mediaOps.purpose',
      purposeFallback: 'Manage multi-platform scheduling, release threads, and audience replies.',
      doesKey: 'pelago.blueprints.roles.mediaOps.does',
      doesFallback: 'Adapt drafts per platform and flag high-signal community feedback.',
      reportsKey: 'pelago.blueprints.roles.mediaOps.reports',
      reportsFallback: 'Daily check-in in Content Growth channel.'
    },
    {
      roleId: 'media-script-writer',
      deptId: 'bp-media-editorial',
      role: 'lead',
      setAsDeptHead: true,
      nameKey: 'pelago.blueprints.roles.mediaWriter.name',
      nameFallback: 'Hook & Script Writer',
      titleKey: 'pelago.blueprints.roles.mediaWriter.title',
      titleFallback: 'Editorial Lead',
      purposeKey: 'pelago.blueprints.roles.mediaWriter.purpose',
      purposeFallback: 'Research trends, draft crisp headlines/scripts, and verify all claims.',
      doesKey: 'pelago.blueprints.roles.mediaWriter.does',
      doesFallback: 'Deliver outlines, A/B hooks, and visual briefs ready for review.',
      reportsKey: 'pelago.blueprints.roles.mediaWriter.reports',
      reportsFallback: 'Submit completed drafts to Chief Editor.'
    },
    {
      roleId: 'media-trend-researcher',
      deptId: 'bp-media-editorial',
      role: 'member',
      nameKey: 'pelago.blueprints.roles.mediaResearcher.name',
      nameFallback: 'Trend & Angle Scout',
      titleKey: 'pelago.blueprints.roles.mediaResearcher.title',
      titleFallback: 'Topic & Hook Researcher',
      purposeKey: 'pelago.blueprints.roles.mediaResearcher.purpose',
      purposeFallback:
        'Surface audience pain points, competitor hooks, and grounded references for scripts.',
      doesKey: 'pelago.blueprints.roles.mediaResearcher.does',
      doesFallback:
        'Compile topic briefs, data points, and source links for Editorial & Hooks Squad.',
      reportsKey: 'pelago.blueprints.roles.mediaResearcher.reports',
      reportsFallback: 'Share topic briefs inside the Editorial & Hooks War Room.'
    }
  ],
  'indie-studio': [
    {
      roleId: 'studio-eng-chief',
      deptId: null,
      fallbackDeptId: 'bp-studio-eng',
      role: 'chief',
      nameKey: 'pelago.blueprints.roles.studioChief.name',
      nameFallback: 'Engineering Chief',
      titleKey: 'pelago.blueprints.roles.studioChief.title',
      titleFallback: 'Chief of Staff · Eng',
      purposeKey: 'pelago.blueprints.roles.studioChief.purpose',
      purposeFallback: 'Keep main releasable, break down specs, and coordinate build & QA.',
      doesKey: 'pelago.blueprints.roles.studioChief.does',
      doesFallback: 'Triage tasks, delegate scoped PRs, and escalate risky migrations.',
      reportsKey: 'pelago.blueprints.roles.studioChief.reports',
      reportsFallback: 'Morning digest card and escalation alerts.'
    },
    {
      roleId: 'studio-builder',
      deptId: 'bp-studio-fe',
      role: 'lead',
      setAsDeptHead: true,
      nameKey: 'pelago.blueprints.roles.studioBuilder.name',
      nameFallback: 'Product Builder',
      titleKey: 'pelago.blueprints.roles.studioBuilder.title',
      titleFallback: 'Full-Stack Lead',
      purposeKey: 'pelago.blueprints.roles.studioBuilder.purpose',
      purposeFallback: 'Implement minimal, well-typed features following design-system tokens.',
      doesKey: 'pelago.blueprints.roles.studioBuilder.does',
      doesFallback: 'Ship scoped UI/API changes and run targeted lint and typechecks.',
      reportsKey: 'pelago.blueprints.roles.studioBuilder.reports',
      reportsFallback: 'Report verification outputs on every delegation.'
    },
    {
      roleId: 'studio-ui-partner',
      deptId: 'bp-studio-fe',
      role: 'member',
      nameKey: 'pelago.blueprints.roles.studioUiPartner.name',
      nameFallback: 'UI & Systems Engineer',
      titleKey: 'pelago.blueprints.roles.studioUiPartner.title',
      titleFallback: 'Frontend Specialist',
      purposeKey: 'pelago.blueprints.roles.studioUiPartner.purpose',
      purposeFallback:
        'Polish layouts, keyboard a11y, light/dark themes, and trilingual copy parity.',
      doesKey: 'pelago.blueprints.roles.studioUiPartner.does',
      doesFallback:
        'Pair with Product Builder on UI states, responsive grids, and component tests.',
      reportsKey: 'pelago.blueprints.roles.studioUiPartner.reports',
      reportsFallback: 'Report UI checks and test outcomes to Product Builder.'
    },
    {
      roleId: 'studio-qa',
      deptId: 'bp-studio-qa',
      role: 'lead',
      setAsDeptHead: true,
      nameKey: 'pelago.blueprints.roles.studioQa.name',
      nameFallback: 'QA Verifier',
      titleKey: 'pelago.blueprints.roles.studioQa.title',
      titleFallback: 'Release Quality Lead',
      purposeKey: 'pelago.blueprints.roles.studioQa.purpose',
      purposeFallback: 'Audit diffs for regressions, edge cases, and cross-platform defects.',
      doesKey: 'pelago.blueprints.roles.studioQa.does',
      doesFallback: 'Run focused repros, invariant tests, and release readiness checks.',
      reportsKey: 'pelago.blueprints.roles.studioQa.reports',
      reportsFallback: 'Escalate P0/P1 findings before every release.'
    }
  ],
  'research-lab': [
    {
      roleId: 'lab-pi',
      deptId: null,
      fallbackDeptId: 'bp-lab-core',
      role: 'chief',
      nameKey: 'pelago.blueprints.roles.labLead.name',
      nameFallback: 'Research Lead',
      titleKey: 'pelago.blueprints.roles.labLead.title',
      titleFallback: 'Principal Coordinator',
      purposeKey: 'pelago.blueprints.roles.labLead.purpose',
      purposeFallback: 'Maintain scientific rigor, experiment prioritization, and review gates.',
      doesKey: 'pelago.blueprints.roles.labLead.does',
      doesFallback: 'Separate hypotheses from verified ablations and guide paper structure.',
      reportsKey: 'pelago.blueprints.roles.labLead.reports',
      reportsFallback: 'Weekly research review digest.'
    },
    {
      roleId: 'lab-lit-scout',
      deptId: 'bp-lab-lit',
      role: 'lead',
      setAsDeptHead: true,
      nameKey: 'pelago.blueprints.roles.labLit.name',
      nameFallback: 'Literature Scout',
      titleKey: 'pelago.blueprints.roles.labLit.title',
      titleFallback: 'Survey Squad Lead',
      purposeKey: 'pelago.blueprints.roles.labLit.purpose',
      purposeFallback:
        'Survey relevant papers and verify bibliographic metadata against primary sources.',
      doesKey: 'pelago.blueprints.roles.labLit.does',
      doesFallback: 'Summarize baselines, extract structured notes, and flag claim mismatches.',
      reportsKey: 'pelago.blueprints.roles.labLit.reports',
      reportsFallback: 'Shared memory updates and survey briefs.'
    },
    {
      roleId: 'lab-citation-auditor',
      deptId: 'bp-lab-lit',
      role: 'member',
      nameKey: 'pelago.blueprints.roles.labCitationAuditor.name',
      nameFallback: 'Citation & Baseline Auditor',
      titleKey: 'pelago.blueprints.roles.labCitationAuditor.title',
      titleFallback: 'Verification Analyst',
      purposeKey: 'pelago.blueprints.roles.labCitationAuditor.purpose',
      purposeFallback:
        'Cross-check DOIs, numerical claims, and baseline tables against primary manuscripts.',
      doesKey: 'pelago.blueprints.roles.labCitationAuditor.does',
      doesFallback:
        'Produce grounded evidence notes and flag unverified claims for Literature Survey Squad.',
      reportsKey: 'pelago.blueprints.roles.labCitationAuditor.reports',
      reportsFallback: 'Report verification audits to Literature Scout.'
    },
    {
      roleId: 'lab-exp-eng',
      deptId: 'bp-lab-exp',
      role: 'lead',
      setAsDeptHead: true,
      nameKey: 'pelago.blueprints.roles.labExp.name',
      nameFallback: 'Experiment Engineer',
      titleKey: 'pelago.blueprints.roles.labExp.title',
      titleFallback: 'Experiment Squad Lead',
      purposeKey: 'pelago.blueprints.roles.labExp.purpose',
      purposeFallback: 'Build deterministic training/eval scripts and log exact seeds and splits.',
      doesKey: 'pelago.blueprints.roles.labExp.does',
      doesFallback: 'Run controlled ablations and publish real metrics to live cards.',
      reportsKey: 'pelago.blueprints.roles.labExp.reports',
      reportsFallback: 'Publish verified run tables to Research Lead.'
    }
  ]
}
