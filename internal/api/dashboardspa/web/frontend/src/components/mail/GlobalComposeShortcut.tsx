import { Suspense, lazy, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useReadOnly } from '../../contexts/ReadOnlyContext';
import { useViewingAs } from '../../contexts/ViewingAsContext';
import { isComposeShortcut } from './composeShortcut';

const ComposeModal = lazy(() =>
  import('./ComposeModal').then((m) => ({ default: m.ComposeModal })),
);

/** 메일 탭 주소 — 그 탭은 자기 새 메일 창(전달 포함)과 C 단축키를 따로 가진다. */
const MAIL_PATH = '/mail';

/**
 * 메일 탭 밖(카드·실행·담당 등 다른 탭)에서도 C로 새 메일 창을 연다(ca-nk2jx).
 * 보던 화면은 그대로 두고 그 위에 새 메일 창만 띄운다 — 보내거나 닫으면 원래 화면으로 돌아온다.
 * 메일 탭에서는 메일 화면이 같은 단축키를 맡으므로 여기서는 아무것도 하지 않는다.
 */
export function GlobalComposeShortcut() {
  const { pathname } = useLocation();
  const readOnly = useReadOnly();
  const { viewingAs } = useViewingAs();
  const onMail = pathname === MAIL_PATH || pathname.startsWith(`${MAIL_PATH}/`);
  const disabled = onMail || readOnly || !viewingAs.isOperator;
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (open || disabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isComposeShortcut(e)) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, disabled]);

  // 메일 탭으로 옮겨 가면 그 탭의 창에 맡긴다(두 창이 겹치지 않게).
  useEffect(() => {
    if (onMail) setOpen(false);
  }, [onMail]);

  // 연 적이 없으면 창 코드를 읽지도 않는다(다른 탭 첫 화면을 무겁게 하지 않게).
  if (!open) return null;
  return (
    <Suspense fallback={null}>
      <ComposeModal open onClose={() => setOpen(false)} onSent={() => setOpen(false)} />
    </Suspense>
  );
}
