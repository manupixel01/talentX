import React, { useState } from 'react';
import { Filter, X } from 'lucide-react';
import { SearchInput } from './SearchInput';

export type FilterOption = { label: string; value: string };

export type FilterConfig = {
  key: string;
  label: string;
  options: FilterOption[];
};

interface Props {
  search: string;
  onSearchChange: (val: string) => void;
  filters: FilterConfig[];
  activeFilters: Record<string, string>;
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
  totalResults?: number;
  searchPlaceholder?: string;
}

export function FilterPanel({
  search, onSearchChange, filters, activeFilters, onFilterChange, onClearFilters, totalResults, searchPlaceholder = "Search..."
}: Props) {
  const [isExpanded, setIsExpanded] = useState(false);
  const activeCount = Object.values(activeFilters).filter(v => v !== '').length + (search ? 1 : 0);

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden mb-4">
      {/* Top Bar: Search + Toggle */}
      <div className="p-3 sm:p-4 border-b border-gray-100 flex flex-col sm:flex-row gap-3 justify-between items-center bg-gray-50/50">
        <div className="w-full sm:w-80">
          <SearchInput value={search} onChange={onSearchChange} placeholder={searchPlaceholder} />
        </div>
        
        <div className="flex items-center gap-3 w-full sm:w-auto">
          {totalResults !== undefined && (
            <span className="text-sm font-medium text-gray-500 bg-gray-100 px-3 py-1.5 rounded-lg shrink-0">
              {totalResults} Result{totalResults !== 1 ? 's' : ''}
            </span>
          )}
          
          <button 
            onClick={() => setIsExpanded(!isExpanded)} 
            className={`btn-secondary flex-1 sm:flex-none flex items-center justify-center gap-2 ${activeCount > 0 ? 'border-indigo-300 bg-indigo-50 text-indigo-700' : ''}`}
          >
            <Filter size={16} />
            Filters {activeCount > 0 && <span className="bg-indigo-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">{activeCount}</span>}
          </button>
        </div>
      </div>

      {/* Expanded Filters Section */}
      {isExpanded && (
        <div className="p-4 bg-white animate-fade-in">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {filters.map(f => (
              <div key={f.key} className="flex flex-col gap-1.5">
                <label htmlFor={`filter-${f.key}`} className="text-xs font-semibold text-gray-600 uppercase tracking-wider">{f.label}</label>
                <select 
                  id={`filter-${f.key}`}
                  className="form-input text-base sm:text-sm py-2"
                  value={activeFilters[f.key] || ''}
                  onChange={(e) => onFilterChange(f.key, e.target.value)}
                >
                  <option value="">All</option>
                  {f.options.map(o => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          
          {/* Active Filter Indicators & Clear Button */}
          {activeCount > 0 && (
            <div className="mt-4 pt-4 border-t border-gray-100 flex flex-wrap items-center gap-2">
              <span className="text-sm text-gray-500 mr-2">Active:</span>
              
              {search && (
                <span className="inline-flex items-center gap-1 bg-gray-100 text-gray-700 text-xs font-medium px-2 py-1 rounded-md">
                  Search: {search}
                  <button type="button" aria-label="Clear search filter" onClick={() => onSearchChange('')} className="hover:text-red-500"><X size={12} /></button>
                </span>
              )}
              
              {filters.map(f => {
                const val = activeFilters[f.key];
                if (!val) return null;
                const optionLabel = f.options.find(o => o.value === val)?.label || val;
                return (
                  <span key={f.key} className="inline-flex items-center gap-1 bg-indigo-50 text-indigo-700 border border-indigo-100 text-xs font-medium px-2 py-1 rounded-md">
                    {f.label}: {optionLabel}
                    <button type="button" aria-label={`Clear ${f.label} filter`} onClick={() => onFilterChange(f.key, '')} className="hover:text-red-500"><X size={12} /></button>
                  </span>
                );
              })}
              
              <button 
                onClick={onClearFilters}
                className="ml-auto text-sm text-red-600 hover:text-red-700 font-medium px-2"
              >
                Clear All
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
