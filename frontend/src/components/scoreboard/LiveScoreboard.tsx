import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, Loader2 } from 'lucide-react';
import { LiveStreamStatusBadge } from '../common/ConnectionBadge';
import type { LiveBall, LiveConnectionStatus, LiveScoreboard as LiveScoreboardDTO } from '../../types/match';

interface LiveScoreboardProps {
  scoreboard: LiveScoreboardDTO | null;
  connectionStatus: LiveConnectionStatus;
  lastError: string | null;
  latestLiveBall: LiveBall | null;
  firstInningsScore?: string | null;
}

function getLiveHighlight(ball: LiveBall | null): { label: string; className: string } | null {
  if (!ball || ball.isReplay) return null;
  if (ball.isWicket) {
    return {
      label: 'WICKET',
      className: 'border-[#EF4444]/50 bg-[#EF4444]/20 text-[#EF4444]',
    };
  }
  if (ball.isBoundarySix) {
    return {
      label: 'SIX',
      className: 'border-[#A78BFA]/50 bg-[#A78BFA]/20 text-[#A78BFA]',
    };
  }
  if (ball.isBoundaryFour) {
    return {
      label: 'FOUR',
      className: 'border-[#22C55E]/50 bg-[#22C55E]/20 text-[#22C55E]',
    };
  }
  return null;
}

export function LiveScoreboard({
  scoreboard,
  connectionStatus,
  lastError,
  latestLiveBall,
  firstInningsScore,
}: LiveScoreboardProps) {
  const highlight = getLiveHighlight(latestLiveBall);

  if (!scoreboard) {
    return (
      <section
        aria-label="Live scoreboard"
        className="rounded-2xl border border-[#26364D] bg-[#152238] p-5 sm:p-7"
      >
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-bold text-[#F8FAFC] sm:text-xl">Live Match Centre</h1>
          <LiveStreamStatusBadge status={connectionStatus} />
        </div>
        {lastError && (
          <div
            role="alert"
            className="mt-4 flex items-center gap-2 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3.5 py-2.5 text-sm text-[#EF4444]"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{lastError}</span>
          </div>
        )}
        <div className="flex min-h-[140px] flex-col items-center justify-center gap-2.5 text-[#94A3B8]">
          <Loader2 className="h-6 w-6 animate-spin text-[#20D995]" aria-hidden="true" />
          <p className="text-sm">Connecting to live match stream…</p>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Live scoreboard"
      className="sticky top-14 z-30 overflow-hidden rounded-2xl border border-[#26364D] bg-[#152238]/96 shadow-xl shadow-black/30 backdrop-blur-md md:static md:top-auto md:z-auto"
    >
      {/* Top match strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#26364D] bg-[#0F192B]/90 px-4 py-2.5 sm:px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="truncate text-xs font-semibold text-[#F8FAFC] sm:text-sm">
            {scoreboard.battingTeam.shortName}{' '}
            <span className="font-normal text-[#94A3B8]">vs</span>{' '}
            {scoreboard.bowlingTeam.shortName}
          </span>
          <span className="hidden text-xs text-[#94A3B8] sm:inline">
            · Innings {scoreboard.inningsNumber} · T20
          </span>
          {scoreboard.isFreeHit && (
            <span className="rounded bg-[#FBBF24]/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
              Free Hit
            </span>
          )}
        </div>
        <LiveStreamStatusBadge status={connectionStatus} />
      </div>

      {lastError && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b border-[#EF4444]/30 bg-[#EF4444]/10 px-4 py-2 text-xs text-[#EF4444] sm:px-6"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{lastError}</span>
        </div>
      )}

      {/* Main score display — compact on mobile sticky, expansive on desktop */}
      <div className="px-4 py-3 sm:px-6 sm:py-5">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-6">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#20D995]/40 bg-[#20D995]/12 text-[10px] font-extrabold text-[#20D995] sm:h-8 sm:w-8 sm:text-xs">
                {scoreboard.battingTeam.shortName}
              </span>
              <div className="min-w-0">
                <h1 className="truncate text-sm font-bold text-[#F8FAFC] sm:text-lg">
                  {scoreboard.battingTeam.name}
                  <span className="sr-only"> vs {scoreboard.bowlingTeam.name}</span>
                </h1>
                <p className="hidden text-[11px] font-medium uppercase tracking-wider text-[#20D995] sm:block">
                  Batting · Innings {scoreboard.inningsNumber}
                </p>
              </div>
            </div>

            <div className="mt-1.5 flex items-baseline gap-2.5 sm:mt-2.5 sm:gap-3">
              <motion.span
                key={`${scoreboard.runs}-${scoreboard.wickets}`}
                initial={latestLiveBall && !latestLiveBall.isReplay ? { y: -4, opacity: 0.7 } : false}
                animate={{ y: 0, opacity: 1 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                className="text-3xl font-extrabold leading-none tracking-tight tabular-nums text-[#F8FAFC] sm:text-5xl"
              >
                {scoreboard.runs}/{scoreboard.wickets}
              </motion.span>
              <span className="text-base font-semibold tabular-nums text-[#94A3B8] sm:text-xl">
                ({scoreboard.overs})
              </span>
              <AnimatePresence>
                {highlight && latestLiveBall && (
                  <motion.span
                    key={latestLiveBall.seq}
                    initial={{ scale: 0.85, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-extrabold tracking-wider sm:text-xs ${highlight.className}`}
                  >
                    {highlight.label}
                  </motion.span>
                )}
              </AnimatePresence>
            </div>
          </div>

          {/* Right side: rates, target, 1st innings score */}
          <div className="flex shrink-0 flex-col items-end gap-1.5 text-right tabular-nums">
            <div className="flex items-center gap-3 text-xs sm:gap-4 sm:text-sm">
              <span className="text-[#94A3B8]">
                CRR <strong className="text-[#F8FAFC]">{scoreboard.runRate.toFixed(2)}</strong>
              </span>
              {scoreboard.requiredRunRate !== null && (
                <span className="text-[#94A3B8]">
                  RRR{' '}
                  <strong className="text-[#38BDF8]">
                    {scoreboard.requiredRunRate.toFixed(2)}
                  </strong>
                </span>
              )}
            </div>

            {scoreboard.target !== null ? (
              <div className="rounded-xl border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-3 py-1.5 text-xs sm:px-3.5 sm:py-2 sm:text-sm">
                <p className="font-bold text-[#F8FAFC]">Target {scoreboard.target}</p>
                <p className="text-[11px] text-[#94A3B8] sm:text-xs">
                  Need <strong className="text-[#F8FAFC]">{scoreboard.runsNeeded ?? 0}</strong> off{' '}
                  <strong className="text-[#F8FAFC]">{scoreboard.ballsRemaining ?? 0}</strong>
                </p>
              </div>
            ) : (
              <span className="hidden text-xs text-[#94A3B8] sm:inline">
                4s/6s:{' '}
                <strong className="text-[#F8FAFC]">
                  {scoreboard.fours}/{scoreboard.sixes}
                </strong>{' '}
                · Extras: <strong className="text-[#F8FAFC]">{scoreboard.extras}</strong>
              </span>
            )}

            {firstInningsScore && scoreboard.inningsNumber === 2 && (
              <p className="hidden text-[11px] text-[#94A3B8] sm:block">
                {scoreboard.bowlingTeam.shortName} 1st inn:{' '}
                <strong className="text-[#F8FAFC]">{firstInningsScore}</strong>
              </p>
            )}
          </div>
        </div>

        {/* Crease summary strip (desktop / tablet) */}
        <div className="mt-4 hidden grid-cols-3 gap-3 border-t border-[#26364D]/80 pt-3.5 sm:grid">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              On Strike
            </p>
            <p className="truncate text-sm font-semibold text-[#F8FAFC]">
              {scoreboard.striker ? `${scoreboard.striker.name}*` : '—'}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Non-Striker
            </p>
            <p className="truncate text-sm font-medium text-[#94A3B8]">
              {scoreboard.nonStriker?.name ?? '—'}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
              Bowler
            </p>
            <p className="truncate text-sm font-semibold text-[#38BDF8]">
              {scoreboard.bowler?.name ?? '—'}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
