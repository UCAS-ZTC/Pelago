// The table of places inside Pelago's databases: which of them hold a path that must lead to the new
// folder, which are history and stay as written, and which never hold a path.
// A new table in the product fails `data-move-store-census.test.ts` until it has a line here.

export type DatabaseTableTreatment =
  /** Every path below the old folders is turned into the new one. */
  | { way: 'must'; columns: readonly string[]; where?: string; why: string }
  /** Stays as written (AGENTS.md 3). Old paths in it are led to the new place when they are read. */
  | { way: 'history'; why: string }
  /** Ids, numbers, hashes: no path of this computer. */
  | { way: 'none'; why: string }

export type CompanyDatabase = {
  name: string
  file: RegExp
  tables: Readonly<Record<string, DatabaseTableTreatment>>
}

const must = (columns: string, why: string, where?: string): DatabaseTableTreatment => ({
  way: 'must',
  columns: columns.split(' '),
  why,
  ...(where ? { where } : {})
})
const each = (names: string, treatment: DatabaseTableTreatment) =>
  Object.fromEntries(names.split(' ').map((name) => [name, treatment]))
const history = (names: string, why: string) => each(names, { way: 'history', why })
const none = (names: string, why: string) => each(names, { way: 'none', why })

const KEY_VALUE_CACHE = { meta: { way: 'none', why: 'version of a cache' } } as const

export const COMPANY_DATABASES: readonly CompanyDatabase[] = [
  {
    name: 'profile-state',
    // With its backups: the recovery puts one of them in the place of a broken database, or takes single
    // documents out of it.
    file: /^profile-state\.db(?:\.backup\..+\.db)?$/,
    // Written through the store's own writer, because each document carries a hash.
    tables: {
      ...each(
        'profile_state_documents profile_state_document_parts profile_state_document_parts_meta',
        must('payload', 'employees, workspaces, projects, accounts, schedules and settings')
      ),
      ...history(
        'profile_state_automation_runs profile_state_automation_runs_meta',
        'finished runs of schedules'
      ),
      ...none('profile_state_meta', 'revision, and the hash of orca-data.json, which is made anew')
    }
  },
  {
    name: 'chats',
    file: /^agent-session-(?:domain|journal)\.db$/,
    tables: {
      agent_session_records: must('record_json', 'folder, account and engines of a chat'),
      journal_chat_state: must('workspace_id', 'the workspace a chat belongs to'),
      journal_sessions: must('workspace_id', 'the workspace a chat belongs to'),
      ...history(
        'journal_items journal_events journal_rows journal_queue_cards journal_send_receipts journal_submission_attempts journal_input_end_observations journal_item_aliases journal_text_tail journal_outcomes journal_connector_replies queued_messages agent_session_operations agent_session_command_receipts agent_session_store_meta',
        'messages, tool calls and receipts'
      ),
      ...none(
        'agent_session_tabs agent_session_retired_claim_keys agent_session_attachment_claims agent_session_attachment_sweeps journal_queue_clear_members journal_settlements journal_item_subagent_names journal_item_tombstones journal_removed_turns journal_provider_activity journal_edit_leases journal_maintenance journal_outline_cache journal_ended_turn_rows journal_ended_turn_counts journal_delivered_prompts journal_prompt_backfill journal_retire_pending journal_repairs journal_imports journal_set_aside journal_outcome_generations journal_outcome_epochs',
        'ids, numbers and lists that are counted again'
      ),
      ...none(
        'pr_chat_actions pr_check_events pr_event_deliveries pr_pending_heads pr_pending_actions pr_check_contexts',
        'pull requests on a server'
      )
    }
  },
  {
    name: 'company',
    file: /^pelago-org\.sqlite$/,
    tables: {
      pelago_delegations: must(
        'shared_files_json',
        'files handed over with an open task',
        "status NOT IN ('accepted', 'canceled')"
      ),
      pelago_automation_deferred_events: must('event_json', 'events that still wait'),
      // An open sheet keeps its words: its mark covers the old path, so it is asked again.
      ...history(
        'pelago_governance_proposals pelago_governance_audit pelago_order_notes',
        'who asked and decided what, and when'
      ),
      ...history(
        'pelago_automation_guards pelago_delegation_questions pelago_tool_tickets',
        'what was said'
      ),
      ...none(
        'pelago_bot_daily_schedule_pauses pelago_automation_emergency_stop pelago_departments pelago_group_meta pelago_standing_permissions pelago_task_after pelago_tool_entrance_keys',
        'ids, names and permissions bound to an employee and a tool'
      )
    }
  },
  {
    name: 'home page',
    file: /^bot-items\.sqlite$/,
    tables: {
      item_links: must('ref', 'files an item names', "kind = 'file'"),
      active_item_links: must('ref', 'the same, for open items', "kind = 'file'"),
      ...history('items item_events item_waiting_asks', 'what was written'),
      ...none('active_file_links_meta', 'a counter')
    }
  },
  {
    name: 'work',
    file: /^bot-work\.sqlite$/,
    tables: none('bot_work', 'ids of tasks and hosts')
  },
  {
    name: 'cards',
    file: /^bot-cards\.sqlite$/,
    tables: { bot_cards: must('payload_json actions_json evidence_json', 'files a card opens') }
  },
  {
    name: 'results',
    file: /^bot-artifacts\.sqlite$/,
    tables: {
      pelago_artifacts: must('worktree_id parts_json', 'the files of a result'),
      ...none('pelago_memory_provenance', 'hashes and ids')
    }
  },
  {
    name: 'workflows',
    file: /^bot-pipelines\.sqlite$/,
    tables: {
      pipeline_definitions: must(
        'root_node_json default_state_json default_worktree_id schedule_json',
        'the steps and their folder'
      ),
      pipeline_runs: must(
        'worktree_id input_json state_json cursor_json',
        'runs that are not finished',
        'settled_at IS NULL'
      ),
      pipeline_step_executions: must(
        'input_json',
        'steps that are not finished',
        'finished_at IS NULL'
      ),
      pipeline_drafts: must(
        'plan_json definition_json tool_grants_json',
        'drafts',
        'ended_as IS NULL'
      ),
      ...history(
        'pipeline_run_definitions pipeline_confirmations pipeline_trajectory_events pipeline_eval_reports',
        'what was confirmed and what happened'
      ),
      ...none('pipeline_data_migrations pipeline_cron_slots', 'names and times')
    }
  },
  {
    name: 'event rules',
    file: /^ztc-events\.sqlite$/,
    tables: {
      event_rules: must('routes_json', 'what a rule starts, and where'),
      ...history('event_log event_dispatches', 'what happened'),
      ...none('event_guard_state', 'counters')
    }
  },
  {
    name: 'teamwork',
    file: /^orchestration\.db$/,
    tables: {
      bot_groups: must('record', 'groups of employees'),
      worker_dispatches: must('worktree_id', 'where a helper works'),
      worker_terminal_resources: must('worktree_id resume_session', 'where a helper works'),
      remote_dispatch_attachments: must('worktree_id', 'where a helper works'),
      remote_dispatches: must('worktree_id', 'where a helper works'),
      ...history(
        'bot_group_messages bot_group_sidebar bot_group_pending bot_group_pending_relays bot_requests messages tasks runs coordinator_runs question_threads decision_gates remote_questions peer_questions_out peer_mail_messages federation_relay_items worker_terminal_archives removed_orchestration_work mutation_receipts sent_session_request_publications attempt_observation_facts paired_server_asks legacy_operation_receipts mail_wake_attempts worker_presence worker_dock_facts worker_dock_provider_failures peer_run_corrections message_dispatch_provenance dispatch_contexts remote_placements federated_dispatches',
        'messages, orders and receipts'
      ),
      ...none(
        'bot_group_operations bot_group_worker_operations bot_group_remote_asks bot_group_remote_asks_scanned bot_conversation_acts_for bot_request_outcomes bot_request_pending_notices bot_run_resends paired_server_introductions paired_server_allowances paired_server_announced unread_worker_report_dispatches mutation_receipt_ledger mutation_caller_identities peer_runs federation_relay_sequences remote_run_links remote_stop_intents remote_owned_questions removed_orchestration_work_coverage run_coordinator_handles deliveries structured_pointer_operations structured_mail_sends orchestration_maintenance peer_mail_conversations legacy_adoptions legacy_compatibility_principals legacy_mail_receipts worker_dock_authority worker_dock_acknowledgments worker_dock_revision worker_dock_backfill worker_dock_delegations worker_dock_delegation_backfill_scan undecided_gone_workers worker_bound_terminals worker_terminal_resource_prior_owners worker_terminal_release_attempts',
        'ids and states'
      )
    }
  },
  {
    name: 'identities',
    file: /^agent-identities\.db$/,
    tables: {
      provider_links: must('locator', 'where an engine keeps a chat'),
      ...none('identities', 'ids')
    }
  },
  {
    name: 'chat messages on the phone side',
    file: /^pelago-im-bridge\.sqlite$/,
    tables: {
      im_pending_prompts: must('state_json', 'questions that wait for an answer'),
      ...history('im_pending_replies im_approval_state im_channel_kv', 'what was sent')
    }
  },
  {
    name: 'references',
    file: /^pelago-references\.db$/,
    tables: {
      pelago_scratch_references: must('payload_json workspace_id', 'files a reference names'),
      ...history('pelago_temporal_index pelago_reference_backlinks', 'quotes')
    }
  },
  {
    name: 'summaries',
    file: /^pelago-thread-briefs\.db$/,
    tables: history('pelago_thread_briefs pelago_topic_proposals', 'summaries of chats')
  },
  {
    name: 'shared memory index',
    file: /^pelago-derived-memory\.sqlite$/,
    tables: {
      pelago_derived_memory_entries: must('file_path', 'where a memory stands'),
      ...none('pelago_derived_memory_meta', 'version')
    }
  },
  {
    name: 'model ledger',
    file: /^pelago-model-ledger\.sqlite$/,
    tables: {
      ...history('pelago_model_subruns pelago_handoff_checkpoints', 'what a helper did'),
      ...none(
        'pelago_model_usage_events pelago_cache_affinity pelago_output_compression_savings',
        'numbers'
      )
    }
  },
  {
    name: 'small caches',
    file: /^(?:last-status|agent-model-catalog|mobile-notification-dismissals|orca-github-cache)\.db$/,
    tables: { ...KEY_VALUE_CACHE, rows: must('key value', 'keys made of a workspace') }
  },
  {
    name: 'index of Codex',
    file: /^state_\d+\.sqlite$/,
    tables: { threads: must('rollout_path cwd', 'where Codex keeps a chat and where it ran') }
  }
]

/** A kept copy of a database: never opened, so it stays what it was on its day. */
export const HISTORY_DATABASE_COPY_RE =
  /\.(?:backup|corrupt|quarantine)[.-].*\.?(?:db|sqlite)(?:-wal|-journal)?$/

export const companyDatabaseFor = (name: string): CompanyDatabase | null =>
  COMPANY_DATABASES.find((database) => database.file.test(name)) ?? null

export const isCompanyDatabaseName = (name: string): boolean => companyDatabaseFor(name) !== null

/** Files that belong to one database; only the first two carry data. */
export const databasePartOf = (
  name: string
): { database: string; part: 'wal' | 'journal' | 'shm' } | null => {
  const found = /^(.+\.(?:db|sqlite|sqlite3))-(wal|journal|shm)$/i.exec(name)
  return found
    ? {
        database: found[1],
        part:
          found[2].toLowerCase() === 'wal'
            ? 'wal'
            : found[2].toLowerCase() === 'shm'
              ? 'shm'
              : 'journal'
      }
    : null
}

/** Engine tables and indexes of SQLite itself, and the version line every Pelago database has. */
export const isInternalTable = (name: string): boolean =>
  name === 'schema_meta' ||
  name.startsWith('sqlite_') ||
  /_(?:fts|vocab)(?:_[a-z]+)?$/.test(name) ||
  name.startsWith('_sqlx')
