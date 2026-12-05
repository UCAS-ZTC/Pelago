// Three declarative 1-click AI Company Blueprint templates (Solo Media / Indie Studio / Research Lab).
import type {
  PelagoDepartmentAccent,
  PelagoDepartmentKind
} from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoModelPolicy } from '../../../../shared/ztc-bots/pelago-model-registry-schema'

export type PelagoCompanyBlueprintId = 'solo-media' | 'indie-studio' | 'research-lab'

export type BlueprintDeptSpec = {
  deptId: string
  nameKey: string
  nameFallback: string
  kind: PelagoDepartmentKind
  parentDeptId: string | null
  accentToken: PelagoDepartmentAccent
  sortOrder: number
  charterKey: string
  charterFallback: string
  memorySeedKey?: string
  memorySeedFallback?: string
  modelPolicy?: PelagoModelPolicy
}

export type PelagoCompanyBlueprint = {
  id: PelagoCompanyBlueprintId
  titleKey: string
  titleFallback: string
  taglineKey: string
  taglineFallback: string
  accentToken: PelagoDepartmentAccent
  departments: readonly BlueprintDeptSpec[]
}

export const PELAGO_COMPANY_BLUEPRINTS: readonly PelagoCompanyBlueprint[] = [
  {
    id: 'solo-media',
    titleKey: 'ztc.blueprints.soloMedia.title',
    titleFallback: 'Solo Creator Media Co.',
    taglineKey: 'ztc.blueprints.soloMedia.tagline',
    taglineFallback: 'Content cadence, viral scripting, distribution & weekly retention reviews.',
    accentToken: 'chart-3',
    departments: [
      {
        deptId: 'bp-media-growth',
        nameKey: 'ztc.blueprints.soloMedia.deptGrowth',
        nameFallback: 'Content Growth Center',
        kind: 'division',
        parentDeptId: null,
        accentToken: 'primary',
        sortOrder: 10,
        charterKey: 'ztc.blueprints.soloMedia.deptGrowthCharter',
        charterFallback:
          'Coordinate cross-platform publishing cadence, audience growth targets, and consistent brand voice.',
        memorySeedKey: 'ztc.blueprints.soloMedia.deptGrowthMemory',
        memorySeedFallback:
          '# Content Growth Playbook\n- Core pillars: practical tutorials, build-in-public updates, teardown threads.\n- Cadence: publish weekly flagships + repurpose short-form takeaways.\n- Always double-check claims, links, and platform guidelines before posting.'
      },
      {
        deptId: 'bp-media-ops',
        nameKey: 'ztc.blueprints.soloMedia.deptOps',
        nameFallback: 'Social Ops Dept',
        kind: 'department',
        parentDeptId: 'bp-media-growth',
        accentToken: 'chart-1',
        sortOrder: 20,
        charterKey: 'ztc.blueprints.soloMedia.deptOpsCharter',
        charterFallback:
          'Own X, Xiaohongshu, and community channel scheduling, replies, and release coordination.'
      },
      {
        deptId: 'bp-media-editorial',
        nameKey: 'ztc.blueprints.soloMedia.deptEditorial',
        nameFallback: 'Editorial & Hooks Squad',
        kind: 'squad',
        parentDeptId: 'bp-media-growth',
        accentToken: 'chart-3',
        sortOrder: 30,
        charterKey: 'ztc.blueprints.soloMedia.deptEditorialCharter',
        charterFallback:
          'Research trending topics, draft sharp headlines/scripts, and polish visual briefs.',
        modelPolicy: {
          routingMode: 'autonomous',
          taskRules: {
            direct_chat: { tier: 'balanced', specialty: 'writing' },
            report_upward: { tier: 'economy', specialty: 'speed' }
          }
        }
      },
      {
        deptId: 'bp-media-analytics',
        nameKey: 'ztc.blueprints.soloMedia.deptAnalytics',
        nameFallback: 'Analytics & Review Squad',
        kind: 'squad',
        parentDeptId: 'bp-media-growth',
        accentToken: 'chart-2',
        sortOrder: 40,
        charterKey: 'ztc.blueprints.soloMedia.deptAnalyticsCharter',
        charterFallback:
          'Track impressions, CTR, engagement conversion, and publish weekly live metric cards.'
      }
    ]
  },
  {
    id: 'indie-studio',
    titleKey: 'ztc.blueprints.indieStudio.title',
    titleFallback: 'Indie Software Studio',
    taglineKey: 'ztc.blueprints.indieStudio.tagline',
    taglineFallback: 'Frontend, Backend, QA release gates, plus automated CI/Ops reliability.',
    accentToken: 'chart-1',
    departments: [
      {
        deptId: 'bp-studio-eng',
        nameKey: 'ztc.blueprints.indieStudio.deptEng',
        nameFallback: 'Product & Engineering',
        kind: 'division',
        parentDeptId: null,
        accentToken: 'primary',
        sortOrder: 10,
        charterKey: 'ztc.blueprints.indieStudio.deptEngCharter',
        charterFallback:
          'Keep main releasable, enforce strict scope, and coordinate cross-stack feature delivery.',
        modelPolicy: {
          routingMode: 'autonomous',
          taskRules: {
            delegation_code: { tier: 'frontier', specialty: 'coding' },
            report_upward: { tier: 'economy', specialty: 'speed' }
          }
        },
        memorySeedKey: 'ztc.blueprints.indieStudio.deptEngMemory',
        memorySeedFallback:
          '# Engineering Conventions\n- Keep changes minimal, well-typed, and cross-platform safe.\n- Run scoped lint + typecheck before handing off or reporting done.\n- Escalate schema migrations or security boundaries for explicit review.'
      },
      {
        deptId: 'bp-studio-fe',
        nameKey: 'ztc.blueprints.indieStudio.deptFe',
        nameFallback: 'Frontend Squad',
        kind: 'squad',
        parentDeptId: 'bp-studio-eng',
        accentToken: 'chart-1',
        sortOrder: 20,
        charterKey: 'ztc.blueprints.indieStudio.deptFeCharter',
        charterFallback:
          'Own UI components, design-system tokens, responsive layout, keyboard a11y, and i18n parity.'
      },
      {
        deptId: 'bp-studio-be',
        nameKey: 'ztc.blueprints.indieStudio.deptBe',
        nameFallback: 'Backend Squad',
        kind: 'squad',
        parentDeptId: 'bp-studio-eng',
        accentToken: 'chart-4',
        sortOrder: 30,
        charterKey: 'ztc.blueprints.indieStudio.deptBeCharter',
        charterFallback:
          'Own storage schemas, RPC/API contracts, concurrency invariants, and auth boundaries.'
      },
      {
        deptId: 'bp-studio-qa',
        nameKey: 'ztc.blueprints.indieStudio.deptQa',
        nameFallback: 'QA & Verification Squad',
        kind: 'squad',
        parentDeptId: 'bp-studio-eng',
        accentToken: 'chart-2',
        sortOrder: 40,
        charterKey: 'ztc.blueprints.indieStudio.deptQaCharter',
        charterFallback:
          'Run cross-audits, edge-case repros, regression suites, and release readiness checks.',
        modelPolicy: {
          routingMode: 'autonomous',
          taskRules: {
            delegation_code: { tier: 'frontier', specialty: 'debugging' },
            report_upward: { tier: 'economy', specialty: 'speed' }
          }
        }
      },
      {
        deptId: 'bp-studio-ops',
        nameKey: 'ztc.blueprints.indieStudio.deptOps',
        nameFallback: 'DevOps & Efficiency Dept',
        kind: 'department',
        parentDeptId: null,
        accentToken: 'chart-3',
        sortOrder: 50,
        charterKey: 'ztc.blueprints.indieStudio.deptOpsCharter',
        charterFallback:
          'Maintain CI pipelines, local webhooks, error triage rules, and release artifacts.'
      }
    ]
  },
  {
    id: 'research-lab',
    titleKey: 'ztc.blueprints.researchLab.title',
    titleFallback: 'Research & Lab Group',
    taglineKey: 'ztc.blueprints.researchLab.tagline',
    taglineFallback: 'Literature surveys, reproducible experiments, and paper drafting workflows.',
    accentToken: 'chart-4',
    departments: [
      {
        deptId: 'bp-lab-core',
        nameKey: 'ztc.blueprints.researchLab.deptLab',
        nameFallback: 'Research Lab',
        kind: 'division',
        parentDeptId: null,
        accentToken: 'chart-4',
        sortOrder: 10,
        charterKey: 'ztc.blueprints.researchLab.deptLabCharter',
        charterFallback:
          'Ensure scientific rigor, citation provenance, deterministic seeds, and transparent negative results.',
        memorySeedKey: 'ztc.blueprints.researchLab.deptLabMemory',
        memorySeedFallback:
          '# Lab Standards\n- Record exact commit hash, dataset split, random seed, and hardware on every run.\n- Verify every cited paper metadata & claim against primary PDF/DOI before drafting.\n- Separate exploratory hypotheses from verified ablations.'
      },
      {
        deptId: 'bp-lab-lit',
        nameKey: 'ztc.blueprints.researchLab.deptLit',
        nameFallback: 'Literature Survey Squad',
        kind: 'squad',
        parentDeptId: 'bp-lab-core',
        accentToken: 'chart-1',
        sortOrder: 20,
        charterKey: 'ztc.blueprints.researchLab.deptLitCharter',
        charterFallback:
          'Track arXiv/OpenAlex/PubMed papers, summarize baselines, and audit bibliography integrity.',
        modelPolicy: {
          routingMode: 'autonomous',
          taskRules: {
            delegation_general: { tier: 'balanced', specialty: 'long_context' },
            report_upward: { tier: 'economy', specialty: 'speed' }
          }
        }
      },
      {
        deptId: 'bp-lab-exp',
        nameKey: 'ztc.blueprints.researchLab.deptExp',
        nameFallback: 'Experiment Eng Squad',
        kind: 'squad',
        parentDeptId: 'bp-lab-core',
        accentToken: 'chart-2',
        sortOrder: 30,
        charterKey: 'ztc.blueprints.researchLab.deptExpCharter',
        charterFallback:
          'Build training/eval scripts, run controlled ablations, and stream metrics to live dashboard cards.'
      },
      {
        deptId: 'bp-lab-paper',
        nameKey: 'ztc.blueprints.researchLab.deptPaper',
        nameFallback: 'Paper Writing Squad',
        kind: 'squad',
        parentDeptId: 'bp-lab-core',
        accentToken: 'chart-5',
        sortOrder: 40,
        charterKey: 'ztc.blueprints.researchLab.deptPaperCharter',
        charterFallback:
          'Draft manuscript sections, polish tables/figures, and prepare structured rebuttal responses.',
        modelPolicy: {
          routingMode: 'autonomous',
          taskRules: {
            delegation_general: { tier: 'frontier', specialty: 'writing' },
            report_upward: { tier: 'economy', specialty: 'speed' }
          }
        }
      }
    ]
  }
]
