import { useEffect } from 'react';
import { LeaderboardTable } from '../components/leaderboard/LeaderboardTable';
import { refreshMatchSideState, useMatchWebSocket } from '../hooks/useMatchWebSocket';
import { fetchMatchLeaderboard } from '../services/predictionService';
import { useMatchStore } from '../store/useMatchStore';

export function LeaderboardPage() {
  const matchId = 'demo';
  useMatchWebSocket(matchId);

  const entries = useMatchStore((s) => s.leaderboard);
  const cycle = useMatchStore((s) => s.leaderboardCycle);
  const loading = useMatchStore((s) => s.leaderboardLoading);
  const error = useMatchStore((s) => s.leaderboardError);
  const setLeaderboard = useMatchStore((s) => s.setLeaderboard);
  const setLeaderboardError = useMatchStore((s) => s.setLeaderboardError);

  // Hydrate immediately via REST so standings render in ~200ms without waiting on full WS replay.
  useEffect(() => {
    let cancelled = false;
    void fetchMatchLeaderboard(matchId)
      .then((res) => {
        if (!cancelled) {
          setLeaderboard(res.cycle, res.entries);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLeaderboardError('Unable to load leaderboard. Please retry.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [matchId, setLeaderboard, setLeaderboardError]);

  return (
    <div className="mx-auto max-w-3xl space-y-5 py-2 sm:py-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC] sm:text-3xl">
          Live Leaderboard
        </h1>
        <p className="mt-1 text-sm text-[#94A3B8]">
          Real-time fan standings for the active match cycle based on settled over predictions.
        </p>
      </div>
      <LeaderboardTable
        matchId={matchId}
        entries={entries}
        cycle={cycle}
        loading={loading}
        error={error}
        title="Current Cycle Standings"
        onRetry={() => void refreshMatchSideState(matchId)}
      />
    </div>
  );
}
