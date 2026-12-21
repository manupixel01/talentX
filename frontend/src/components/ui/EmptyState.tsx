import React from 'react';
import { Inbox } from 'lucide-react';
export function EmptyState({
  message = 'No data found',
  title,
  description,
  icon: Icon = Inbox,
}: {
  message?: string;
  title?: string;
  description?: string;
  icon?: any;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 text-center text-gray-400 px-4">
      <span className="mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600">
        <Icon size={30} aria-hidden="true" />
      </span>
      <p className="text-lg font-medium text-gray-600">{title || message}</p>
      {description && <p className="text-sm mt-1 max-w-md text-gray-500">{description}</p>}
    </div>
  );
}
