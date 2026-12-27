import { useState } from 'react';
import { AlertCircle, ChevronRight, RefreshCw, Trophy } from 'lucide-react';
import { useAuthStore } from '../../store/useAuthStore';
import type { LeaderboardRow } from '../../types/match';
import { FanPredictionHistoryModal } from './FanPredictionHistoryModal';

interface LeaderboardTableProps {
  matchId?: string;
  entries: LeaderboardRow[];
  cycle: number | null;
  loading?: boolean;
  error?: string | null;
  title?: string;
  onRetry?: () => void;
}

function getRankBadgeClass(rank: number): string {
  if (rank === 1) return 'border-amber-400/60 bg-amber-400/20 text-amber-300';
  if (rank === 2) return 'border-slate-300/60 bg-slate-300/20 text-slate-100';
  if (rank === 3) return 'border-orange-400/60 bg-orange-400/20 text-orange-300';
  return 'border-[#26364D] bg-[#0F192B] text-[#94A3B8]';
}

function LeaderboardSkeleton() {
  return (
    <div className="mt-3 animate-pulse space-y-2.5" aria-label="Loading leaderboard">
      {[1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-center justify-between gap-3 rounded-lg bg-[#0F192B] px-3 py-2.5">
          <div className="flex items-center gap-3">
            <div className="h-7 w-7 rounded-lg bg-[#152238]" />
            <div className="h-4 w-28 rounded bg-[#152238]" />
          </div>
          <div className="h-4 w-12 rounded bg-[#152238]" />
        </div>
      ))}
    </div>
  );
}

export function LeaderboardTable({
  matchId = 'demo',
  entries,
  cycle,
  loading = false,
  error = null,
  title = 'Live Leaderboard',
  onRetry,
}: LeaderboardTableProps) {
  const currentUser = useAuthStore((s) => s.user);
  const [selectedEntry, setSelectedEntry] = useState<LeaderboardRow | null>(null);

  return (
    <section
      aria-labelledby="leaderboard-heading"
      className="rounded-2xl border border-[#26364D] bg-[#152238] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#26364D] pb-3">
        <div className="flex items-center gap-2">
          <Trophy className="h-4 w-4 text-[#20D995]" aria-hidden="true" />
          <h2 id="leaderboard-heading" className="text-sm font-bold text-[#F8FAFC] sm:text-base">
            {title}
          </h2>
        </div>
        {cycle !== null && (
          <span className="text-[11px] font-semibold tabular-nums text-[#94A3B8]">
            Cycle {cycle}
          </span>
        )}
      </div>

      {loading && entries.length === 0 ? (
        <LeaderboardSkeleton />
      ) : error && entries.length === 0 ? (
        <div
          role="alert"
          className="mt-4 flex flex-col items-center justify-center gap-2 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 p-4 text-center text-sm text-[#EF4444]"
        >
          <AlertCircle className="h-5 w-5" aria-hidden="true" />
          <span>{error}</span>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-[#EF4444]/40 px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] hover:bg-[#EF4444]/20"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      ) : entries.length === 0 ? (
        <p className="py-8 text-center text-sm text-[#94A3B8]">
          No predictions settled in this cycle yet. Submit a prediction to claim the top spot.
        </p>
      ) : (
        <div className="kb-scroll mt-3 overflow-x-auto">
          <table className="w-full min-w-[290px] text-left text-xs tabular-nums sm:text-sm">
            <thead>
              <tr className="border-b border-[#26364D] text-[11px] uppercase tracking-wider text-[#94A3B8]">
                <th className="py-2 pr-2 font-medium">Rank</th>
                <th className="py-2 pr-2 font-medium">Fan</th>
                <th className="py-2 px-2 text-right font-medium">Exact</th>
                <th className="py-2 pl-2 text-right font-medium">Points</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#26364D]/60">
              {entries.map((entry) => {
                const isMe = currentUser?.id === entry.userId;
                return (
                  <tr
                    key={entry.userId}
                    role="button"
                    tabIndex={0}
                    aria-label={`View settled prediction history for ${entry.name}`}
                    onClick={() => setSelectedEntry(entry)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedEntry(entry);
                      }
                    }}
                    className={`cursor-pointer transition hover:bg-[#38BDF8]/10 focus:bg-[#38BDF8]/15 focus:outline-none ${
                      isMe
                        ? 'bg-[#20D995]/10 text-[#F8FAFC]'
                        : entry.rank === 1
                          ? 'bg-amber-400/5 text-[#F8FAFC]'
                          : entry.rank === 2
                            ? 'bg-slate-300/5 text-[#F8FAFC]'
                            : entry.rank === 3
                              ? 'bg-orange-400/5 text-[#F8FAFC]'
                              : 'text-[#CBD5E1]'
                    }`}
                  >
                    <td className="py-2.5 pr-2">
                      <span
                        className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border text-xs font-bold ${getRankBadgeClass(entry.rank)}`}
                      >
                        {entry.rank}
                      </span>
                    </td>
                    <td className="py-2.5 pr-2 font-medium">
                      <span className="inline-flex min-w-0 items-center gap-1.5">
                        <span className="max-w-[140px] truncate">{entry.name}</span>
                        {isMe && (
                          <span className="shrink-0 rounded bg-[#20D995]/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#20D995]">
                            You
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right text-[#94A3B8]">{entry.exactHits}</td>
                    <td className="py-2.5 pl-2 text-right font-bold text-[#20D995]">
                      <span className="inline-flex items-center justify-end gap-1">
                        {entry.points}
                        <ChevronRight className="h-3.5 w-3.5 text-[#94A3B8]" aria-hidden="true" />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2.5 text-[11px] text-[#94A3B8]">
            Select any fan row to view their settled prediction history.
          </p>
        </div>
      )}

      <FanPredictionHistoryModal
        matchId={matchId}
        entry={selectedEntry}
        cycle={cycle}
        onClose={() => setSelectedEntry(null)}
      />
    </section>
  );
}
