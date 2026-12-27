import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, Radio, RefreshCw, Trophy } from 'lucide-react';
import { useMatchWebSocket } from '../hooks/useMatchWebSocket';
import { useBackendHealth } from '../hooks/useBackendHealth';
import { fetchMatches } from '../services/scorecardService';
import { useMatchStore } from '../store/useMatchStore';
import type { LiveScoreboard } from '../types/match';

function TeamEmblem({
  shortName,
  isBatting,
}: {
  shortName: string;
  isBatting: boolean;
}) {
  return (
    <span
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border text-xs font-extrabold tracking-wide sm:h-12 sm:w-12 sm:text-sm ${
        isBatting
          ? 'border-[#20D995]/50 bg-[#20D995]/12 text-[#20D995]'
          : 'border-[#26364D] bg-[#0F192B] text-[#94A3B8]'
      }`}
      aria-hidden="true"
    >
      {shortName}
    </span>
  );
}

function LiveScoreSkeleton() {
  return (
    <div className="animate-pulse space-y-5 p-6 sm:p-8" aria-label="Loading live match">
      <div className="flex items-center justify-between">
        <div className="h-5 w-28 rounded-full bg-[#0F192B]" />
        <div className="h-4 w-20 rounded bg-[#0F192B]" />
      </div>
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-xl bg-[#0F192B]" />
            <div className="h-5 w-36 rounded bg-[#0F192B]" />
          </div>
          <div className="h-8 w-24 rounded bg-[#0F192B]" />
        </div>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="h-12 w-12 rounded-xl bg-[#0F192B]" />
            <div className="h-5 w-32 rounded bg-[#0F192B]" />
          </div>
          <div className="h-5 w-20 rounded bg-[#0F192B]" />
        </div>
      </div>
      <div className="h-11 w-44 rounded-xl bg-[#0F192B]" />
    </div>
  );
}

export function HomePage() {
  const matchId = 'demo';
  useMatchWebSocket(matchId);

  const { connectionState, refetch: refetchHealth, isFetching } = useBackendHealth();
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const wsStatus = useMatchStore((s) => s.connectionStatus);
  const setScoreboardSnapshot = useMatchStore((s) => s.setScoreboardSnapshot);
  const [matchesUnavailable, setMatchesUnavailable] = useState(false);

  // Hydrate immediately via REST while WebSocket completes its handshake.
  useEffect(() => {
    let cancelled = false;
    setMatchesUnavailable(false);
    void fetchMatches()
      .then((matches) => {
        if (cancelled) return;
        const demo = matches.find((m) => m.id === matchId);
        if (demo?.scoreboard) {
          setScoreboardSnapshot(demo.scoreboard);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMatchesUnavailable(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [matchId, setScoreboardSnapshot]);

  const sb: LiveScoreboard | null = scoreboard;

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-2 sm:py-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#F8FAFC] sm:text-3xl">
            Live Match
          </h1>
          <p className="mt-1 text-sm text-[#94A3B8]">
            Ball-by-ball updates straight from the crease
          </p>
        </div>

        <Link
          to="/leaderboard"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#26364D] bg-[#0F192B] px-3 py-2 text-xs font-semibold text-[#F8FAFC] transition hover:border-[#20D995]/40 hover:text-[#20D995]"
        >
          <Trophy className="h-3.5 w-3.5 text-[#20D995]" aria-hidden="true" />
          Standings
        </Link>
      </div>

      <section
        aria-label="Live demo match card"
        className="overflow-hidden rounded-2xl border border-[#26364D] bg-[#152238] shadow-xl shadow-black/25"
      >
        {!sb && (connectionState === 'offline' || matchesUnavailable) ? (
          <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
            <AlertCircle className="h-8 w-8 text-[#EF4444]" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-base font-semibold text-[#F8FAFC]">Backend unavailable</p>
              <p className="text-sm text-[#94A3B8]">
                Unable to reach the live match server. Please retry in a moment.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refetchHealth()}
              disabled={isFetching}
              className="mt-1 inline-flex items-center gap-2 rounded-xl bg-[#20D995] px-4 py-2 text-sm font-semibold text-[#080F1E] transition hover:bg-[#20D995]/90 disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Retry
            </button>
          </div>
        ) : !sb ? (
          <LiveScoreSkeleton />
        ) : (
          <div className="divide-y divide-[#26364D]">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0F192B]/80 px-5 py-3 sm:px-7">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#20D995]/40 bg-[#20D995]/12 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-[#20D995]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#20D995]" aria-hidden="true" />
                  {wsStatus === 'live' ? 'Live' : wsStatus === 'reconnecting' ? 'Reconnecting' : 'T20'}
                </span>
                <span className="text-xs font-medium text-[#94A3B8]">
                  Innings {sb.inningsNumber} · Match T20
                </span>
              </div>
              <span className="text-xs font-medium tabular-nums text-[#94A3B8]">
                CRR <strong className="text-[#F8FAFC]">{sb.runRate.toFixed(2)}</strong>
              </span>
            </div>

            <div className="space-y-4 px-5 py-5 sm:px-7 sm:py-6">
              <div className="flex items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  <TeamEmblem shortName={sb.battingTeam.shortName} isBatting />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="truncate text-base font-bold text-[#F8FAFC] sm:text-lg">
                        {sb.battingTeam.name}
                      </p>
                      <span className="hidden rounded bg-[#20D995]/15 px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#20D995] sm:inline">
                        Batting
                      </span>
                    </div>
                    <p className="text-xs text-[#94A3B8]">
                      {sb.striker ? `${sb.striker.name}*` : '—'}
                      {sb.nonStriker ? ` · ${sb.nonStriker.name}` : ''}
                    </p>
                  </div>
                </div>

                <div className="shrink-0 text-right tabular-nums">
                  <p className="text-2xl font-extrabold tracking-tight text-[#F8FAFC] sm:text-4xl">
                    {sb.runs}/{sb.wickets}
                  </p>
                  <p className="text-xs font-medium text-[#94A3B8] sm:text-sm">({sb.overs} ov)</p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  <TeamEmblem shortName={sb.bowlingTeam.shortName} isBatting={false} />
                  <div className="min-w-0">
                    <p className="truncate text-base font-semibold text-[#94A3B8] sm:text-lg">
                      {sb.bowlingTeam.name}
                    </p>
                    <p className="text-xs text-[#94A3B8]">
                      Bowling{sb.bowler ? ` · ${sb.bowler.name}` : ''}
                    </p>
                  </div>
                </div>

                {sb.target !== null ? (
                  <div className="shrink-0 text-right tabular-nums">
                    <p className="text-sm font-bold text-[#38BDF8]">Target {sb.target}</p>
                    <p className="text-xs text-[#94A3B8]">
                      Need {sb.runsNeeded ?? 0} off {sb.ballsRemaining ?? 0}
                    </p>
                  </div>
                ) : (
                  <span className="shrink-0 text-xs font-medium text-[#94A3B8]">1st Innings</span>
                )}
              </div>

              {sb.target !== null && sb.requiredRunRate !== null && (
                <div className="rounded-xl border border-[#38BDF8]/25 bg-[#38BDF8]/10 px-4 py-2.5 text-xs font-medium text-[#F8FAFC] tabular-nums">
                  {sb.battingTeam.name} need <strong>{sb.runsNeeded ?? 0}</strong> runs from{' '}
                  <strong>{sb.ballsRemaining ?? 0}</strong> balls · RRR{' '}
                  <strong className="text-[#38BDF8]">{sb.requiredRunRate.toFixed(2)}</strong>
                </div>
              )}

              {sb.lastResult && sb.legalBalls === 0 && (
                <p className="text-xs font-medium text-[#94A3B8]">
                  Previous result: <span className="text-[#F8FAFC]">{sb.lastResult}</span>
                </p>
              )}

              <div className="pt-1">
                <Link
                  to="/match/demo"
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#20D995] px-5 py-3 text-sm font-bold text-[#080F1E] transition hover:bg-[#20D995]/90 sm:w-auto"
                >
                  <Radio className="h-4 w-4" aria-hidden="true" />
                  View Live Match
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
