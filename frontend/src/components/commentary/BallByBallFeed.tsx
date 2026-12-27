import { memo, useMemo } from 'react';
import { MessageSquareText } from 'lucide-react';
import type { LiveBall } from '../../types/match';
import {
  formatDeliveryChip,
  getDeliveryAriaLabel,
  getDeliveryBadgeClasses,
} from '../../utils/deliveryDisplay';

function describeOutcome(ball: LiveBall): string {
  if (ball.isWicket) {
    const how = ball.dismissalType ? ball.dismissalType.replace('_', ' ').toLowerCase() : 'out';
    return `WICKET (${how})`;
  }
  if (ball.extraType === 'WIDE') return `Wide (+${ball.extraRuns})`;
  if (ball.extraType === 'NO_BALL') {
    return ball.runsOffBat > 0
      ? `No-ball (+${ball.extraRuns}, ${ball.runsOffBat} off bat)`
      : `No-ball (+${ball.extraRuns})`;
  }
  if (ball.isBoundarySix) return 'SIX';
  if (ball.isBoundaryFour) return 'FOUR';
  if (ball.totalRuns === 0) return 'Dot ball';
  return `${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'}`;
}

const BallRow = memo(function BallRow({ ball }: { ball: LiveBall }) {
  const accentRow = ball.isWicket
    ? 'border-l-2 border-l-[#EF4444] bg-[#EF4444]/5'
    : ball.isBoundarySix
      ? 'border-l-2 border-l-[#A78BFA] bg-[#A78BFA]/5'
      : ball.isBoundaryFour
        ? 'border-l-2 border-l-[#22C55E]/90 bg-[#22C55E]/5'
        : 'border-l-2 border-l-transparent';

  return (
    <li className={`flex items-start justify-between gap-3 px-3 py-3 transition-colors sm:px-4 ${accentRow}`}>
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
          <span className="text-[11px] font-semibold tabular-nums text-[#94A3B8]">
            {ball.over}.{ball.ballInOver}
          </span>
          <span
            aria-label={getDeliveryAriaLabel(ball)}
            className={`inline-flex h-7 min-w-[1.9rem] items-center justify-center rounded-md border px-1.5 text-[11px] font-bold tabular-nums ${getDeliveryBadgeClasses(ball)}`}
          >
            {formatDeliveryChip(ball)}
          </span>
        </div>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="text-xs font-bold text-[#F8FAFC] sm:text-sm">
              {ball.bowlerName} to {ball.strikerName}
            </span>
            <span className="text-[11px] font-semibold text-[#94A3B8]">
              · {describeOutcome(ball)}
            </span>
          </div>

          {ball.commentary ? (
            <p className="text-xs leading-relaxed text-[#CBD5E1] sm:text-sm">
              {ball.commentary}
              {ball.commentarySource === 'ollama' && (
                <span className="ml-2 inline-block rounded border border-[#20D995]/30 bg-[#20D995]/10 px-1.5 py-0.5 align-middle text-[10px] font-semibold uppercase tracking-wide text-[#20D995]">
                  AI
                </span>
              )}
            </p>
          ) : (
            <p className="text-[11px] italic text-[#64748B]" aria-label="Generating commentary">
              Commentary pending…
            </p>
          )}
        </div>
      </div>

      <span className="shrink-0 pt-0.5 text-xs font-semibold tabular-nums text-[#94A3B8]">
        {ball.scoreAfterBall}
      </span>
    </li>
  );
});

interface FeedItem {
  kind: 'ball' | 'over_summary';
  key: string;
  ball?: LiveBall;
  overNumber?: number;
  innings?: number;
  overRuns?: number;
  overWickets?: number;
  scoreAtEnd?: string;
}

interface BallByBallFeedProps {
  balls: LiveBall[];
}

export function BallByBallFeed({ balls }: BallByBallFeedProps) {
  // Insert a clear separator banner whenever a completed over (6 legal balls) appears in the feed.
  const items = useMemo<FeedItem[]>(() => {
    const out: FeedItem[] = [];
    const overStats = new Map<
      string,
      { runs: number; wickets: number; minBall: number; maxLegal: number; endScore: string }
    >();

    for (const b of balls) {
      const key = `${b.cycle}-${b.innings}-${b.over}`;
      const existing = overStats.get(key) ?? {
        runs: 0,
        wickets: 0,
        minBall: b.ballInOver,
        maxLegal: 0,
        endScore: b.scoreAfterBall,
      };
      existing.runs += b.totalRuns;
      if (b.isWicket) existing.wickets += 1;
      if (b.ballInOver < existing.minBall) existing.minBall = b.ballInOver;
      if (b.legalBallInOver !== null && b.legalBallInOver > existing.maxLegal) {
        existing.maxLegal = b.legalBallInOver;
        existing.endScore = b.scoreAfterBall;
      }
      overStats.set(key, existing);
    }

    const emittedSummaries = new Set<string>();
    for (const ball of balls) {
      const key = `${ball.cycle}-${ball.innings}-${ball.over}`;
      const stats = overStats.get(key);
      if (
        stats &&
        stats.minBall === 1 &&
        stats.maxLegal >= 6 &&
        ball.legalBallInOver === 6 &&
        !emittedSummaries.has(key)
      ) {
        emittedSummaries.add(key);
        out.push({
          kind: 'over_summary',
          key: `summary-${key}`,
          overNumber: ball.over,
          innings: ball.innings,
          overRuns: stats.runs,
          overWickets: stats.wickets,
          scoreAtEnd: stats.endScore,
        });
      }
      out.push({
        kind: 'ball',
        key: `ball-${ball.seq}`,
        ball,
      });
    }
    return out;
  }, [balls]);

  return (
    <section
      aria-labelledby="ball-feed-heading"
      className="overflow-hidden rounded-2xl border border-[#26364D] bg-[#152238]"
    >
      <div className="flex items-center justify-between border-b border-[#26364D] px-4 py-3 sm:px-5">
        <div className="flex items-center gap-2">
          <MessageSquareText className="h-4 w-4 text-[#20D995]" aria-hidden="true" />
          <h2 id="ball-feed-heading" className="text-sm font-bold text-[#F8FAFC] sm:text-base">
            Ball-by-Ball Commentary
          </h2>
        </div>
        <span className="text-xs tabular-nums text-[#94A3B8]">
          {balls.length} {balls.length === 1 ? 'delivery' : 'deliveries'}
        </span>
      </div>

      {balls.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-[#94A3B8]">
          No deliveries yet. Live commentary will appear automatically.
        </p>
      ) : (
        <ul className="divide-y divide-[#26364D]/60">
          {items.map((item) => {
            if (item.kind === 'over_summary') {
              return (
                <li
                  key={item.key}
                  className="flex items-center justify-between gap-3 bg-[#0F192B] px-4 py-2 text-xs font-semibold tabular-nums"
                >
                  <span className="text-[#20D995]">
                    End of Over {item.overNumber}
                    <span className="ml-2 font-normal text-[#94A3B8]">
                      Inn {item.innings}
                    </span>
                  </span>
                  <span className="text-[#F8FAFC]">
                    {item.overRuns} run{item.overRuns === 1 ? '' : 's'}
                    {item.overWickets && item.overWickets > 0
                      ? ` · ${item.overWickets} wkt${item.overWickets === 1 ? '' : 's'}`
                      : ''}
                    <span className="ml-2 text-[#94A3B8]">{item.scoreAtEnd}</span>
                  </span>
                </li>
              );
            }
            return <BallRow key={item.key} ball={item.ball!} />;
          })}
        </ul>
      )}
    </section>
  );
}
