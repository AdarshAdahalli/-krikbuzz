import { useEffect, useState } from 'react';
import { AlertCircle, ClipboardList, RefreshCw } from 'lucide-react';
import {
  fetchMatchScorecard,
  type MatchScorecardResponse,
} from '../../services/scorecardService';

interface ScorecardPanelProps {
  matchId: string;
  lastSeq: number;
  onFirstInningsSummary?: (summary: string | null) => void;
}

export function ScorecardPanel({
  matchId,
  lastSeq,
  onFirstInningsSummary,
}: ScorecardPanelProps) {
  const [data, setData] = useState<MatchScorecardResponse | null>(null);
  const [selectedInnings, setSelectedInnings] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userPickedInnings, setUserPickedInnings] = useState(false);

  async function loadScorecard() {
    setError(null);
    try {
      const res = await fetchMatchScorecard(matchId);
      setData(res);
      if (!userPickedInnings) {
        setSelectedInnings(res.currentInnings);
      }
      if (onFirstInningsSummary) {
        const first = res.innings.find((i) => i.inningsNumber === 1);
        onFirstInningsSummary(
          first && (first.legalBalls > 0 || first.runs > 0 || first.wickets > 0)
            ? `${first.runs}/${first.wickets} (${first.overs})`
            : null,
        );
      }
    } catch {
      setError('Unable to load full scorecard.');
    } finally {
      setLoading(false);
    }
  }

  // Re-sync scorecard gently when new balls arrive (throttled via effect key on coarse interval).
  const refreshBucket = Math.floor(lastSeq / 2);

  useEffect(() => {
    void loadScorecard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId, refreshBucket]);

  const activeInnings =
    data?.innings.find((i) => i.inningsNumber === selectedInnings) ?? data?.innings[0] ?? null;

  return (
    <section
      aria-labelledby="scorecard-heading"
      className="rounded-2xl border border-[#26364D] bg-[#152238] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#26364D] pb-3">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-[#20D995]" aria-hidden="true" />
          <h2 id="scorecard-heading" className="text-sm font-bold text-[#F8FAFC] sm:text-base">
            Scorecard
          </h2>
        </div>

        <div className="flex items-center gap-1.5">
          {data && data.innings.length > 0 && (
            <div className="inline-flex rounded-lg border border-[#26364D] bg-[#0F192B] p-0.5">
              {data.innings.map((inn) => {
                const isSelected = activeInnings?.inningsNumber === inn.inningsNumber;
                return (
                  <button
                    key={inn.inningsNumber}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => {
                      setUserPickedInnings(true);
                      setSelectedInnings(inn.inningsNumber);
                    }}
                    className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                      isSelected
                        ? 'bg-[#20D995] text-[#080F1E]'
                        : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                    }`}
                  >
                    Inn {inn.inningsNumber}
                  </button>
                );
              })}
            </div>
          )}
          <button
            type="button"
            onClick={() => void loadScorecard()}
            aria-label="Refresh scorecard"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#26364D] bg-[#0F192B] text-[#94A3B8] transition hover:border-[#20D995]/50 hover:text-[#F8FAFC]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div className="mt-4 animate-pulse space-y-3" aria-label="Loading scorecard">
          <div className="h-8 rounded-lg bg-[#0F192B]" />
          <div className="h-8 rounded-lg bg-[#0F192B]" />
          <div className="h-8 rounded-lg bg-[#0F192B]" />
          <div className="h-8 rounded-lg bg-[#0F192B]" />
        </div>
      ) : error && !data ? (
        <div
          role="alert"
          className="mt-4 flex flex-col items-center justify-center gap-2 rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 p-5 text-center text-sm text-[#EF4444]"
        >
          <AlertCircle className="h-5 w-5" aria-hidden="true" />
          <p>{error}</p>
          <button
            type="button"
            onClick={() => void loadScorecard()}
            className="mt-1 rounded-lg border border-[#EF4444]/40 px-3 py-1.5 text-xs font-semibold text-[#F8FAFC] hover:bg-[#EF4444]/20"
          >
            Retry
          </button>
        </div>
      ) : !activeInnings ? (
        <p className="py-8 text-center text-sm text-[#94A3B8]">
          No innings data recorded yet.
        </p>
      ) : (
        <div className="mt-4 space-y-5">
          {/* Innings summary strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#26364D] bg-[#0F192B] px-3.5 py-2.5 text-xs sm:text-sm">
            <div>
              <span className="font-bold text-[#F8FAFC]">{activeInnings.battingTeam.name}</span>
              <span className="ml-2 text-[#94A3B8]">
                {activeInnings.isCompleted ? 'Completed' : 'In Progress'}
              </span>
            </div>
            <div className="font-bold tabular-nums text-[#20D995]">
              {activeInnings.runs}/{activeInnings.wickets}{' '}
              <span className="font-medium text-[#94A3B8]">({activeInnings.overs} ov)</span>
            </div>
          </div>

          {/* Batting Table */}
          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#94A3B8]">Batting</h3>
              {activeInnings.currentPartnership && (
                <span className="text-xs tabular-nums text-[#94A3B8]">
                  Partnership:{' '}
                  <strong className="text-[#F8FAFC]">
                    {activeInnings.currentPartnership.runs} ({activeInnings.currentPartnership.balls})
                  </strong>
                </span>
              )}
            </div>

            {activeInnings.batting.length === 0 ? (
              <p className="py-3 text-xs text-[#94A3B8]">No deliveries faced yet.</p>
            ) : (
              <div className="kb-scroll -mx-1 overflow-x-auto px-1">
                <table className="w-full min-w-[360px] text-left text-xs tabular-nums sm:text-sm">
                  <thead>
                    <tr className="border-b border-[#26364D] text-[11px] uppercase tracking-wider text-[#94A3B8]">
                      <th className="py-2 pr-2 font-medium">Batter</th>
                      <th className="py-2 px-2 text-right font-medium">R</th>
                      <th className="py-2 px-2 text-right font-medium">B</th>
                      <th className="py-2 px-2 text-right font-medium">4s</th>
                      <th className="py-2 px-2 text-right font-medium">6s</th>
                      <th className="py-2 pl-2 text-right font-medium">SR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#26364D]/60">
                    {activeInnings.batting.map((row) => (
                      <tr
                        key={row.playerId}
                        className={row.isNotOutActive ? 'bg-[#20D995]/5' : ''}
                      >
                        <td className="py-2 pr-2">
                          <p
                            className={`font-medium ${
                              row.isOnStrike
                                ? 'text-[#20D995]'
                                : row.isOut
                                  ? 'text-[#94A3B8]'
                                  : 'text-[#F8FAFC]'
                            }`}
                          >
                            {row.name}
                            {row.isOnStrike ? ' *' : ''}
                          </p>
                          <p className="text-[11px] text-[#94A3B8]">
                            {row.isOut
                              ? row.dismissal ?? 'out'
                              : row.isNotOutActive
                                ? 'not out'
                                : ''}
                          </p>
                        </td>
                        <td className="py-2 px-2 text-right font-bold text-[#F8FAFC]">
                          {row.runs}
                        </td>
                        <td className="py-2 px-2 text-right text-[#94A3B8]">{row.balls}</td>
                        <td className="py-2 px-2 text-right text-[#22C55E]">{row.fours}</td>
                        <td className="py-2 px-2 text-right text-[#A78BFA]">{row.sixes}</td>
                        <td className="py-2 pl-2 text-right text-[#94A3B8]">
                          {row.strikeRate.toFixed(1)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-[#26364D] text-xs text-[#94A3B8]">
                      <td className="py-2 pr-2 font-medium">Extras</td>
                      <td colSpan={5} className="py-2 text-right">
                        <strong className="text-[#F8FAFC]">{activeInnings.extras}</strong> (Wd{' '}
                        {activeInnings.wides}, Nb {activeInnings.noBalls})
                      </td>
                    </tr>
                    <tr className="border-t border-[#26364D]/60 text-xs font-bold text-[#F8FAFC] sm:text-sm">
                      <td className="py-2 pr-2">Total</td>
                      <td colSpan={5} className="py-2 text-right">
                        {activeInnings.runs}/{activeInnings.wickets}{' '}
                        <span className="font-normal text-[#94A3B8]">
                          ({activeInnings.overs} overs)
                        </span>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* Bowling Table */}
          <div>
            <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#94A3B8]">
              Bowling
            </h3>
            {activeInnings.bowling.length === 0 ? (
              <p className="py-3 text-xs text-[#94A3B8]">No overs bowled yet.</p>
            ) : (
              <div className="kb-scroll -mx-1 overflow-x-auto px-1">
                <table className="w-full min-w-[340px] text-left text-xs tabular-nums sm:text-sm">
                  <thead>
                    <tr className="border-b border-[#26364D] text-[11px] uppercase tracking-wider text-[#94A3B8]">
                      <th className="py-2 pr-2 font-medium">Bowler</th>
                      <th className="py-2 px-2 text-right font-medium">O</th>
                      <th className="py-2 px-2 text-right font-medium">R</th>
                      <th className="py-2 px-2 text-right font-medium">W</th>
                      <th className="py-2 pl-2 text-right font-medium">Econ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#26364D]/60">
                    {activeInnings.bowling.map((row) => (
                      <tr
                        key={row.playerId}
                        className={row.isCurrentBowler ? 'bg-[#38BDF8]/6' : ''}
                      >
                        <td
                          className={`py-2 pr-2 font-medium ${
                            row.isCurrentBowler ? 'text-[#38BDF8]' : 'text-[#F8FAFC]'
                          }`}
                        >
                          {row.name}
                          {row.isCurrentBowler ? ' •' : ''}
                        </td>
                        <td className="py-2 px-2 text-right text-[#94A3B8]">{row.overs}</td>
                        <td className="py-2 px-2 text-right text-[#F8FAFC]">{row.runsConceded}</td>
                        <td className="py-2 px-2 text-right font-bold text-[#EF4444]">
                          {row.wickets}
                        </td>
                        <td className="py-2 pl-2 text-right text-[#94A3B8]">
                          {row.economy.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
