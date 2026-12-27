import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Lock, Loader2, LogIn, Target } from 'lucide-react';
import type { PredictionBucket } from '@krikbuzz/shared';
import { extractApiErrorMessage } from '../../services/authService';
import { fetchMyPredictionState, submitMatchPrediction } from '../../services/predictionService';
import { useAuthStore } from '../../store/useAuthStore';
import { useMatchStore } from '../../store/useMatchStore';
import type { PredictionWindowState } from '../../types/match';

const BUCKET_OPTIONS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 Runs', hint: 'Quiet over' },
  { value: '6-10', label: '6–10 Runs', hint: 'Balanced' },
  { value: '11+', label: '11+ Runs', hint: 'Big over' },
];

interface PredictionPanelProps {
  matchId: string;
}

export function PredictionPanel({ matchId }: PredictionPanelProps) {
  const token = useAuthStore((s) => s.token);
  const connectionStatus = useMatchStore((s) => s.connectionStatus);
  const scoreboard = useMatchStore((s) => s.scoreboard);
  const eligiblePrediction = useMatchStore((s) => s.eligiblePrediction);
  const lockedOver = useMatchStore((s) => s.lockedOver);
  const lastOverResult = useMatchStore((s) => s.lastOverResult);
  const myPredictions = useMatchStore((s) => s.myPredictions);
  const setMyPredictionState = useMatchStore((s) => s.setMyPredictionState);
  const applyAuthoritativePredictionWindow = useMatchStore(
    (s) => s.applyAuthoritativePredictionWindow,
  );
  const upsertMyPrediction = useMatchStore((s) => s.upsertMyPrediction);
  const clearMyPredictions = useMatchStore((s) => s.clearMyPredictions);

  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const preserveErrorOnNextWindowRef = useRef(false);

  useEffect(() => {
    if (!token) {
      clearMyPredictions();
      return;
    }
    let cancelled = false;
    void fetchMyPredictionState(matchId)
      .then((res) => {
        if (!cancelled) {
          setMyPredictionState(res);
        }
      })
      .catch(() => {
        // Handled globally by Axios interceptor if 401.
      });
    return () => {
      cancelled = true;
    };
  }, [token, matchId, setMyPredictionState, clearMyPredictions]);

  const target =
    eligiblePrediction ??
    (scoreboard && scoreboard.legalBalls === 0
      ? { cycle: scoreboard.cycle, innings: scoreboard.inningsNumber, over: 1 }
      : null);

  const windowKey = target ? `${target.cycle}:${target.innings}:${target.over}` : 'none';
  const prevWindowKeyRef = useRef(windowKey);

  // Clear stale selection, success, and previous-over errors whenever the prediction window changes.
  useEffect(() => {
    if (prevWindowKeyRef.current !== windowKey) {
      prevWindowKeyRef.current = windowKey;
      setSelectedBucket(null);
      setSuccessMessage(null);
      if (preserveErrorOnNextWindowRef.current) {
        preserveErrorOnNextWindowRef.current = false;
      } else {
        setErrorMessage(null);
      }
    }
  }, [windowKey]);

  const submittedForTarget = target
    ? myPredictions.find(
        (p) =>
          p.cycle === target.cycle && p.innings === target.innings && p.over === target.over,
      )
    : undefined;

  const isTargetLocked =
    Boolean(
      target &&
        lockedOver &&
        lockedOver.cycle === target.cycle &&
        lockedOver.innings === target.innings &&
        target.over <= lockedOver.over,
    ) || !target;

  const isOffline = connectionStatus === 'offline';

  const lastResultUserPrediction = lastOverResult
    ? myPredictions.find(
        (p) =>
          p.cycle === lastOverResult.cycle &&
          p.innings === lastOverResult.innings &&
          p.over === lastOverResult.over,
      )
    : undefined;

  async function handleSubmit() {
    if (!target || !selectedBucket || submittedForTarget || isTargetLocked || isOffline) {
      return;
    }
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsSubmitting(true);
    try {
      const saved = await submitMatchPrediction(matchId, {
        innings: target.innings,
        over: target.over,
        bucket: selectedBucket,
      });
      upsertMyPrediction(saved);
      setSuccessMessage(`Prediction saved: ${saved.bucket} runs for Over ${saved.over}.`);
      setSelectedBucket(null);
    } catch (err) {
      const msg = extractApiErrorMessage(err, 'Unable to submit prediction.');
      setErrorMessage(msg);

      if (axios.isAxiosError(err) && err.response?.status === 409) {
        const details = (
          err.response.data as {
            error?: {
              code?: string;
              details?: Partial<PredictionWindowState>;
            };
          }
        )?.error?.details;

        // Immediately sync UI to the backend's authoritative window on 409 (never auto-submit for another over).
        if (
          details &&
          typeof details.cycle === 'number' &&
          typeof details.innings === 'number' &&
          typeof details.lastSeq === 'number' &&
          typeof details.totalOvers === 'number'
        ) {
          const nextKey =
            details.eligibleOver !== null && details.eligibleOver !== undefined
              ? `${details.cycle}:${details.innings}:${details.eligibleOver}`
              : 'none';
          if (nextKey !== windowKey) {
            preserveErrorOnNextWindowRef.current = true;
          }
          applyAuthoritativePredictionWindow({
            cycle: details.cycle,
            innings: details.innings,
            eligibleOver: details.eligibleOver ?? null,
            lockedOver: details.lockedOver ?? null,
            totalOvers: details.totalOvers,
            lastSeq: details.lastSeq,
          });
        }
        setSelectedBucket(null);

        if (token) {
          void fetchMyPredictionState(matchId)
            .then((fresh) => {
              const freshKey =
                fresh.eligibleOver !== null
                  ? `${fresh.cycle}:${fresh.innings}:${fresh.eligibleOver}`
                  : 'none';
              if (freshKey !== windowKey && freshKey !== prevWindowKeyRef.current) {
                preserveErrorOnNextWindowRef.current = true;
              }
              setMyPredictionState(fresh);
            })
            .catch(() => {
              // Ignore follow-up refresh failures; user still sees the authoritative error message.
            });
        }
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section
      aria-labelledby="prediction-panel-heading"
      className="rounded-2xl border border-[#26364D] bg-[#152238] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#26364D] pb-3">
        <div className="flex items-center gap-2">
          <Target className="h-4 w-4 text-[#20D995]" aria-hidden="true" />
          <h2 id="prediction-panel-heading" className="text-sm font-bold text-[#F8FAFC] sm:text-base">
            Over Prediction
          </h2>
        </div>

        {target && !isTargetLocked ? (
          <span className="rounded-full border border-[#20D995]/35 bg-[#20D995]/10 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#20D995]">
            Inn {target.innings} · Over {target.over} Open
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#FBBF24]/35 bg-[#FBBF24]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#FBBF24]">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Predictions Locked
          </span>
        )}
      </div>

      {lastOverResult && (
        <div className="mt-3.5 rounded-xl border border-[#26364D] bg-[#0F192B] px-3.5 py-3 text-xs sm:text-sm">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#94A3B8]">
            Last Over · Inn {lastOverResult.innings}, Ov {lastOverResult.over}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 tabular-nums">
            <p className="text-[#F8FAFC]">
              Actual: <strong>{lastOverResult.totalRuns} runs</strong>{' '}
              <span className="ml-1 rounded bg-[#20D995]/15 px-1.5 py-0.5 font-mono text-xs font-semibold text-[#20D995]">
                {lastOverResult.winningBucket}
              </span>
            </p>
            {lastResultUserPrediction && (
              <p className="text-xs font-semibold text-[#20D995]">
                Pick: {lastResultUserPrediction.bucket} ·{' '}
                {lastResultUserPrediction.points !== null
                  ? `+${lastResultUserPrediction.points} pts`
                  : 'Settling…'}
              </p>
            )}
          </div>
        </div>
      )}

      {!token ? (
        <div className="mt-4 flex flex-col items-start justify-between gap-3 rounded-xl border border-[#26364D] bg-[#0F192B] p-4 sm:flex-row sm:items-center">
          <p className="text-xs leading-relaxed text-[#94A3B8] sm:text-sm">
            Sign in to predict runs for the upcoming over and earn leaderboard points.
          </p>
          <Link
            to="/login"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#20D995] px-4 py-2 text-xs font-bold text-[#080F1E] transition hover:bg-[#20D995]/90 sm:text-sm"
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            Login to Predict
          </Link>
        </div>
      ) : (
        <div className="mt-4 space-y-3.5">
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMessage}</span>
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-[#20D995]/35 bg-[#20D995]/10 px-3 py-2 text-xs text-[#20D995]"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{successMessage}</span>
            </div>
          )}

          {submittedForTarget ? (
            <div className="rounded-xl border border-[#20D995]/35 bg-[#20D995]/10 p-4 text-sm text-[#F8FAFC]">
              <div className="flex items-center gap-2 font-semibold text-[#20D995]">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                Prediction locked in for Innings {submittedForTarget.innings}, Over{' '}
                {submittedForTarget.over}
              </div>
              <p className="mt-1 text-xs text-[#CBD5E1]">
                Selected bucket:{' '}
                <strong className="font-mono text-[#F8FAFC]">
                  {submittedForTarget.bucket} runs
                </strong>
              </p>
            </div>
          ) : (
            <>
              <div
                role="group"
                aria-label="Select run prediction bucket"
                className="grid grid-cols-3 gap-2"
              >
                {BUCKET_OPTIONS.map(({ value, label, hint }) => {
                  const isSelected = selectedBucket === value;
                  return (
                    <button
                      key={value}
                      type="button"
                      disabled={isTargetLocked || isSubmitting || isOffline}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedBucket(value)}
                      className={`flex flex-col items-center justify-center rounded-xl border px-2 py-3 text-center transition disabled:cursor-not-allowed disabled:opacity-45 ${
                        isSelected
                          ? 'border-[#20D995] bg-[#20D995]/15 text-[#20D995]'
                          : 'border-[#26364D] bg-[#0F192B] text-[#F8FAFC] hover:border-[#38BDF8]/60'
                      }`}
                    >
                      <span className="text-xs font-bold sm:text-sm">{label}</span>
                      <span className="mt-0.5 text-[10px] text-[#94A3B8]">{hint}</span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                disabled={!selectedBucket || isTargetLocked || isSubmitting || isOffline}
                onClick={() => void handleSubmit()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#20D995] px-4 py-2.5 text-sm font-bold text-[#080F1E] transition hover:bg-[#20D995]/90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Submitting…
                  </>
                ) : isTargetLocked ? (
                  'Predictions Locked'
                ) : (
                  'Submit Prediction'
                )}
              </button>
            </>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#26364D]/60 bg-[#0F192B]/60 px-3 py-2 text-[11px] text-[#94A3B8]">
            <span>
              Correct: <strong className="text-[#20D995]">+10 pts</strong>
            </span>
            <span>
              Adjacent: <strong className="text-[#38BDF8]">+3 pts</strong>
            </span>
            <span>
              Incorrect: <strong className="text-[#F8FAFC]">0 pts</strong>
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
