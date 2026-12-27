import { Sparkles } from 'lucide-react';
import type { InningsSummaryItem } from '../../types/match';

interface InningsSummaryCardProps {
  summaries: InningsSummaryItem[];
}

export function InningsSummaryCard({ summaries }: InningsSummaryCardProps) {
  if (summaries.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="innings-summary-heading"
      className="space-y-3 rounded-2xl border border-[#26364D] bg-[#152238] p-4 sm:p-5"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-[#20D995]" aria-hidden="true" />
          <h2
            id="innings-summary-heading"
            className="text-sm font-bold text-[#F8FAFC] sm:text-base"
          >
            Innings Summary
          </h2>
        </div>
        <span className="text-[11px] font-medium text-[#94A3B8]">
          {summaries.length} recap{summaries.length === 1 ? '' : 's'}
        </span>
      </div>

      <div className="space-y-3">
        {summaries.map((item) => (
          <article
            key={item.id}
            className="rounded-xl border border-[#26364D] bg-[#0F192B] p-3.5 sm:p-4"
          >
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wide text-[#38BDF8]">
                  Innings {item.inningsNumber}
                  {item.cycle ? ` • Cycle ${item.cycle}` : ''}
                </span>
                {item.finalScore && (
                  <span className="tabular-nums rounded-md bg-[#152238] px-2 py-0.5 text-xs font-bold text-[#F8FAFC]">
                    {item.finalScore}
                    {item.overs ? ` (${item.overs} ov)` : ''}
                  </span>
                )}
              </div>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                  item.isFallback
                    ? 'border-[#FBBF24]/40 bg-[#FBBF24]/10 text-[#FBBF24]'
                    : 'border-[#20D995]/40 bg-[#20D995]/10 text-[#20D995]'
                }`}
              >
                {item.isFallback ? 'Stats Recap' : 'AI Recap'}
              </span>
            </div>

            <p className="text-xs leading-relaxed text-[#E2E8F0] sm:text-sm">{item.summary}</p>

            {item.highlights.length > 0 && (
              <ul className="mt-3 space-y-1.5 border-t border-[#26364D]/70 pt-2.5">
                {item.highlights.slice(0, 3).map((highlight, idx) => (
                  <li
                    key={`${item.id}-h-${idx}`}
                    className="flex items-start gap-2 text-xs text-[#94A3B8]"
                  >
                    <span
                      className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#20D995]"
                      aria-hidden="true"
                    />
                    <span>{highlight}</span>
                  </li>
                ))}
              </ul>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
