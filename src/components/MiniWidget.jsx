import { GripHorizontal } from 'lucide-react';
import PostItFace from './PostItFace.jsx';
import { useT } from '../i18n.js';

export default function MiniWidget({ pending, onExpand }) {
  const t = useT();
  return <div className="mini-widget drag-region">
    <div className="mini-grip drag-region" title={t.miniDrag}><GripHorizontal size={24} strokeWidth={2.5} /></div>
    <button type="button" className="mini-open" onClick={onExpand} aria-label={t.openAgenda} title={t.openBruma}>
      <PostItFace />
      {pending > 0 && <span className="mini-badge" aria-label={t.pendingTasks(pending)}>{pending > 9 ? '9+' : pending}</span>}
    </button>
    <span className="paper-fold" aria-hidden="true" />
  </div>;
}
