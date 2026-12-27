import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, RefreshCw, Trophy, X } from 'lucide-react';
import { fetchFanPredictionHistory } from '../../services/predictionService';
import { useMatchStore } from '../../store/useMatchStore';
import type {
  FanPredictionHistoryResponse,
  LeaderboardRow,
  PredictionHistoryResult,
} from '../../types/match';

interface FanPredictionHistoryModalProps {
  matchId: string;
  entry: LeaderboardRow | null;
  cycle: number | null;
  onClose: () => void;
}

function getResultBadge(result: PredictionHistoryResult): {
  label: string;
  className: string;
} {
  switch (result) {
    case 'CORRECT':
      return {
        label: 'Correct (+10)',
        className: 'border-[#22C55E]/35 bg-[#22C55E]/15 text-[#22C55E]',
      };
    case 'ADJACENT':
      return {
        label: 'Adjacent (+3)',
        className: 'border-[#FBBF24]/35 bg-[#FBBF24]/15 text-[#FBBF24]',
      };
    case 'INCORRECT':
      return {
        label: 'Incorrect (0)',
        className: 'border-[#EF4444]/35 bg-[#EF4444]/15 text-[#EF4444]',
      };
    case 'VOIDED':
      return {
        label: 'Voided',
        className: 'border-slate-500/35 bg-slate-500/15 text-slate-300',
      };
  }
}

export function FanPredictionHistoryModal({
  matchId,
  entry,
  cycle,
  onClose,
}: FanPredictionHistoryModalProps) {
  const leaderboard = useMatchStore((s) => s.leaderboard);
  const leaderboardCycle = useMatchStore((s) => s.leaderboardCycle);
  const lastOverResult = useMatchStore((s) => s.lastOverResult);

  const [data, setData] = useState<FanPredictionHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const userId = entry?.userId ?? null;

  const loadHistory = useCallback(
    async (silent = false) => {
      if (!userId) return;
      if (!silent) {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await fetchFanPredictionHistory(matchId, userId);
        setData(res);
      } catch {
        setError('Unable to load prediction history. Please try again.');
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [matchId, userId],
  );

  // Fetch on open and whenever the selected fan changes.
  useEffect(() => {
    if (!userId) {
      setData(null);
      setError(null);
      return;
    }
    void loadHistory(false);
  }, [userId, loadHistory]);

  // Auto-refresh silently after settlements / leaderboard updates while open.
  const settledMarker = `${leaderboardCycle ?? ''}:${lastOverResult?.cycle ?? ''}:${lastOverResult?.innings ?? ''}:${lastOverResult?.over ?? ''}:${leaderboard.find((r) => r.userId === userId)?.points ?? ''}`;
  const isInitialRefKey = userId ? `${userId}:${settledMarker}` : '';
  useEffect(() => {
    if (!userId || !data) return;
    void loadHistory(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isInitialRefKey]);

  // Escape key closes modal.
  useEffect(() => {
    if (!userId) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [userId, onClose]);

  if (!entry) return null;

  const summaryName = data?.name ?? entry.name;
  const summaryRank = data?.rank ?? entry.rank;
  const summaryPoints = data?.totalPoints ?? entry.points;
  const summarySettled = data?.totalSettled ?? entry.predictionsCount;
  const summaryCorrect = data?.correctPredictions ?? entry.exactHits;
  const summaryCycle = data?.cycle ?? cycle;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#080F1E]/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fan-history-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl border border-[#26364D] bg-[#0F192B] shadow-2xl sm:rounded-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#26364D] bg-[#152238] px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 shrink-0 text-[#20D995]" aria-hidden="true" />
              <h3
                id="fan-history-modal-title"
                className="truncate text-base font-bold text-[#F8FAFC] sm:text-lg"
              >
                {summaryName}
              </h3>
              {summaryCycle !== null && (
                <span className="shrink-0 rounded-full border border-[#26364D] bg-[#0F192B] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[#94A3B8]">
                  Cycle {summaryCycle}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              Settled prediction history for the current match cycle
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close prediction history"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[#26364D] bg-[#0F192B] text-[#94A3B8] transition hover:border-[#38BDF8]/60 hover:text-[#F8FAFC]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Summary metrics */}
        <div className="grid grid-cols-2 gap-2 border-b border-[#26364D] bg-[#0F192B] px-4 py-3 sm:grid-cols-4 sm:gap-3 sm:px-6">
          <div className="rounded-xl border border-[#26364D] bg-[#152238] px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Current Rank
            </p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-[#F8FAFC]">
              {summaryRank !== null ? `#${summaryRank}` : '—'}
            </p>
          </div>
          <div className="rounded-xl border border-[#26364D] bg-[#152238] px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Total Points
            </p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-[#20D995]">
              {summaryPoints}
            </p>
          </div>
          <div className="rounded-xl border border-[#26364D] bg-[#152238] px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Settled Predictions
            </p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-[#F8FAFC]">
              {summarySettled}
            </p>
          </div>
          <div className="rounded-xl border border-[#26364D] bg-[#152238] px-3 py-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Correct Predictions
            </p>
            <p className="mt-0.5 text-lg font-bold tabular-nums text-[#22C55E]">
              {summaryCorrect}
            </p>
          </div>
        </div>

        {/* Body */}
        <div className="kb-scroll flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          {loading && !data ? (
            <div className="animate-pulse space-y-2.5" aria-label="Loading prediction history">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-10 rounded-lg bg-[#152238]" />
              ))}
            </div>
          ) : error && !data ? (
            <div
              role="alert"
              className="flex flex-col items-center justify-center gap-2 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 p-6 text-center text-sm text-[#EF4444]"
            >
              <AlertCircle className="h-5 w-5" aria-hidden="true" />
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadHistory(false)}
                className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-[#EF4444]/40 px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] hover:bg-[#EF4444]/20"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          ) : !data || data.history.length === 0 ? (
            <p className="py-10 text-center text-sm text-[#94A3B8]">
              No settled predictions recorded for this fan in the current match cycle yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-xs tabular-nums sm:text-sm">
                <thead>
                  <tr className="border-b border-[#26364D] text-[11px] uppercase tracking-wider text-[#94A3B8]">
                    <th className="py-2 pr-3 font-medium">Innings</th>
                    <th className="py-2 px-3 font-medium">Over</th>
                    <th className="py-2 px-3 font-medium">Predicted Bucket</th>
                    <th className="py-2 px-3 text-right font-medium">Actual Runs</th>
                    <th className="py-2 px-3 font-medium">Actual Bucket</th>
                    <th className="py-2 px-3 text-right font-medium">Points Earned</th>
                    <th className="py-2 pl-3 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#26364D]/60">
                  {data.history.map((item) => {
                    const badge = getResultBadge(item.result);
                    return (
                      <tr key={item.id} className="text-[#CBD5E1]">
                        <td className="py-2.5 pr-3 font-medium text-[#F8FAFC]">
                          Inn {item.innings}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-[#F8FAFC]">
                          Ov {item.over}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-[#F8FAFC]">
                          {item.predictedBucket}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#F8FAFC]">
                          {item.actualRuns !== null ? item.actualRuns : '—'}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-[#94A3B8]">
                          {item.actualBucket ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-[#F8FAFC]">
                          {item.points}
                        </td>
                        <td className="py-2.5 pl-3">
                          <span
                            className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
