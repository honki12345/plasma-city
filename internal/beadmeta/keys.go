// Package beadmeta is the single named home for Plasma City's engine-owned
// bead-metadata key vocabulary — the "pc." namespace written into and read
// from bead.Metadata across the workflow engine, role workers, CLI, and API.
//
// Before beadmeta, these keys were ~126 raw string literals scattered across
// ~70 files with no central declaration: the real interface between modules was
// folklore. This package makes the seam named and compiler-checked. It imports
// only the standard library, so every workflow package can import it without
// risk of an import cycle, mirroring internal/events.
//
// Scope: this package owns engine-touched bead-metadata KEY NAMES only. It
// deliberately excludes (each a separate owner): pc.* event-type names
// (internal/events.KnownEventTypes), telemetry metric names (internal/telemetry),
// JSON schema-version contract strings (e.g. pc.dolt.cleanup.v1), and the
// t3bridge UI thread-metadata namespace (internal/runtime/t3bridge). Pack- and
// prompt-private keys that no Go file reads stay open-world by design and are
// intentionally NOT declared here (see KnownMetadataPrefixes for the dynamic
// pc.var.<name> case).
//
// A const block (not a runtime registry) is the right mechanism: bead.Metadata
// is map[string]string with no runtime decode/codegen consumer, so the
// events.RegisterPayload reflect-based machinery would add init-ordering cost for
// no benefit. Drift is enforced statically by the AST guard in guard_test.go.
//
// Cross-repo note: bd (the beads backend) stores these keys as opaque JSON in
// its generic issues.metadata column and never interprets them — the key
// names are 100% plasmacity-minted vocabulary, so changing bd's schema does not
// require touching this package and vice versa. See
// engdocs/design/beads-dolt-contract-redesign.md for the storage contract.
package beadmeta

// Namespace is the reserved prefix for every engine-minted bead-metadata key.
// Runtime guards that reserve the namespace (e.g. rejecting caller-supplied
// "pc."-prefixed keys) compare against this single source of truth.
const Namespace = "pc."

// Engine-owned bead-metadata keys. Each constant is the exact string written to
// or read from bead.Metadata by at least one non-test Go file under internal/ or
// cmd/. Keep this block sorted by identifier; the Go compiler rejects duplicate
// identifiers, giving us a free compile-time uniqueness guarantee.
const (
	AttemptLogMetadataKey     = "pc.attempt_log"
	AttemptMetadataKey        = "pc.attempt"
	BondMetadataKey           = "pc.bond"
	BondVarsMetadataKey       = "pc.bond_vars"
	BoundStepIDMetadataKey    = "pc.bound_step_id"
	BrainParentSIDMetadataKey = "pc.brain_parent_sid"
	// BudgetDeferredUntilMetadataKey holds an RFC3339 timestamp stamped by the
	// sling boundary (host/bin/pc in the outer city repo) when a claim attempt
	// is refused for build-budget reasons; deacon-dispatch.sh clears it on
	// successful dispatch. `pc hook --claim` must not hand out a candidate
	// while this timestamp is still in the future. See gm-o45y5y.
	BudgetDeferredUntilMetadataKey = "pc.budget_deferred_until"
	CancelRequestedMetadataKey     = "pc.cancel_requested"
	CheckInfraRetryMetadataKey     = "pc.check_infra_retry"
	CheckModeMetadataKey           = "pc.check_mode"
	CheckPathMetadataKey           = "pc.check_path"
	CheckTimeoutMetadataKey        = "pc.check_timeout"
	CityPathMetadataKey            = "pc.city_path"
	// ClaimedAtMetadataKey records the RFC3339 UTC instant a bead was first
	// claimed through `pc hook --claim`. It is write-once: the claim hook
	// stamps it only when absent from the bead's current metadata and never
	// overwrites an already-present value, unlike the compare-and-overwrite
	// keys in this same claim-time patch (see hookClaimIdentityPatch in
	// cmd/pc/cmd_hook_claim.go). Feeds the created→claimed and
	// claimed→started latency-watch transitions (OBS-001).
	ClaimedAtMetadataKey = "pc.claimed_at"
	// ClaimGenerationMetadataKey is the scheduler-owned generation-fencing
	// token for molecule.ClaimExact. It is a counter fenced through
	// beads.ConditionalWriter.UpdateIfMatch on the bead's revision (distinct
	// from pc.claimed_at's write-once and pc.control_epoch's
	// compare-and-overwrite mechanisms): a caller reads the current value,
	// computes the next generation, and applies a single UpdateIfMatch call
	// that advances this key AND commits the claim's effects (assignee,
	// status, session identity) together in one atomic, revision-fenced
	// write. A stale or racing claimant loses that write outright
	// (*beads.PreconditionFailedError) with no fallback and no partial
	// effect ever lands. See molecule.ClaimExact's doc for the exact
	// guarantee this does and does not provide.
	ClaimGenerationMetadataKey           = "pc.claim_generation"
	ClosedByAttemptMetadataKey           = "pc.closed_by_attempt"
	ContinuationGroupMetadataKey         = "pc.continuation_group"
	ControlDispatcherFallbackMetadataKey = "pc.control_dispatcher_fallback"
	ControlEpochMetadataKey              = "pc.control_epoch"
	ControlForMetadataKey                = "pc.control_for"
	ControlQuarantineReasonMetadataKey   = "pc.control_quarantine_reason"
	ControlQuarantinedAtMetadataKey      = "pc.control_quarantined_at"
	ControlQuarantinedMetadataKey        = "pc.control_quarantined"
	ControllerErrorClassMetadataKey      = "pc.controller_error_class"
	ControllerErrorMetadataKey           = "pc.controller_error"
	ControllerRetryableMetadataKey       = "pc.controller_retryable"
	// ControllerRetryFirstSeenMetadataKey is the RFC3339 instant of the FIRST
	// semantic-refusal retry recorded for a control bead. It is the persisted
	// deadline anchor for the bounded Tier-B retry budget: it lives on the bead
	// rather than in dispatcher memory precisely so a control-dispatcher restart
	// cannot reset the clock. Written once and never re-stamped while the bead
	// keeps failing; cleared with the other controller-error keys on recovery.
	ControllerRetryFirstSeenMetadataKey = "pc.controller_retry_first_seen"
	// ControllerRetryCountMetadataKey counts the semantic-refusal retries
	// recorded for a control bead. Diagnostics only — the budget is a deadline,
	// not a count, because per-attempt cost varies by two orders of magnitude
	// between a healthy and a saturated store.
	ControllerRetryCountMetadataKey = "pc.controller_retry_count"
	// CoordinatorOutcomeProducerDispositionMetadataKey holds the typed-close JSON
	// envelope written by pc-outcome-close.
	CoordinatorOutcomeProducerDispositionMetadataKey = "pc.coordinator_outcome.producer_disposition"
	CurrentRunIDMetadataKey                          = "pc.current_run_id"
	CwdMetadataKey                                   = "pc.cwd"
	// AttachFencePendingMetadataKey marks a fenced attach's sub-DAG root
	// between speculative (deferred, non-runnable) creation and the CAS-last
	// epoch fence committing. Cleared on activation; a root still carrying it
	// is a pre-fence candidate that idempotency recovery either activates
	// (deterministically, when it is the surviving candidate) or neutralizes.
	AttachFencePendingMetadataKey        = "pc.attach_fence_pending"
	DeferredAssigneeMetadataKey          = "pc.deferred_assignee"
	DeferredExecutionRoutedToMetadataKey = "pc.deferred_execution_routed_to"
	DeferredRoutedToMetadataKey          = "pc.deferred_routed_to"
	DeferredTypeMetadataKey              = "pc.deferred_type"
	DetachedMetadataKey                  = "pc.detached"
	DrainContextMetadataKey              = "pc.drain_context"
	DrainContinuationGroupMetadataKey    = "pc.drain_continuation_group"
	DrainControlIDMetadataKey            = "pc.drain_control_id"
	DrainCountMetadataKey                = "pc.drain_count"
	DrainFormulaMetadataKey              = "pc.drain_formula"
	DrainIndexMetadataKey                = "pc.drain_index"
	DrainItemSingleLaneMetadataKey       = "pc.drain_item_single_lane"
	DrainManifestMetadataKey             = "pc.drain_manifest.v1"
	DrainMaxUnitsMetadataKey             = "pc.drain_max_units"
	DrainMemberAccessMetadataKey         = "pc.drain_member_access"
	DrainMemberIDMetadataKey             = "pc.drain_member_id"
	DrainMemberUnresolvedMetadataKey     = "pc.drain_member_unresolved"
	DrainOnItemFailureMetadataKey        = "pc.drain_on_item_failure"
	DrainParentConvoyIDMetadataKey       = "pc.drain_parent_convoy_id"
	DrainStateMetadataKey                = "pc.drain_state"
	DrainUnitKeyMetadataKey              = "pc.drain_unit_key"
	// DrainUnprojectedBlockersMetadataKey records, on a drain item root, the
	// out-of-convoy blockers of its source member that the item workflow could
	// not depend on because they live in another class store. The item workflow
	// runs without those constraints: a dependency row can only reference an id
	// its own store resolves, and writing one anyway removes the dependent from
	// Ready forever. Only OPEN blockers are recorded — a terminal one constrains
	// nothing, so omitting its edge loses no meaning. Comma-separated bead ids.
	DrainUnprojectedBlockersMetadataKey  = "pc.drain_unprojected_blockers"
	DurationMsMetadataKey                = "pc.duration_ms"
	DynamicFragmentMetadataKey           = "pc.dynamic_fragment"
	ExclusiveDrainReservationMetadataKey = "pc.exclusive_drain_reservation"
	ExecutionRigContextMetadataKey       = "pc.execution_rig_context"
	ExecutionRoutedToMetadataKey         = "pc.execution_routed_to"
	ExitCodeMetadataKey                  = "pc.exit_code"
	FailedAttemptMetadataKey             = "pc.failed_attempt"
	FailureClassMetadataKey              = "pc.failure_class"
	FailureOwnerMetadataKey              = "pc.failure_owner"
	FailureReasonMetadataKey             = "pc.failure_reason"
	FailureSubjectMetadataKey            = "pc.failure_subject"
	FanoutModeMetadataKey                = "pc.fanout_mode"
	FanoutStateMetadataKey               = "pc.fanout_state"
	FinalDispositionMetadataKey          = "pc.final_disposition"
	FinalizerBeadIDMetadataKey           = "pc.finalizer_bead_id"
	ForEachMetadataKey                   = "pc.for_each"
	FormulaMetadataKey                   = "pc.formula"
	FormulaContractMetadataKey           = "pc.formula_contract"
	FormulaHashMetadataKey               = "pc.formula_hash"
	FormulaNameMetadataKey               = "pc.formula_name"
	FormulaSourceMetadataKey             = "pc.formula_source"
	GCExemptMetadataKey                  = "pc.pc_exempt"
	Graphv2RootKeyMetadataKey            = "pc.graphv2_root_key"
	IdempotencyKeyMetadataKey            = "pc.idempotency_key"
	InputConvoyIDMetadataKey             = "pc.input_convoy_id"
	InstantiatingMetadataKey             = "pc.instantiating"
	IterationMetadataKey                 = "pc.iteration"
	ItemRootKeyMetadataKey               = "pc.item_root_key"
	KindMetadataKey                      = "pc.kind"
	// CompletionFactsConvergedMetadataKey stamps a graph.v2 workflow root whose
	// completion facts the completions backstop has fully reconciled: the root
	// is closed, every listed step is closed, and every emittable fact is in
	// the journal. A closed root's steps never change again, so the stamp is
	// terminal and the backstop sweep skips stamped roots instead of paying a
	// per-root step listing to rediscover a converged state every hour
	// (ga-wevcl). Live closes on stamped roots remain covered by the delta
	// lane, which reacts to the close events themselves.
	CompletionFactsConvergedMetadataKey = "pc.completion_facts_converged"
	LastFailureClassMetadataKey         = "pc.last_failure_class"
	LastFinalizeErrorMetadataKey        = "pc.last_finalize_error"
	LeaseOwnerMetadataKey               = "pc.lease_owner"
	LogicalBeadIDMetadataKey            = "pc.logical_bead_id"
	MaxAttemptsMetadataKey              = "pc.max_attempts"
	MissingRootBeadIDMetadataKey        = "pc.missing_root_bead_id"
	ModelMetadataKey                    = "pc.model"
	NativeStepDependenciesMetadataKey   = "pc.native_step_dependencies.v1"
	NextAttemptMetadataKey              = "pc.next_attempt"
	OnExhaustedMetadataKey              = "pc.on_exhausted"
	OnFailMetadataKey                   = "pc.on_fail"
	OriginalKindMetadataKey             = "pc.original_kind"
	OutcomeBeadIDMetadataKey            = "pc.outcome_bead_id"
	OutcomeMetadataKey                  = "pc.outcome"
	OutputJSONMetadataKey               = "pc.output_json"
	OutputJSONRequiredMetadataKey       = "pc.output_json_required"
	ParentBeadIDMetadataKey             = "pc.parent_bead_id"
	ParentConvoyIDMetadataKey           = "pc.parent_convoy_id"
	PartialFragmentMetadataKey          = "pc.partial_fragment"
	PartialRetryMetadataKey             = "pc.partial_retry"
	PackMetadataKey                     = "pc.pack"
	PackRootMetadataKey                 = "pc.pack_root"
	PackWorkspaceMetadataKey            = "pc.pack_workspace"
	PerDispatchModelMetadataKey         = "pc.per_dispatch_model"
	RalphStepIDMetadataKey              = "pc.ralph_step_id"
	ReasoningMetadataKey                = "pc.reasoning"
	RequiredArtifactMetadataKey         = "pc.required_artifact"
	RequiredArtifactsMetadataKey        = "pc.required_artifacts"
	ReviewGateMetadataKey               = "pc.review_gate"
	// Human-gate review (POST /bead/{id}/review, dashboard 「승인」/「수정 요청」):
	// the decision, its reason, who/when, and the gate <-> fix bead link.
	HumanReviewStateMetadataKey      = "pc.review.state"
	HumanReviewReasonMetadataKey     = "pc.review.reason"
	HumanReviewByMetadataKey         = "pc.review.by"
	HumanReviewAtMetadataKey         = "pc.review.at"
	HumanReviewFixBeadMetadataKey    = "pc.review.fix_bead"
	HumanReviewGateMetadataKey       = "pc.review.gate"
	RetryAttemptMetadataKey          = "pc.retry_attempt" // see attempt.go
	RetryCountMetadataKey            = "pc.retry_count"
	RetryFromMetadataKey             = "pc.retry_from"
	RetrySessionRecycledMetadataKey  = "pc.retry_session_recycled"
	RetryStateMetadataKey            = "pc.retry_state"
	RigRootMetadataKey               = "pc.rig_root"
	RootBeadIDMetadataKey            = "pc.root_bead_id"
	RootSettleFailedAtMetadataKey    = "pc.root_settle_failed_at"
	RootSettleFailedMetadataKey      = "pc.root_settle_failed"
	RootStoreRefMetadataKey          = "pc.root_store_ref"
	RouteQuarantineMetadataKey       = "pc.route_recovery_quarantined"
	RouteQuarantineReasonMetadataKey = "pc.route_recovery_quarantine_reason"
	RoutedToMetadataKey              = "pc.routed_to"
	RunTargetMetadataKey             = "pc.run_target"
	RuntimeVarsMetadataKey           = "pc.graphv2_vars.v1"
	// ScopeAbortedByMetadataKey marks an open scope body whose abort is already
	// decided but whose close is deferred because a member was still claimed
	// (in_progress) when the abort ran. The value is the bead that drove the
	// abort. The claimed member's own scope-check, kept open by the abort,
	// closes the body fail once that member settles (gastownhall/gascity#9507).
	ScopeAbortedByMetadataKey  = "pc.scope_aborted_by"
	ScopeKindMetadataKey       = "pc.scope_kind"
	ScopeNameMetadataKey       = "pc.scope_name"
	ScopeRefMetadataKey        = "pc.scope_ref"
	ScopeRoleMetadataKey       = "pc.scope_role"
	SessionAffinityMetadataKey = "pc.session_affinity"
	SessionIDMetadataKey       = "pc.session_id"
	// SessionIDCamelMetadataKey is the camelCase variant some bead writers stamp
	// alongside the snake_case SessionIDMetadataKey; both are read when resolving a
	// bead's session link.
	SessionIDCamelMetadataKey = "pc.sessionId"
	SessionNameMetadataKey    = "pc.session_name"
	// SessionNameCamelMetadataKey is the camelCase variant of SessionNameMetadataKey,
	// mirroring SessionIDCamelMetadataKey.
	SessionNameCamelMetadataKey = "pc.sessionName"
	SourceBeadIDMetadataKey     = "pc.source_bead_id"
	SourceStepSpecMetadataKey   = "pc.source_step_spec"
	SourceStoreRefMetadataKey   = "pc.source_store_ref"
	SpawnedCountMetadataKey     = "pc.spawned_count"
	SpecForMetadataKey          = "pc.spec_for"
	SpecForRefMetadataKey       = "pc.spec_for_ref"
	StderrMetadataKey           = "pc.stderr"
	StdoutMetadataKey           = "pc.stdout"
	// StepDefinedEmittedMetadataKey records, on a graph.v2 physical step bead,
	// that its execution.step_defined fact has already been emitted AND
	// acknowledged durable. The level-triggered projector restates the full
	// graph every control tick; this per-step marker is what makes that
	// restatement idempotent, so a step_defined is emitted once and a steady
	// tick restates nothing (ga-rd8le). A step still lacking the marker —
	// freshly created, or one whose emit was not acknowledged durable (a dropped
	// append, or a recorder that cannot promise durability) — is emitted and
	// marked on the next healthy tick, so every creator and recovery path
	// self-heals. The mark is written only after the emit is acknowledged, so a
	// dropped emit never marks the step and is safely re-emitted; presence alone
	// is significant, and the stamped RFC3339 value is for observability only.
	//
	// The marker is durable on the step bead, while the emitted step_defined
	// lives in the event journal, which retention can trim: with opt-in archive
	// retention (events.rotation.archive_retain_age) a long-lived run's
	// once-emitted step_defined can age out of the retained journal while this
	// marker persists, so a consumer reading only retained events may no longer
	// see it. The offline full restate ('pc events reemit-execution') is the
	// reemit path — it drives Projection.Events, which ignores this marker and
	// re-states every step, so it re-materializes any aged-out definition.
	//
	// A host crash is the second way the two can diverge: the acknowledged
	// append is not fsynced, so an OS crash can lose the JSONL line while this
	// marker — written to a separate store with its own commit durability —
	// survives. The same reemit path ('pc events reemit-execution')
	// re-materializes the lost definition.
	StepDefinedEmittedMetadataKey = "pc.step_defined_emitted"
	StepIDMetadataKey             = "pc.step_id"
	StepRefMetadataKey            = "pc.step_ref"
	StepTimeoutMetadataKey        = "pc.step_timeout"
	SyntheticKindMetadataKey      = "pc.synthetic_kind"
	SyntheticMetadataKey          = "pc.synthetic"
	TemplateMetadataKey           = "pc.template"
	TerminalMetadataKey           = "pc.terminal"
	TriggerBeadIDMetadataKey      = "pc.trigger_bead_id"
	// InfraMigratedFromMetadataKey stamps a bead the storage-class migration
	// copied into a binding with the name of the binding it came from, so a
	// resumed attempt can tell a row it wrote from content the destination
	// already owned.
	InfraMigratedFromMetadataKey   = "pc.infra_migrated_from"
	TriggerBeadStoreRefMetadataKey = "pc.trigger_bead_store_ref"
	TruncatedMetadataKey           = "pc.truncated"
	WorkBranchMetadataKey          = "pc.work_branch"
	WorkCommitMetadataKey          = "pc.work_commit"
	WorkDirMetadataKey             = "pc.work_dir"
	WorkOutcomeMetadataKey         = "pc.work_outcome"
	WorkVerificationMetadataKey    = "pc.work_verification"
	WorktreeBaseRefMetadataKey     = "pc.worktree_base_ref"
	WorktreeBaseSHAMetadataKey     = "pc.worktree_base_sha"
	WorktreeCreatorMetadataKey     = "pc.worktree_creator"
	WorktreeGenerationMetadataKey  = "pc.worktree_generation"
	WorktreeLifecycleMetadataKey   = "pc.worktree_lifecycle"
	WorktreeOwnerMetadataKey       = "pc.worktree_owner"
	WorktreeRepoMetadataKey        = "pc.worktree_repo"
	WorktreeRootMetadataKey        = "pc.worktree_root"
	WorkflowIDMetadataKey          = "pc.workflow_id"
	// WorkflowExpandedMetadataKey marks a graph.v2 workflow root that was
	// compiled with real child steps beyond the root itself. Its absence
	// distinguishes a genuinely root-only (#2763-shape) molecule, whose root
	// IS the unit of work and must remain claimable via the
	// RunTargetMetadataKey fallback, from a fully-expanded root whose real
	// children have all closed and is only waiting on workflow-finalize —
	// see hookClaimMatchesRoute/hookClaimRoute (#5900).
	WorkflowExpandedMetadataKey = "pc.workflow_expanded"
)

// Work-record metadata keys (ADR-0009). These bind a work bead to its claim
// and its outcome so observability/eval can answer "what work was done, by
// whom, with what artifact, to what end":
//
//   - WorkBranchMetadataKey ("pc.work_branch") — the git branch the claiming
//     worker is on; the durable handle from the bead to its work. Stamped at
//     claim time alongside WorkDirMetadataKey and read by the close gate.
//   - WorkOutcomeMetadataKey ("pc.work_outcome") — the typed close disposition,
//     one of "shipped" | "no-op" | "blocked" | "abandoned". Deliberately NOT
//     OutcomeMetadataKey ("pc.outcome"): that key is the control-plane step
//     result ("pass"/"fail"/"skipped") read by internal/dispatch, a disjoint
//     vocabulary that must not be overloaded.
//   - WorkCommitMetadataKey ("pc.work_commit") — the commit SHA that satisfied
//     the bead; required when the outcome is "shipped" and validated reachable
//     on WorkBranchMetadataKey by the close gate. Named in the pc.work_* family
//     (not a bare "pc.commit") to avoid collision with future commit concepts.
//   - WorkVerificationMetadataKey ("pc.work_verification") — the verification
//     record (gate result, "manual", or a link) backing a shipped outcome.
//
// The set of valid WorkOutcomeMetadataKey values and the "shipped requires a
// commit on the branch" rule live with the close gate in cmd/pc.

// FormulaVarPrefix is the dynamic key prefix under which formula-supplied
// variables are written as pc.var.<name>. The suffix is open-world (a
// user-authored variable name), so it is declared as a prefix, not enumerated.
const FormulaVarPrefix = Namespace + "var."

// IdemPrefix is the key prefix for the remote rig-create idempotency record's
// metadata (pc.idem.kind/city/request_id/digest/state/event_cursor/rig_name,
// the open-world pc.idem.result.* success fields, and pc.idem.created_dir/dolt_db
// rollback manifest). This is an internal-to-internal/api namespace whose keys
// are defined once as local constants next to their reader/writer (rigidem.go),
// so it is declared as a prefix here rather than re-enumerated in this file.
const IdemPrefix = Namespace + "idem."

// Directory keys: a deliberate non-"pc."-prefixed sibling family on bead
// metadata, declared here so the vocabulary has one home. Their read/write
// fallback semantics (canonical-then-legacy) live with their owner in
// internal/beads/contract/metadata.go, which aliases these constants. They are
// not in KnownMetadataKeys because the drift guard's key-shape rule only
// covers the pc. namespace. Note these are distinct from the pc.-prefixed
// WorkDirMetadataKey ("pc.work_dir") above.
const (
	// WorkerDirMetadataKey records the agent process working directory on
	// session beads.
	WorkerDirMetadataKey = "worker_dir"

	// ArtifactDirMetadataKey records the work artifact directory on task and
	// molecule beads.
	ArtifactDirMetadataKey = "artifact_dir"

	// LegacyWorkDirMetadataKey is the deprecated key that overloaded both
	// meanings; reads still fall back to it on session beads.
	LegacyWorkDirMetadataKey = "work_dir"
)

// Session-attribute keys: the non-"pc."-prefixed family written onto SESSION
// beads (the sibling of the directory keys above; session beads spell their
// attributes bare — "state", "session_name", "currently_processing_bead_id" —
// and those live with their owner in internal/session). Only the keys a second
// package must agree on are declared here, so the vocabulary has one home. Like
// the directory keys they are intentionally NOT in KnownMetadataKeys, whose
// drift guard only covers the pc. namespace.
const (
	// CurrentClaimBeadIDMetadataKey records, on the CLAIMING SESSION's bead, the
	// id of the work bead that session most recently claimed through
	// `pc hook --claim`. It is the durable back-channel that makes the claimed
	// step id readable from the step's own shell: PC_BEAD_ID exists only in the
	// dispatch condition-script environment (internal/convergence/condition.go),
	// and PC_TRIGGER_BEAD_ID — exported to demand-spawned pool seats as a
	// pool-level spawn marker (cmd/pc/build_desired_state.go) — is absent on
	// other seats and never drives claim selection, so without this stamp a
	// formula step cannot reliably name the bead it is running and silently
	// skips its own close. `pc hook current` reads it back.
	//
	// It is deliberately distinct from internal/session.CurrentBeadIDKey
	// ("currently_processing_bead_id"), which the session RECONCILER stamps when
	// it wakes a session with an already-assigned work bead. That key describes
	// a controller-side assignment; this one describes a claim the session made
	// for itself, and the two lanes must not clobber each other's value.
	//
	// A stale stamp is dangerous for the same reason a stale session-affinity
	// key is (see SessionAffinityMetadataKeys): a session that has released its
	// work would otherwise keep naming a bead it no longer owns, and the next
	// step to ask `pc hook current` would close somebody else's bead. Every path
	// that takes work off a session clears it.
	CurrentClaimBeadIDMetadataKey = "current_claim_bead_id"
)

// Dispatch metadata keys: a non-"pc."-prefixed family that sling writes onto
// work and source beads to wire molecules together and record the merge
// strategy. They predate the pc. namespace convention and their on-store
// strings are load-bearing (the run-chain resolver in runid.go and the graph
// dispatch readers key on them), so they are declared here — like the
// directory keys above — to give the vocabulary one home without changing any
// wire value. They are intentionally NOT in KnownMetadataKeys, whose drift
// guard only covers the pc. namespace.
const (
	// MoleculeIDMetadataKey links a poured/wisp work bead to its molecule root.
	MoleculeIDMetadataKey = "molecule_id"

	// MoleculeFailedMetadataKey marks the beads of a partially-instantiated
	// molecule as failed (value "true"). Written best-effort by
	// internal/molecule markFailed on instantiation error paths; read by
	// dispatch/sling/cmd/pc to skip or close failed roots.
	MoleculeFailedMetadataKey = "molecule_failed"

	// MergeStrategyMetadataKey records the merge strategy chosen for a slung bead.
	MergeStrategyMetadataKey = "merge_strategy"
)

// OptionMetadataPrefix is the dynamic non-"pc."-prefixed key prefix under
// which provider option choices are stored as opt_<OptionsSchema key> (e.g.
// opt_model, opt_effort) on session and work beads. The suffix is open-world
// (a pack-authored OptionsSchema key), so it is declared as a prefix, not
// enumerated — the non-pc sibling of FormulaVarPrefix. Like the directory
// keys above, it is not in KnownMetadataPrefixes because the drift guard's
// key-shape rule only covers the pc. namespace.
const OptionMetadataPrefix = "opt_"

// KnownMetadataKeys lists every engine-owned bead-metadata key this package
// declares. The guard test asserts every pc.* metadata literal used in non-test
// Go resolves to a member of this slice (or a KnownMetadataPrefixes entry).
var KnownMetadataKeys = []string{
	AttemptLogMetadataKey,
	AttemptMetadataKey,
	BondMetadataKey,
	BondVarsMetadataKey,
	BoundStepIDMetadataKey,
	BrainParentSIDMetadataKey,
	BudgetDeferredUntilMetadataKey,
	CancelRequestedMetadataKey,
	CheckInfraRetryMetadataKey,
	CheckModeMetadataKey,
	CheckPathMetadataKey,
	CheckTimeoutMetadataKey,
	CityPathMetadataKey,
	ClaimedAtMetadataKey,
	ClaimGenerationMetadataKey,
	ClosedByAttemptMetadataKey,
	ContinuationGroupMetadataKey,
	ControlEpochMetadataKey,
	ControlForMetadataKey,
	ControlQuarantineReasonMetadataKey,
	ControlQuarantinedAtMetadataKey,
	ControlQuarantinedMetadataKey,
	ControllerErrorClassMetadataKey,
	ControllerErrorMetadataKey,
	ControllerRetryableMetadataKey,
	ControllerRetryFirstSeenMetadataKey,
	ControllerRetryCountMetadataKey,
	CoordinatorOutcomeProducerDispositionMetadataKey,
	CurrentRunIDMetadataKey,
	CwdMetadataKey,
	AttachFencePendingMetadataKey,
	DeferredAssigneeMetadataKey,
	DeferredExecutionRoutedToMetadataKey,
	DeferredRoutedToMetadataKey,
	DeferredTypeMetadataKey,
	DetachedMetadataKey,
	DrainContextMetadataKey,
	DrainContinuationGroupMetadataKey,
	DrainControlIDMetadataKey,
	DrainCountMetadataKey,
	DrainFormulaMetadataKey,
	DrainIndexMetadataKey,
	DrainItemSingleLaneMetadataKey,
	DrainManifestMetadataKey,
	DrainMaxUnitsMetadataKey,
	DrainMemberAccessMetadataKey,
	DrainMemberIDMetadataKey,
	DrainMemberUnresolvedMetadataKey,
	DrainOnItemFailureMetadataKey,
	DrainParentConvoyIDMetadataKey,
	DrainStateMetadataKey,
	DrainUnitKeyMetadataKey,
	DrainUnprojectedBlockersMetadataKey,
	DurationMsMetadataKey,
	DynamicFragmentMetadataKey,
	ExclusiveDrainReservationMetadataKey,
	ExecutionRigContextMetadataKey,
	ExecutionRoutedToMetadataKey,
	ExitCodeMetadataKey,
	FailedAttemptMetadataKey,
	FailureClassMetadataKey,
	FailureOwnerMetadataKey,
	FailureReasonMetadataKey,
	FailureSubjectMetadataKey,
	FanoutModeMetadataKey,
	FanoutStateMetadataKey,
	FinalDispositionMetadataKey,
	FinalizerBeadIDMetadataKey,
	ForEachMetadataKey,
	FormulaMetadataKey,
	FormulaContractMetadataKey,
	FormulaHashMetadataKey,
	FormulaNameMetadataKey,
	FormulaSourceMetadataKey,
	GCExemptMetadataKey,
	Graphv2RootKeyMetadataKey,
	IdempotencyKeyMetadataKey,
	InputConvoyIDMetadataKey,
	InstantiatingMetadataKey,
	IterationMetadataKey,
	ItemRootKeyMetadataKey,
	KindMetadataKey,
	LastFailureClassMetadataKey,
	LastFinalizeErrorMetadataKey,
	LeaseOwnerMetadataKey,
	LogicalBeadIDMetadataKey,
	MaxAttemptsMetadataKey,
	MissingRootBeadIDMetadataKey,
	ModelMetadataKey,
	NativeStepDependenciesMetadataKey,
	NextAttemptMetadataKey,
	OnExhaustedMetadataKey,
	OnFailMetadataKey,
	OriginalKindMetadataKey,
	OutcomeBeadIDMetadataKey,
	OutcomeMetadataKey,
	OutputJSONMetadataKey,
	OutputJSONRequiredMetadataKey,
	ParentBeadIDMetadataKey,
	ParentConvoyIDMetadataKey,
	PartialFragmentMetadataKey,
	PartialRetryMetadataKey,
	PackMetadataKey,
	PackRootMetadataKey,
	PackWorkspaceMetadataKey,
	PerDispatchModelMetadataKey,
	RalphStepIDMetadataKey,
	ReasoningMetadataKey,
	RequiredArtifactMetadataKey,
	RequiredArtifactsMetadataKey,
	ReviewGateMetadataKey,
	HumanReviewStateMetadataKey,
	HumanReviewReasonMetadataKey,
	HumanReviewByMetadataKey,
	HumanReviewAtMetadataKey,
	HumanReviewFixBeadMetadataKey,
	HumanReviewGateMetadataKey,
	RetryAttemptMetadataKey,
	RetryCountMetadataKey,
	RetryFromMetadataKey,
	RetrySessionRecycledMetadataKey,
	RetryStateMetadataKey,
	RigRootMetadataKey,
	RootBeadIDMetadataKey,
	RootSettleFailedAtMetadataKey,
	RootSettleFailedMetadataKey,
	RootStoreRefMetadataKey,
	RouteQuarantineMetadataKey,
	RouteQuarantineReasonMetadataKey,
	RoutedToMetadataKey,
	RunTargetMetadataKey,
	RuntimeVarsMetadataKey,
	ScopeAbortedByMetadataKey,
	ScopeKindMetadataKey,
	ScopeNameMetadataKey,
	ScopeRefMetadataKey,
	ScopeRoleMetadataKey,
	SessionAffinityMetadataKey,
	SessionIDMetadataKey,
	SessionIDCamelMetadataKey,
	SessionNameMetadataKey,
	SessionNameCamelMetadataKey,
	SourceBeadIDMetadataKey,
	SourceStepSpecMetadataKey,
	SourceStoreRefMetadataKey,
	SpawnedCountMetadataKey,
	SpecForMetadataKey,
	SpecForRefMetadataKey,
	StderrMetadataKey,
	StdoutMetadataKey,
	StepDefinedEmittedMetadataKey,
	StepIDMetadataKey,
	StepRefMetadataKey,
	StepTimeoutMetadataKey,
	SyntheticKindMetadataKey,
	SyntheticMetadataKey,
	TemplateMetadataKey,
	TerminalMetadataKey,
	TriggerBeadIDMetadataKey,
	InfraMigratedFromMetadataKey,
	TriggerBeadStoreRefMetadataKey,
	TruncatedMetadataKey,
	WorkBranchMetadataKey,
	WorkCommitMetadataKey,
	WorkDirMetadataKey,
	WorkOutcomeMetadataKey,
	WorkVerificationMetadataKey,
	WorktreeBaseRefMetadataKey,
	WorktreeBaseSHAMetadataKey,
	WorktreeCreatorMetadataKey,
	WorktreeGenerationMetadataKey,
	WorktreeLifecycleMetadataKey,
	WorktreeOwnerMetadataKey,
	WorktreeRepoMetadataKey,
	WorktreeRootMetadataKey,
	WorkflowIDMetadataKey,
	WorkflowExpandedMetadataKey,
}

// KnownMetadataPrefixes lists declared open-world key prefixes. A literal that
// begins with one of these is considered declared even though its full key is
// not enumerable.
var KnownMetadataPrefixes = []string{
	FormulaVarPrefix,
	IdemPrefix,
}

// SessionAffinityMetadataKeys are the metadata keys that pin a work bead to a
// particular live session through continuation-group routing. They must be
// cleared together whenever work is rerouted off its original session without a
// preserved assignee (retry-to-pool, reopen-source, orphan/closed/retired-session
// release); otherwise a later claim re-vacuums the bead onto an unrelated
// session via the stale group. Both cmd/pc and internal/dispatch consume this
// single list so a new affinity key cannot silently fix one clear path while
// leaving another stale.
//
// Of these keys, ContinuationGroupMetadataKey is the active routing vector: the
// hook claim path reads it to vacuum open, unassigned sibling work onto the
// claiming session. SessionAffinityMetadataKey is currently an advisory marker —
// it is written (e.g. internal/dispatch/drain.go) but no Go routing path reads
// it yet, so it is cleared alongside the group for hygiene and future-proofing
// rather than because it gates routing today.
var SessionAffinityMetadataKeys = []string{
	SessionAffinityMetadataKey,
	ContinuationGroupMetadataKey,
}
