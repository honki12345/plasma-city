import { useCallback, useEffect, useState } from 'react';
import { api, formatApiError, type EvidenceItem } from '../../api/client';
import { getActiveCity } from '../../api/cityBase';
import { READ_ONLY_CONTROL_TITLE, useReadOnly } from '../../contexts/ReadOnlyContext';
import { useOperatorConfig } from '../../contexts/OperatorConfigContext';
import { reviewSupervisorGate } from '../../supervisor/beadWrites';
import type { SupervisorBead } from '../../supervisor/beadReads';
import { supervisorApi } from '../../supervisor/client';
import type { BeadComment } from 'gas-city-dashboard-shared/pc-supervisor';
import { Button } from '../Button';

// The human review surface of a card (plasma-city dashboard): what the
// verifier left — report, before/after screenshots, interaction video — the
// PR link (external_ref), and on a human gate the 「승인」 / 「수정 요청」
// decision. Evidence comes from the BFF (card folder .pc/cards/<id>/ or
// evidence.* card values); the decision goes to POST /bead/{id}/review.

/** A human gate: await_type=human, or a formula gate compiled before await_type was stored. */
export function isHumanGate(bead: SupervisorBead): boolean {
  if (bead.issue_type !== 'gate') return false;
  const awaitType = bead.await_type;
  if (awaitType !== undefined && awaitType.length > 0) return awaitType === 'human';
  return bead.title.startsWith('Gate: human');
}

function safeHttpUrl(value: string | undefined): string | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function prLabel(url: string): string {
  const m = /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url);
  return m ? `${m[1]} #${m[2]}` : url;
}

const REVIEW_LABEL: Record<string, string> = {
  approved: '승인됨',
  changes_requested: '수정 요청됨',
};

interface BeadReviewPanelProps {
  bead: SupervisorBead;
  /** Called after a decision lands so the caller can refetch. */
  onDecided?: () => void;
}

export function BeadReviewPanel({ bead, onDecided }: BeadReviewPanelProps) {
  const readOnly = useReadOnly();
  const operator = useOperatorConfig();
  const city = getActiveCity();
  const [evidence, setEvidence] = useState<EvidenceItem[] | null>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [comments, setComments] = useState<BeadComment[]>([]);
  const [mode, setMode] = useState<'idle' | 'reject'>('idle');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [decided, setDecided] = useState<string | null>(null);

  const gate = isHumanGate(bead);
  const prUrl = safeHttpUrl(bead.external_ref);
  const reviewState = decided ?? bead.metadata?.['pc.review.state'] ?? null;
  const reviewReason = bead.metadata?.['pc.review.reason'];
  // After 「승인」 the prop still says open until the caller refetches.
  const gateOpen = bead.status !== 'closed' && decided !== 'approved';

  const load = useCallback(async () => {
    try {
      const list = await api.beadEvidence(bead.id);
      setEvidence(list.items);
      setEvidenceError(null);
    } catch (err) {
      setEvidence([]);
      setEvidenceError(formatApiError(err, '증빙을 불러오지 못했습니다'));
    }
    if (city !== null) {
      try {
        const res = await supervisorApi().beadComments(city, bead.id);
        setComments(res.comments ?? []);
      } catch {
        setComments([]);
      }
    }
  }, [bead.id, city]);

  useEffect(() => {
    setMode('idle');
    setReason('');
    setMessage(null);
    setDecided(null);
    void load();
  }, [load]);

  const decide = async (decision: 'approve' | 'request_changes') => {
    if (readOnly || busy) return;
    if (decision === 'request_changes' && reason.trim().length === 0) {
      setMessage({ tone: 'error', text: '수정 요청 사유를 적어 주세요.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await reviewSupervisorGate(bead.id, {
        decision,
        author: operator.operatorAlias,
        ...(decision === 'request_changes' ? { reason } : {}),
      });
      setDecided(res.status);
      setMode('idle');
      setMessage({
        tone: 'ok',
        text:
          decision === 'approve'
            ? `승인했습니다. 관문 ${bead.id}를 닫았습니다.`
            : `수정 요청을 남겼습니다. ${res.fix_bead ?? ''} 단계로 돌려보냈습니다.`,
      });
      await load();
      onDecided?.();
    } catch (err) {
      setMessage({ tone: 'error', text: formatApiError(err, '처리하지 못했습니다') });
    } finally {
      setBusy(false);
    }
  };

  const images = (evidence ?? []).filter((i) => i.kind === 'image');
  const videos = (evidence ?? []).filter((i) => i.kind === 'video');
  const reports = (evidence ?? []).filter((i) => i.kind === 'report');
  const hasAnything =
    prUrl !== null || (evidence !== null && evidence.length > 0) || gate || comments.length > 0;
  if (!hasAnything && evidenceError === null) return null;

  return (
    <section className="space-y-5" aria-label="검증 결과">
      <h3 className="text-label uppercase tracking-wider text-fg-faint">검증 결과</h3>

      {prUrl !== null && (
        <p className="text-body">
          <span className="text-fg-muted">PR </span>
          <a
            href={prUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent underline underline-offset-2"
          >
            {prLabel(prUrl)}
          </a>
        </p>
      )}

      {evidence === null ? (
        <p className="text-fg-muted italic">증빙을 불러오는 중.</p>
      ) : evidence.length === 0 ? (
        <p className="text-body text-fg-muted italic">
          {evidenceError ?? 'verifier가 남긴 보고서·사진·영상이 없습니다.'}
        </p>
      ) : null}

      {reports.map((r) => (
        <div key={r.id} className="space-y-1.5">
          <p className="text-label uppercase tracking-wider text-fg-muted">
            보고서 · {r.name}
            {r.bead !== bead.id ? ` (카드 ${r.bead})` : ''}
          </p>
          <pre className="max-h-72 overflow-auto rounded-sm border border-rule p-3 text-body whitespace-pre-wrap font-sans">
            {r.text ?? ''}
            {r.truncated ? '\n…(잘림)' : ''}
          </pre>
        </div>
      ))}

      {images.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          {images.map((img) => (
            <figure key={img.id} className="space-y-1">
              <a href={img.url} target="_blank" rel="noopener noreferrer">
                <img
                  src={img.url}
                  alt={img.name}
                  loading="lazy"
                  className="w-full rounded-sm border border-rule"
                />
              </a>
              <figcaption className="text-label text-fg-muted">{img.name}</figcaption>
            </figure>
          ))}
        </div>
      )}

      {videos.map((v) => (
        <figure key={v.id} className="space-y-1">
          <video
            src={v.url}
            controls
            playsInline
            preload="metadata"
            className="w-full rounded-sm border border-rule"
          />
          <figcaption className="text-label text-fg-muted">{v.name}</figcaption>
        </figure>
      ))}

      {comments.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-label uppercase tracking-wider text-fg-muted">댓글</p>
          <ul className="space-y-1.5">
            {comments.map((c) => (
              <li key={c.id} className="text-body whitespace-pre-wrap">
                <span className="text-fg-muted">{c.author ?? '—'}: </span>
                {c.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      {gate && (
        <div className="space-y-3 rounded-sm border border-rule p-4">
          <p className="text-body">
            사람 관문입니다.
            {reviewState !== null && (
              <span className="ml-2 text-fg-muted">
                상태: {REVIEW_LABEL[reviewState] ?? reviewState}
                {reviewState === 'changes_requested' && reviewReason ? ` — ${reviewReason}` : ''}
              </span>
            )}
          </p>
          {message !== null && (
            <p
              role={message.tone === 'error' ? 'alert' : 'status'}
              className={message.tone === 'error' ? 'text-accent' : 'text-fg'}
            >
              {message.text}
            </p>
          )}
          {gateOpen && mode === 'idle' && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                tone="accent"
                title={readOnly ? READ_ONLY_CONTROL_TITLE : undefined}
                disabled={readOnly || busy}
                onClick={() => void decide('approve')}
              >
                승인
              </Button>
              <Button
                type="button"
                title={readOnly ? READ_ONLY_CONTROL_TITLE : undefined}
                disabled={readOnly || busy}
                onClick={() => setMode('reject')}
              >
                수정 요청
              </Button>
            </div>
          )}
          {gateOpen && mode === 'reject' && (
            <form
              className="space-y-2"
              onSubmit={(event) => {
                event.preventDefault();
                void decide('request_changes');
              }}
            >
              <label className="block space-y-1.5">
                <span className="text-label uppercase tracking-wider text-fg-muted">
                  수정 요청 사유
                </span>
                <textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  rows={3}
                  className="w-full rounded-sm border border-rule bg-transparent px-3 py-2 text-body text-fg focus-mark"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="submit"
                  tone="accent"
                  disabled={readOnly || busy || reason.trim().length === 0}
                >
                  수정 요청 보내기
                </Button>
                <Button
                  type="button"
                  tone="quiet"
                  disabled={busy}
                  onClick={() => {
                    setMode('idle');
                    setReason('');
                  }}
                >
                  취소
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
