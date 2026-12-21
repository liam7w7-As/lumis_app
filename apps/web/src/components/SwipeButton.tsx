import { useRef, type ButtonHTMLAttributes, type PointerEvent } from "react";
export function swipeDirection(
  dx: number,
  dy: number,
): "open" | "close" | null {
  return Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2
    ? dx < 0
      ? "open"
      : "close"
    : null;
}
/** Only horizontal intent opens actions; vertical scrolling and pinch zoom remain native. */
export function SwipeButton({
  onSwipe,
  onSwipeMove,
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { onSwipe(open: boolean): void; onSwipeMove?(distance: number | null): void }) {
  const start = useRef<{ x: number; y: number; id: number; horizontal: boolean } | null>(null),
    swiped = useRef(false);
  const begin = (event: PointerEvent<HTMLButtonElement>) => {
    if (props.disabled || !event.isPrimary || event.button !== 0) return;
    swiped.current = false;
    start.current = { x: event.clientX, y: event.clientY, id: event.pointerId, horizontal: false };
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const origin = start.current;
    if (!origin || origin.id !== event.pointerId) return;
    const dx = event.clientX - origin.x, dy = event.clientY - origin.y;
    if (!origin.horizontal && Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { start.current = null; swiped.current = true; onSwipeMove?.(null); return; }
    if (!origin.horizontal && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.7) {
      origin.horizontal = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (origin.horizontal) { event.preventDefault(); swiped.current = true; onSwipeMove?.(dx); }
  };
  const end = (event: PointerEvent<HTMLButtonElement>) => {
    const origin = start.current;
    start.current = null;
    onSwipeMove?.(null);
    if (!origin || origin.id !== event.pointerId) return;
    if (origin.horizontal) swiped.current = true;
    const direction = swipeDirection(event.clientX - origin.x, event.clientY - origin.y);
    if (direction) {
      swiped.current = true;
      onSwipe(direction === "open");
    }
  };
  return (
    <button
      {...props}
      onPointerDown={begin}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={() => { start.current = null; onSwipeMove?.(null); }}
      onLostPointerCapture={() => { start.current = null; onSwipeMove?.(null); }}
      onClick={(event) => {
        if (swiped.current && event.detail !== 0) { swiped.current = false; return; }
        swiped.current = false;
        onClick?.(event);
      }}
    />
  );
}
