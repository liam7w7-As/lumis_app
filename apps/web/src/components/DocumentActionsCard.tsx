import { useRef, type CSSProperties, type ReactNode } from 'react';
import { Icon } from './Icon';
import { SwipeButton } from './SwipeButton';

export function DocumentActionsCard({ id, label, open, order, onOpenChange, onOpen, actions, children }: {
  id: string; label: string; open: boolean; order: number;
  onOpenChange(open: boolean): void; onOpen(): void; actions: ReactNode; children: ReactNode;
}) {
  const front = useRef<HTMLDivElement>(null), rail = useRef<HTMLDivElement>(null);
  const origin = useRef<{ offset: number; width: number } | null>(null);
  const drag = (distance: number | null) => {
    const element = front.current;
    if (!element) return;
    if (distance === null) {
      origin.current = null;
      element.removeAttribute('data-dragging');
      element.style.removeProperty('--card-offset');
      return;
    }
    if (!origin.current) {
      const width = rail.current?.getBoundingClientRect().width ?? 230;
      origin.current = { offset: open ? -width : 0, width };
      element.setAttribute('data-dragging', 'true');
    }
    const value = origin.current.offset + distance;
    const offset = value > 0 ? Math.min(18, value * .15) : value < -origin.current.width ? -origin.current.width + Math.max(-18, (value + origin.current.width) * .15) : value;
    element.style.setProperty('--card-offset', `${offset}px`);
  };
  return <article className="document-card" data-open={open} data-document-card={id} style={{ '--card-delay': `${Math.min(order, 7) * 35}ms` } as CSSProperties} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); onOpenChange(false); front.current?.querySelector<HTMLButtonElement>('.document-menu')?.focus({ preventScroll: true }); }
  }}>
    <div ref={rail} className="document-action-rail" id={'actions-' + id} role="group" aria-label={'Acciones de ' + label} aria-hidden={!open} inert={!open}>{actions}</div>
    <div ref={front} className="document-card-front">
      <SwipeButton className="document-card-main" onSwipeMove={drag} onSwipe={onOpenChange} onClick={() => open ? onOpenChange(false) : onOpen()}>{children}</SwipeButton>
      <button type="button" className="document-menu" aria-label={'Acciones de ' + label} aria-expanded={open} aria-controls={'actions-' + id} onClick={() => onOpenChange(!open)}><Icon name={open ? 'close' : 'more'} /><span>{open ? 'Cerrar' : 'Acciones'}</span></button>
    </div>
  </article>;
}
