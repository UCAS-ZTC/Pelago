import type {
  ZtcDashboardSection,
  ZtcIntegrationsSubTab,
  ZtcSharedHubTab
} from './ui-slice-contract-core'
import type { UISlice, UISliceGet, UISliceSet } from './ui-slice-contract'
import { findPrevLiveNonTaskStackHistoryIndex } from './workspace-navigation-history'
import { hasFeatureInteraction } from '../../../../../shared/feature-education/interactions/feature-interactions'
import {
  normalizeVisibleTaskProviders,
  restoreAvailableDefaultTaskProvider,
  resolveVisibleTaskProvider
} from '../../../../../shared/work-items/task-providers'
import { PER_REPO_FETCH_LIMIT } from '../../../../../shared/work-items/work-item-pagination'
import { isGitRepoKind } from '../../../../../shared/repository/repo-kind'
import { getGitHubLandingQuery } from '../../../../../shared/work-items/task-github-search'

const LINEAR_TASK_PREFETCH_LIMIT = 36
const ZTC_DASHBOARD_NAV_STORAGE_KEY = 'pelago.dashboardNavState.v1'

const VALID_DASHBOARD_SECTIONS = new Set<ZtcDashboardSection>([
  'cards',
  'org',
  'pipelines',
  'events',
  'integrations',
  'shared',
  'guide'
])
const VALID_SHARED_TABS = new Set<ZtcSharedHubTab>([
  'instructions',
  'memory',
  'departments',
  'vault',
  'defaults',
  'models',
  'approvals'
])
const VALID_INTEGRATIONS_TABS = new Set<ZtcIntegrationsSubTab>([
  'mcp',
  'providers',
  'im-bridge',
  'a2a'
])

export type PersistedZtcDashboardNavState = {
  ztcDashboardSection: ZtcDashboardSection
  ztcSharedHubTab: ZtcSharedHubTab
  ztcIntegrationsSubTab: ZtcIntegrationsSubTab
}

export function readPersistedZtcDashboardNavState(): PersistedZtcDashboardNavState {
  const fallback: PersistedZtcDashboardNavState = {
    ztcDashboardSection: 'cards',
    ztcSharedHubTab: 'memory',
    ztcIntegrationsSubTab: 'mcp'
  }
  if (typeof window === 'undefined') {
    return fallback
  }
  try {
    const raw = window.sessionStorage.getItem(ZTC_DASHBOARD_NAV_STORAGE_KEY)
    if (!raw) {
      return fallback
    }
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') {
      return fallback
    }
    const rec = parsed as Record<string, unknown>
    const sec = rec.ztcDashboardSection
    const hub = rec.ztcSharedHubTab
    const sub = rec.ztcIntegrationsSubTab
    return {
      ztcDashboardSection:
        typeof sec === 'string' && VALID_DASHBOARD_SECTIONS.has(sec as ZtcDashboardSection)
          ? (sec as ZtcDashboardSection)
          : fallback.ztcDashboardSection,
      ztcSharedHubTab:
        typeof hub === 'string' && VALID_SHARED_TABS.has(hub as ZtcSharedHubTab)
          ? (hub as ZtcSharedHubTab)
          : fallback.ztcSharedHubTab,
      ztcIntegrationsSubTab:
        typeof sub === 'string' && VALID_INTEGRATIONS_TABS.has(sub as ZtcIntegrationsSubTab)
          ? (sub as ZtcIntegrationsSubTab)
          : fallback.ztcIntegrationsSubTab
    }
  } catch {
    return fallback
  }
}

export function writePersistedZtcDashboardNavState(state: PersistedZtcDashboardNavState): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.sessionStorage.setItem(ZTC_DASHBOARD_NAV_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Ignore sessionStorage errors.
  }
}

export function createUiTaskActions(set: UISliceSet, get: UISliceGet): Partial<UISlice> {
  const persistedNav = readPersistedZtcDashboardNavState()
  return {
    activeView: 'ztc-dashboard',
    previousViewBeforeTasks: 'terminal',
    previousViewBeforeSettings: 'terminal',
    previousViewBeforeActivity: 'terminal',
    previousViewBeforeAutomations: 'terminal',
    previousViewBeforeSpace: 'terminal',
    previousViewBeforeSkills: 'terminal',
    pendingSkillShareId: null,
    pendingSkillsSharedView: false,
    previousViewBeforeMobile: 'terminal',
    previousViewBeforePlugins: 'terminal',
    previousViewBeforeArtifacts: 'terminal',
    previousViewBeforeZtcDashboard: 'terminal',
    ztcDashboardSection: persistedNav.ztcDashboardSection,
    ztcSharedHubTab: persistedNav.ztcSharedHubTab,
    ztcIntegrationsSubTab: persistedNav.ztcIntegrationsSubTab,
    setActiveView: (view) => set({ activeView: view }),
    taskPageData: {},
    taskResumeState: undefined,
    taskListPosition: null,
    githubTaskDrawerWorkItem: null,
    newWorkspaceDraft: null,
    openTaskPage: (data = {}, options = {}) => {
      if (options.recordTasksInteraction !== false) {
        const wasTasksPreviouslyInteracted = hasFeatureInteraction(
          get().featureInteractions,
          'tasks'
        )
        set((state) => ({
          contextualTourNavigationInteractionSnapshot: {
            ...state.contextualTourNavigationInteractionSnapshot,
            tasks: wasTasksPreviouslyInteracted
          }
        }))
        get().recordFeatureInteraction?.('tasks')
      }
      if (data.openGitHubWorkItem) {
        get().recordFeatureInteraction?.('github-tasks')
      }
      if (data.openGitLabWorkItem) {
        get().recordFeatureInteraction?.('gitlab-tasks')
      }
      if (data.openLinearIssue) {
        get().recordFeatureInteraction?.('linear-tasks')
      }
      if (data.openJiraIssue) {
        get().recordFeatureInteraction?.('jira-tasks')
      }
      // Why: record a Tasks visit in shared back/forward history; all task-source variants collapse to one deduped 'tasks' entry.
      const detailEntry = data.openGitHubWorkItem
        ? ({
            kind: 'task-detail',
            source: 'github',
            workItem: data.openGitHubWorkItem,
            sourceContext: data.openGitHubSourceContext,
            initialTab: data.openGitHubInitialTab
          } as const)
        : data.openGitLabWorkItem
          ? ({
              kind: 'task-detail',
              source: 'gitlab',
              workItem: data.openGitLabWorkItem,
              sourceContext: data.openGitLabSourceContext
            } as const)
          : data.openLinearIssue
            ? ({
                kind: 'task-detail',
                source: 'linear',
                issue: data.openLinearIssue,
                sourceContext: data.openLinearSourceContext
              } as const)
            : data.openJiraIssue
              ? ({
                  kind: 'task-detail',
                  source: 'jira',
                  issue: data.openJiraIssue,
                  sourceContext: data.openJiraSourceContext
                } as const)
              : null
      const currentEntry = get().worktreeNavHistory[get().worktreeNavHistoryIndex]
      const currentIsTaskStack =
        currentEntry === 'tasks' ||
        (typeof currentEntry === 'object' && currentEntry.kind === 'task-detail')
      if (!detailEntry || !currentIsTaskStack) {
        get().recordViewVisit('tasks')
      }
      if (detailEntry) {
        get().recordViewVisit(detailEntry)
      }
      set((state) => ({
        activeView: 'tasks',
        previousViewBeforeTasks:
          state.activeView === 'tasks' ? state.previousViewBeforeTasks : state.activeView,
        taskPageData: data
      }))
      // Warm work-item SWR cache during first render so the page effect joins it (~300–800ms saved).
      const state = get()
      const preferredVisibleTaskProviders = normalizeVisibleTaskProviders(
        state.settings?.visibleTaskProviders
      )
      const visibleTaskProviders = restoreAvailableDefaultTaskProvider(
        preferredVisibleTaskProviders,
        {
          gitlabInstalled: state.preflightStatus?.glab?.installed === true,
          linearConnected: state.linearStatus?.connected === true
        },
        state.settings?.defaultTaskSource
      )
      const resolvedSource = resolveVisibleTaskProvider(
        data.taskSource ?? state.settings?.defaultTaskSource,
        visibleTaskProviders
      )
      const resolvedMode = state.taskResumeState?.githubMode ?? 'items'
      if (resolvedSource === 'github' && resolvedMode === 'items') {
        const eligibleRepos = state.repos.filter((repo) => isGitRepoKind(repo) && repo.path)
        const selectedRepos = (() => {
          const preferred = data.preselectedRepoId
          if (preferred) {
            const repo = eligibleRepos.find((r) => r.id === preferred)
            return repo ? [repo] : []
          }
          const persisted = state.settings?.defaultRepoSelection
          if (Array.isArray(persisted)) {
            const selected = eligibleRepos.filter((repo) => persisted.includes(repo.id))
            if (selected.length > 0) {
              return selected
            }
          }
          return eligibleRepos
        })()

        const query = getGitHubLandingQuery(
          state.taskResumeState,
          state.settings?.defaultTaskViewPreset
        )
        for (const repo of selectedRepos) {
          state.prefetchWorkItems(repo.id, repo.path, PER_REPO_FETCH_LIMIT, query, {
            sourceContext:
              data.openGitHubSourceContext?.provider === 'github' &&
              data.openGitHubSourceContext.repoId === repo.id
                ? data.openGitHubSourceContext
                : null
          })
        }
      }
      if (resolvedSource === 'linear' && typeof state.prefetchLinearIssues === 'function') {
        const resume = state.taskResumeState
        const query = (resume?.linearQuery ?? '').trim()
        const sourceContext =
          data.openLinearSourceContext?.provider === 'linear' ? data.openLinearSourceContext : null
        if (query) {
          state.prefetchLinearIssues(
            { kind: 'search', query, limit: LINEAR_TASK_PREFETCH_LIMIT },
            { sourceContext }
          )
        } else {
          // Why: TaskPage no longer exposes Linear preset filters; keep prefetch aligned with the default unsearched issue list.
          state.prefetchLinearIssues(
            {
              kind: 'list',
              filter: 'all',
              limit: LINEAR_TASK_PREFETCH_LIMIT
            },
            { sourceContext }
          )
        }
      }
    },
    setTaskResumeState: (updates) =>
      set((s) => {
        const next = { ...s.taskResumeState, ...updates }
        window.api.ui.set({ taskResumeState: next }).catch(console.error)
        return { taskResumeState: next }
      }),
    setTaskListPosition: (taskListPosition) => set({ taskListPosition }),
    setGithubTaskDrawerWorkItem: (item) => set({ githubTaskDrawerWorkItem: item }),
    closeTaskPage: () =>
      set((state) => {
        // Leaving Tasks must rewind its parked history entry or Back/Forward does nothing; retain index zero if alone.
        const currentEntry = state.worktreeNavHistory[state.worktreeNavHistoryIndex]
        let nextHistoryIndex = state.worktreeNavHistoryIndex
        if (
          currentEntry === 'tasks' ||
          (typeof currentEntry === 'object' && currentEntry.kind === 'task-detail')
        ) {
          const prev = findPrevLiveNonTaskStackHistoryIndex(state)
          if (prev !== null) {
            nextHistoryIndex = prev
          } else if (typeof currentEntry === 'object' && state.worktreeNavHistory[0] === 'tasks') {
            nextHistoryIndex = 0
          }
        }
        return {
          activeView: state.previousViewBeforeTasks,
          taskPageData: {},
          githubTaskDrawerWorkItem: null,
          worktreeNavHistoryIndex: nextHistoryIndex
        }
      })
  }
}
