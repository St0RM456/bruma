import { useRef } from 'react';
import { Grip } from 'lucide-react';
import { useT } from '../i18n.js';

export default function ResizeHandle() {
  const t = useT();
  const origin = useRef(null);
  return <div className="resize-handle" role="separator" aria-label={t.resize} aria-orientation="horizontal"
    title={t.resizeTitle} tabIndex={0}
    onKeyDown={(event) => {
      const steps = { ArrowRight: [20, 0], ArrowLeft: [-20, 0], ArrowDown: [0, 20], ArrowUp: [0, -20] };
      if (!steps[event.key]) return;
      event.preventDefault();
      const [x, y] = steps[event.key];
      window.bruma.resize({ width: innerWidth + x, height: innerHeight + y });
    }}
    onPointerDown={(event) => {
      origin.current = { x: event.screenX, y: event.screenY, width: innerWidth, height: innerHeight };
      event.currentTarget.setPointerCapture(event.pointerId);
    }} onPointerMove={(event) => {
      if (!origin.current) return;
      const start = origin.current;
      window.bruma.resize({ width: start.width + event.screenX - start.x, height: start.height + event.screenY - start.y });
    }} onPointerUp={(event) => { origin.current = null; event.currentTarget.releasePointerCapture(event.pointerId); }}
    onLostPointerCapture={() => { origin.current = null; }}>
    <Grip size={13} strokeWidth={1.5} />
  </div>;
}
