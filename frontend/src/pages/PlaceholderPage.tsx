import type { LucideIcon } from 'lucide-react';
import { ArrowLeft, CalendarClock } from 'lucide-react';
import { Link } from 'react-router-dom';

interface PlaceholderPageProps {
  title: string;
  phase: string;
  description: string;
  route: string;
  icon: LucideIcon;
  plannedItems: string[];
}

export function PlaceholderPage({
  title,
  phase,
  description,
  route,
  icon: Icon,
  plannedItems,
}: PlaceholderPageProps) {
  return (
    <div className="mx-auto max-w-2xl">
      <div className="rounded-3xl border border-slate-800/80 bg-navy-900/70 p-6 sm:p-10">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
            <Icon className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-navy-800 px-2.5 py-0.5 text-xs font-medium text-emerald-300">
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              {phase}
            </span>
            <p className="mt-1 font-mono text-xs text-slate-400">{route}</p>
          </div>
        </div>

        <h1 className="mt-6 text-2xl font-bold text-white sm:text-3xl">{title}</h1>
        <p className="mt-3 text-sm leading-relaxed text-slate-300 sm:text-base">{description}</p>

        <div className="mt-6 rounded-2xl border border-slate-800 bg-navy-950/70 p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Scheduled for implementation
          </h2>
          <ul className="mt-3 space-y-2 text-sm text-slate-300">
            {plannedItems.map((item) => (
              <li key={item} className="flex items-start gap-2.5">
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-navy-800 px-4 py-2 text-sm font-medium text-slate-200 transition hover:border-emerald-500/40 hover:text-white"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to overview
          </Link>
        </div>
      </div>
    </div>
  );
}
