export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-6 px-4 py-12 text-center">
      <p className="text-sm font-medium uppercase tracking-widest text-blue-700 dark:text-blue-400">
        Sarkar Saathi
      </p>
      <h1 className="text-3xl font-bold leading-tight">
        Bolo, form bharo
      </h1>
      <p className="text-lg text-neutral-600 dark:text-neutral-300">
        Speak your passport problem in Hindi, Hinglish or English. We fill the
        grievance form and write the complaint for you.
      </p>
      <button
        type="button"
        disabled
        aria-label="Start speaking (coming soon)"
        className="flex h-28 w-28 items-center justify-center rounded-full bg-blue-700 text-white shadow-lg disabled:opacity-60"
      >
        <svg viewBox="0 0 24 24" className="h-12 w-12" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" strokeLinecap="round" />
        </svg>
      </button>
      <p className="text-sm text-neutral-500">Voice input arrives in Stage 1.</p>
    </main>
  );
}
