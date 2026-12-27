import { Loader2 } from 'lucide-react';

interface LoadingSpinnerProps {
  label?: string;
}

export function LoadingSpinner({ label = 'Loading…' }: LoadingSpinnerProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[160px] flex-col items-center justify-center gap-3 text-slate-400"
    >
      <Loader2 className="h-6 w-6 animate-spin text-emerald-400" aria-hidden="true" />
      <span className="text-sm">{label}</span>
    </div>
  );
}
