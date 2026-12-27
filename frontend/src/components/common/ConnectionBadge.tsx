import { AlertCircle, Loader2, RefreshCw, WifiOff } from 'lucide-react';
import type { LiveConnectionStatus } from '../../types/match';
import type { BackendConnectionState } from '../../hooks/useBackendHealth';

export function LiveStreamStatusBadge({ status }: { status: LiveConnectionStatus }) {
  if (status === 'live') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#20D995]/35 bg-[#20D995]/10 px-2.5 py-1 text-xs font-semibold text-[#20D995]"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[#20D995]" aria-hidden="true" />
        Live
      </span>
    );
  }
  if (status === 'reconnecting') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#FBBF24]/35 bg-[#FBBF24]/10 px-2.5 py-1 text-xs font-semibold text-[#FBBF24]"
      >
        <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
        Reconnecting
      </span>
    );
  }
  if (status === 'offline') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#26364D] bg-[#0F192B] px-2.5 py-1 text-xs font-semibold text-[#94A3B8]"
      >
        <WifiOff className="h-3 w-3" aria-hidden="true" />
        Offline
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#EF4444]/35 bg-[#EF4444]/10 px-2.5 py-1 text-xs font-semibold text-[#EF4444]"
      >
        <AlertCircle className="h-3 w-3" aria-hidden="true" />
        Error
      </span>
    );
  }
  return (
    <span
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-1.5 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-2.5 py-1 text-xs font-semibold text-[#38BDF8]"
    >
      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
      Connecting
    </span>
  );
}

interface ConnectionBadgeProps {
  state: BackendConnectionState;
  onRetry?: () => void;
  isFetching?: boolean;
  compact?: boolean;
}

export function ConnectionBadge({
  state,
  onRetry,
  isFetching = false,
  compact = false,
}: ConnectionBadgeProps) {
  if (state === 'online') {
    return (
      <span
        role="status"
        aria-live="polite"
        className="inline-flex items-center gap-1.5 rounded-full border border-[#20D995]/35 bg-[#20D995]/10 px-2.5 py-1 text-xs font-semibold text-[#20D995]"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[#20D995]" aria-hidden="true" />
        <span>{compact ? 'Live' : 'Live'}</span>
      </span>
    );
  }

  if (state === 'offline') {
    return (
      <div className="inline-flex items-center gap-1.5">
        <span
          role="status"
          aria-live="polite"
          className="inline-flex items-center gap-1.5 rounded-full border border-[#EF4444]/35 bg-[#EF4444]/10 px-2.5 py-1 text-xs font-semibold text-[#EF4444]"
        >
          <WifiOff className="h-3 w-3" aria-hidden="true" />
          <span>Offline</span>
        </span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            disabled={isFetching}
            className="inline-flex items-center gap-1 rounded-full border border-[#26364D] bg-[#152238] px-2 py-1 text-xs font-medium text-[#F8FAFC] transition hover:border-[#20D995]/50 disabled:opacity-50"
            aria-label="Retry connection"
          >
            <RefreshCw
              className={`h-3 w-3 ${isFetching ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          </button>
        )}
      </div>
    );
  }

  return (
    <span
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-1.5 rounded-full border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-2.5 py-1 text-xs font-semibold text-[#38BDF8]"
    >
      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
      <span>Connecting</span>
    </span>
  );
}
