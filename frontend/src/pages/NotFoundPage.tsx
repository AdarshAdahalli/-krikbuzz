import { Compass } from 'lucide-react';
import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[#26364D] bg-[#152238] text-[#20D995]">
        <Compass className="h-7 w-7" aria-hidden="true" />
      </div>
      <h1 className="mt-5 text-2xl font-bold text-[#F8FAFC]">Page not found</h1>
      <p className="mt-2 text-sm text-[#94A3B8]">
        The page you requested does not exist in Krikbuzz Live.
      </p>
      <Link
        to="/"
        className="mt-6 inline-flex rounded-xl bg-[#20D995] px-5 py-2.5 text-sm font-bold text-[#080F1E] transition hover:bg-[#20D995]/90"
      >
        Return to Live Match
      </Link>
    </div>
  );
}
