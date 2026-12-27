import { memo, useEffect, useMemo, useRef } from 'react';
import type { LiveBall } from '../../types/match';
import {
  formatDeliveryChip,
  getDeliveryAriaLabel,
  getDeliveryBadgeClasses,
} from '../../utils/deliveryDisplay';

interface RecentDeliveriesProps {
  balls: LiveBall[];
}

export const RecentDeliveries = memo(function RecentDeliveries({ balls }: RecentDeliveriesProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const overGroups = useMemo(() => {
    const windowBalls = balls.slice(0, 18).reverse();
    const groups: Array<{ key: string; over: number; innings: number; items: LiveBall[] }> = [];
    for (const ball of windowBalls) {
      const key = `${ball.cycle}-${ball.innings}-${ball.over}`;
      const last = groups[groups.length - 1];
      if (last && last.key === key) {
        last.items.push(ball);
      } else {
        groups.push({ key, over: ball.over, innings: ball.innings, items: [ball] });
      }
    }
    return groups;
  }, [balls]);

  // Keep the latest deliveries scrolled into view on narrow mobile screens and resizes.
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const scrollToEnd = () => {
      el.scrollLeft = el.scrollWidth;
    };
    scrollToEnd();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(scrollToEnd);
    ro.observe(el);
    return () => ro.disconnect();
  }, [overGroups]);

  return (
    <div
      aria-label="Recent deliveries"
      className="flex items-center gap-2.5 rounded-2xl border border-[#26364D] bg-[#0F192B] px-3.5 py-2.5"
    >
      <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
        Recent
      </span>
      <div
        ref={scrollContainerRef}
        className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto no-scrollbar"
      >
        {overGroups.length === 0 ? (
          <span className="text-xs text-[#94A3B8]">Waiting for deliveries…</span>
        ) : (
          overGroups.map((group, idx) => (
            <div key={group.key} className="flex shrink-0 items-center gap-1.5">
              {idx > 0 && <span className="mx-1 h-5 w-px bg-[#26364D]" aria-hidden="true" />}
              <span className="text-[10px] font-semibold tabular-nums text-[#64748B]">
                Ov {group.over}
              </span>
              {group.items.map((ball) => (
                <span
                  key={ball.seq}
                  aria-label={getDeliveryAriaLabel(ball)}
                  title={`Over ${ball.over}.${ball.ballInOver} · ${ball.strikerName}`}
                  className={`inline-flex h-7 min-w-[1.75rem] items-center justify-center rounded-md border px-1.5 text-[11px] font-bold tabular-nums ${getDeliveryBadgeClasses(ball)}`}
                >
                  {formatDeliveryChip(ball)}
                </span>
              ))}
            </div>
          ))
        )}
      </div>
    </div>
  );
});
