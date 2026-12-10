export function LoadingSpinner({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const s = { sm: 'h-4 w-4', md: 'h-8 w-8', lg: 'h-12 w-12' };
  return (
    <div className="flex items-center justify-center p-8" role="status" aria-label="Loading">
      <div className={`${s[size]} animate-spin rounded-full border-4 border-gray-200 border-t-indigo-600`} />
      <span className="sr-only">Loading...</span>
    </div>
  );
}
