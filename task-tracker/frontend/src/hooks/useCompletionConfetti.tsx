import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { Status } from '../api';
import './completion-confetti.css';

type Point = { x: number; y: number };
const count = 24;
const lifetimeMs = 1100;
const pieces = Array.from({ length: count }, (_, i) => {
  const angle = (i / (count - 1) - .5) * 2.65;
  const reach = 88 + (i % 5) * 12;
  return {
    '--drift': `${Math.sin(angle) * reach}px`,
    '--rise': `${-Math.cos(angle) * reach}px`,
    '--fall': `${28 + (i % 6) * 11}px`,
    '--tilt': `${i * 17}deg`,
    '--turn': `${i % 2 ? 155 : -195}deg`,
    '--duration': `${780 + (i % 7) * 42}ms`,
    '--delay': `${(i % 4) * 12}ms`,
  } as CSSProperties;
});

export function useCompletionConfetti(statuses: Status[]) {
  const [burst, setBurst] = useState<(Point & { sequence: number }) | null>(null);
  useEffect(() => {
    if (!burst) return;
    const timer = window.setTimeout(() => setBurst(null), lifetimeMs);
    return () => window.clearTimeout(timer);
  }, [burst]);

  function celebrate(previous: string[], saved: string, anchor: HTMLElement, point?: Point) {
    const completed = statuses.some(status => status.id === saved && status.category === 'COMPLETED');
    const wasUnfinished = statuses.some(status => status.category !== 'COMPLETED' && previous.includes(status.id));
    if (!completed || !wasUnfinished || !anchor.isConnected || anchor.closest('[inert], [hidden]') ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const rect = anchor.getBoundingClientRect();
    const x = point?.x ?? rect.left + rect.width / 2;
    const y = point?.y ?? rect.top + Math.min(rect.height / 2, 36);
    setBurst(last => ({
      x: Math.max(25, Math.min(window.innerWidth - 25, x)),
      y: Math.max(55, Math.min(window.innerHeight - 15, y)),
      sequence: (last?.sequence ?? 0) + 1,
    }));
  }

  const confetti = burst && createPortal(
    <div key={burst.sequence} className="completion-confetti" aria-hidden="true">
      <div className="confetti-origin" style={{ left: burst.x, top: burst.y }}>
        {pieces.map((style, i) => <i key={i} style={style}><b /></i>)}
      </div>
    </div>, document.body);
  return { celebrate, confetti };
}
