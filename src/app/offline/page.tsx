import Link from "next/link";

export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-slate-50 p-6 text-center">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
          Offline Mode
        </p>
        <h1 className="mt-2 text-xl font-semibold text-slate-900">
          You are currently offline
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          MSFinance requires an active internet connection to keep your family
          balances, budgets, and transactions accurate.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-teal-800"
        >
          Retry Connection
        </Link>
      </div>
    </main>
  );
}
