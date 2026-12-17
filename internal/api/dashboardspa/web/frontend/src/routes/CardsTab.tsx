import { useSearchParams } from 'react-router-dom';
import { RequestsBoard } from '../requests/RequestsBoard';
import { BeadsPage } from './Beads';

/**
 * The cards tab: by request (what is stuck, where, why — and the road it took)
 * by default; the kanban of single cards stays one link away (?view=board).
 */
export function CardsTab() {
  const [searchParams] = useSearchParams();
  return searchParams.get('view') === 'board' ? <BeadsPage /> : <RequestsBoard />;
}
