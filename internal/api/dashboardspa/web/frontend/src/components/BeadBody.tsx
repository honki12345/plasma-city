import type { SupervisorBead } from '../supervisor/beadReads';
import { formatDateTime } from '../lib/format';
import { BEADS } from '../lib/ko/beads';
import { beadStatusLabel } from '../lib/ko/common';
import { Field } from './Field';
import { beadStatusTone, StatusBadge } from './StatusBadge';

// The read-only body of a single bead: kind banner, status grid, template
// origin, labels, description. Extracted from BeadDetailModal so the Beads
// board detail rail (plasmacity-dashboard-6frc) renders identical detail
// without the Modal chrome. The modal and the rail are the two callers.

// Gc has three bead shapes the body needs to distinguish, all clarified
// by the mayor (and not by the wire shape, which calls every one "task"):
//
//   1. Formula template: metadata['pc.kind'] === 'run'. NOT actionable
//      work — it's the recipe every wisp is instantiated from.
//      `status=in_progress` is the pc-system convention for "this template
//      is live and available". `pc.source_bead_id` is the historical
//      authoring origin, NOT the work this bead tracks. `pc.run_target`
//      may be stale. Leave it alone. It's plumbing.
//
//   2. Wisp / molecule instance: issue_type === 'molecule'. A single run
//      of a formula. Description usually empty.
//
//   3. Regular work bead: everything else.
interface RunMeta {
  kind?: string;
  originBeadId?: string;
  formulaContract?: string;
  runTarget?: string;
}

function readRunMeta(bead: SupervisorBead): RunMeta {
  // Supervisor Bead metadata is Record<string, string> per OpenAPI, so values are
  // guaranteed strings. Truthy check on the key suffices.
  const md = bead.metadata;
  if (!md) return {};
  const runMeta: RunMeta = {};
  if (md['pc.kind']) runMeta.kind = md['pc.kind'];
  if (md['pc.source_bead_id']) runMeta.originBeadId = md['pc.source_bead_id'];
  if (md['pc.formula_contract']) {
    runMeta.formulaContract = md['pc.formula_contract'];
  }
  if (md['pc.run_target']) runMeta.runTarget = md['pc.run_target'];
  else if (md['pc.routed_to']) runMeta.runTarget = md['pc.routed_to'];
  return runMeta;
}

type BeadKind = 'template' | 'wisp' | 'work';

function classifyBead(bead: SupervisorBead, wf: RunMeta): BeadKind {
  if (wf.kind === 'run') return 'template';
  if (bead.issue_type === 'molecule') return 'wisp';
  return 'work';
}

export function BeadBody({ bead }: { bead: SupervisorBead }) {
  const wf = readRunMeta(bead);
  const kind = classifyBead(bead, wf);

  return (
    <div className="space-y-8">
      {kind === 'template' && (
        <section>
          <h3 className="text-label uppercase tracking-wider text-fg-faint mb-3">
            {BEADS.formulaTemplate}
          </h3>
          <p className="text-body text-fg-muted max-w-prose">
            {BEADS.templateIntro1}{' '}
            {bead.ref ? (
              <code className="text-fg-muted">{bead.ref}</code>
            ) : (
              BEADS.templateIntroFallback
            )}{' '}
            {BEADS.templateIntro2} <span className="text-fg-muted">in_progress</span>
            {BEADS.templateIntro3}
          </p>
        </section>
      )}

      {kind === 'wisp' && (
        <section>
          <h3 className="text-label uppercase tracking-wider text-fg-faint mb-3">
            {BEADS.formulaInstance}
          </h3>
          <p className="text-body text-fg-muted max-w-prose">
            {bead.title ? (
              <code className="text-fg-muted">{bead.title}</code>
            ) : (
              BEADS.instanceIntroFallback
            )}{' '}
            {BEADS.instanceIntroSuffix}
          </p>
        </section>
      )}

      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-8 gap-y-5">
        <Field label={BEADS.status}>
          <StatusBadge tone={beadStatusTone(bead.status)} label={beadStatusLabel(bead.status)} />
        </Field>
        <Field label={BEADS.type}>{bead.issue_type}</Field>
        <Field label={BEADS.assignee}>{bead.assignee || '·'}</Field>
        <Field label={BEADS.created}>
          <span className="tnum">{formatDateTime(bead.created_at)}</span>
        </Field>
      </dl>

      {kind === 'template' && (wf.formulaContract || wf.originBeadId || wf.runTarget) && (
        <section>
          <h3 className="text-label uppercase tracking-wider text-fg-faint mb-3">
            {BEADS.templateOrigin}
          </h3>
          <p className="text-body text-fg-muted max-w-prose mb-4">{BEADS.templateOriginNote}</p>
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-8 gap-y-3">
            {wf.formulaContract && (
              <Field label={BEADS.contract}>
                <code className="text-fg-muted">{wf.formulaContract}</code>
              </Field>
            )}
            {bead.ref && (
              <Field label={BEADS.ref}>
                <code className="text-fg-muted">{bead.ref}</code>
              </Field>
            )}
            {wf.originBeadId && (
              <Field label={BEADS.originBead}>
                <code className="text-fg-muted">{wf.originBeadId}</code>
              </Field>
            )}
            {wf.runTarget && (
              <Field label={BEADS.originTarget}>
                <span className="text-fg-muted truncate" title={wf.runTarget}>
                  {wf.runTarget}
                </span>
              </Field>
            )}
          </dl>
        </section>
      )}

      {Array.isArray(bead.labels) && bead.labels.length > 0 && (
        <section>
          <h3 className="text-label uppercase tracking-wider text-fg-faint mb-3">{BEADS.labels}</h3>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {bead.labels.map((l) => (
              <span key={l} className="text-label uppercase tracking-wider text-fg-muted">
                {l}
              </span>
            ))}
          </div>
        </section>
      )}

      <section>
        <h3 className="text-label uppercase tracking-wider text-fg-faint mb-3">
          {kind === 'template' ? BEADS.recipe : BEADS.description}
        </h3>
        {bead.description && bead.description.length > 0 ? (
          <pre className="text-body whitespace-pre-wrap leading-relaxed text-fg font-sans">
            {bead.description}
          </pre>
        ) : (
          <p className="text-body text-fg-muted italic">{BEADS.noDescription}</p>
        )}
      </section>
    </div>
  );
}
