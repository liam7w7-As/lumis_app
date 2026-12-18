import { useRef, type ButtonHTMLAttributes, type TouchEvent } from "react";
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
  onClick,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { onSwipe(open: boolean): void }) {
  const start = useRef<{ x: number; y: number } | null>(null),
    swiped = useRef(0);
  const begin = (event: TouchEvent<HTMLButtonElement>) => {
    const point = event.touches[0];
    start.current = point ? { x: point.clientX, y: point.clientY } : null;
  };
  const end = (event: TouchEvent<HTMLButtonElement>) => {
    const point = event.changedTouches[0],
      origin = start.current;
    start.current = null;
    if (!point || !origin) return;
    const direction = swipeDirection(
      point.clientX - origin.x,
      point.clientY - origin.y,
    );
    if (direction) {
      swiped.current = Date.now();
      onSwipe(direction === "open");
    }
  };
  return (
    <button
      {...props}
      onTouchStart={begin}
      onTouchEnd={end}
      onClick={(event) => {
        if (Date.now() - swiped.current < 500) return;
        onClick?.(event);
      }}
    />
  );
}
