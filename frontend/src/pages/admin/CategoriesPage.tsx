import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { Category } from '../../types';
import { Palette, Trophy, Medal, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { contrastingInk } from '../../lib/contrast';

const standardCategories = ['Arts – Boys', 'Arts – Girls', 'Sports – Boys', 'Sports – Girls',
  'Track & Field – Boys', 'Track & Field – Girls'];

function CategoryModal({ onClose, existing }: { onClose: () => void; existing?: Category }) {
  useDialogA11y(true, onClose);
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: existing?.name || '',
    description: existing?.description || '',
    color: existing?.color || '#8B5CF6',
    icon: existing?.icon || 'Trophy'
  });

  const mut = useMutation({
    mutationFn: () => existing ? api.put(`/categories/${existing.id}`, form) : api.post('/categories', form),
    onSuccess: () => {
      toast.success(existing ? 'Category updated!' : 'Category created!');
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      onClose();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Failed')
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-2.5 sm:p-4 animate-fade-in" role="dialog" aria-modal="true" aria-label={existing ? 'Edit Category' : 'Add Category'} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md flex flex-col max-h-[90dvh] animate-modal-in overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <h2 className="text-lg sm:text-xl font-bold">{existing ? 'Edit Category' : 'Add Category'}</h2>
          <button type="button" aria-label="Close modal" onClick={onClose} className="p-2 hover:bg-gray-100 rounded-lg"><X size={20} /></button>
        </div>
        <div className="p-4 sm:p-6 space-y-4 mobile-modal-scroll flex-1">
          <div><label htmlFor="cat-name" className="form-label">Name *</label><input id="cat-name" className="form-input" value={form.name} readOnly={!!existing} onChange={e => setForm({...form, name: e.target.value})} /></div>
          <div><label htmlFor="cat-desc" className="form-label">Description</label><textarea id="cat-desc" className="form-input" value={form.description} onChange={e => setForm({...form, description: e.target.value})} rows={3} /></div>
          <div className="grid grid-cols-2 gap-4">
            <div><label htmlFor="cat-color" className="form-label">Color Theme</label><input id="cat-color" type="color" className="w-full h-10 cursor-pointer rounded border border-gray-300" value={form.color} onChange={e => setForm({...form, color: e.target.value})} /></div>
            <div><label htmlFor="cat-icon" className="form-label">Icon</label>
              <select id="cat-icon" className="form-input" value={form.icon} onChange={e => setForm({...form, icon: e.target.value})}>
                <option value="Trophy">Trophy</option><option value="Medal">Medal</option><option value="Palette">Palette</option>
              </select>
            </div>
          </div>
        </div>
        <div className="flex gap-3 px-4 py-3.5 sm:px-6 sm:py-5 border-t shrink-0">
          <button type="button" onClick={onClose} className="flex-1 btn-secondary">Cancel</button>
          <button type="button" onClick={() => mut.mutate()} disabled={!form.name || mut.isPending} className="flex-1 btn-primary">{mut.isPending ? 'Saving...' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}

export function CategoriesPage() {
  const [showModal, setShowModal] = useState<{ show: boolean, edit?: Category }>({ show: false });
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['categories'], queryFn: async () => (await api.get('/categories')).data });

  if (isLoading) return <LoadingSpinner />;
  if (isError) return (
    <div className="card text-center py-8 space-y-3">
      <p className="text-red-600 font-medium">Failed to load categories.</p>
      <button type="button" onClick={() => refetch()} className="btn-secondary btn-sm">Retry</button>
    </div>
  );

  const iconMap: Record<string, any> = { 'Palette': Palette, 'Trophy': Trophy, 'Medal': Medal };
  
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <h2 className="text-2xl font-bold">Categories</h2>
        <p className="text-sm text-gray-500">Standard event divisions</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {data?.filter((c: Category) => standardCategories.includes(c.name)).map((c: Category) => {
          const Icon = iconMap[c.icon] || Trophy;
          return (
            <div key={c.id} className="card relative overflow-hidden group">
              <div className="absolute top-0 right-0 w-32 h-32 -mr-8 -mt-8 opacity-10 rounded-full transition-transform group-hover:scale-150" style={{ backgroundColor: c.color }} />
              <div className="flex items-center gap-4 mb-4">
                <div className="w-12 h-12 rounded-xl flex items-center justify-center shadow-sm" style={{ backgroundColor: c.color, color: contrastingInk(c.color) }}><Icon size={24} /></div>
                <h3 className="text-xl font-bold">{c.name}</h3>
              </div>
              <p className="text-gray-500 mb-6 min-h-[40px] text-sm">{c.description || 'No description provided.'}</p>
              <div className="flex justify-between items-center pt-4 border-t border-gray-100">
                <span className="text-xs font-medium bg-gray-100 text-gray-600 px-2 py-1 rounded-md">Active</span>
                <button onClick={() => setShowModal({ show: true, edit: c })} className="btn-sm btn-secondary">Edit</button>
              </div>
            </div>
          );
        })}
        {!data?.some((c: Category) => standardCategories.includes(c.name)) && <div className="col-span-full card text-center py-12 text-gray-500">No standard categories found.</div>}
      </div>
      {data?.some((c: Category) => !standardCategories.includes(c.name)) && <div className="card space-y-2">
        <h3 className="font-semibold">Legacy categories</h3>
        <p className="text-sm text-gray-500">These categories remain available for historical events that need classification.</p>
        <p className="text-sm">{data.filter((c: Category) => !standardCategories.includes(c.name)).map((c: Category) => c.name).join(', ')}</p>
      </div>}

      {showModal.show && <CategoryModal onClose={() => setShowModal({ show: false })} existing={showModal.edit} />}
    </div>
  );
}
