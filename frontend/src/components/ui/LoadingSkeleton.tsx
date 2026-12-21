export function LoadingSkeleton() {
  return (
    <div className="space-y-5" role="status" aria-label="Loading page">
      <div className="tx-skeleton h-7 w-48 max-w-full rounded-lg" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => <div key={index} className="tx-skeleton h-24 rounded-2xl" />)}
      </div>
      <div className="tx-skeleton h-48 rounded-2xl" />
      <span className="sr-only">Loading...</span>
    </div>
  );
}
