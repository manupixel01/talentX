import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { Event } from '../types';
import toast from 'react-hot-toast';
import { Users, Search, X, CheckCircle, Loader, AlertCircle, UserPlus } from 'lucide-react';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { formatChestNumber } from '../lib/utils';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { motionPresets } from './motion/Transitions';

interface LookedUpStudent {
  id: number;
  name: string;
  chest_number?: string;
  class_course?: string;
  semester?: number;
  prn: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  event: Event;
}

export function GroupRegistrationModal({ isOpen, onClose, event }: Props) {
  const reduced = useReducedMotion();
  const queryClient = useQueryClient();
  const requiredMembers = (event.group_size || 1) - 1; // excluding the leader

  // One input + lookup state per required member slot
  const [slots, setSlots] = useState<{ prn: string; student: LookedUpStudent | null; loading: boolean; error: string }[]>(
    Array.from({ length: requiredMembers }, () => ({ prn: '', student: null, loading: false, error: '' }))
  );
  const [teamName, setTeamName] = useState('');
  const [step, setStep] = useState<'input' | 'confirm'>('input');

  const submitMut = useMutation({
    mutationFn: () => api.post(`/group-registrations/event/${event.id}`, { 
      prns: slots.map(s => s.prn.trim()),
      team_name: teamName.trim()
    }),
    onSuccess: () => {
      toast.success('Group registration created! Waiting for members to accept.');
      queryClient.invalidateQueries({ queryKey: ['student-events'] });
      queryClient.invalidateQueries({ queryKey: ['my-registrations'] });
      handleClose();
    },
    onError: (err: any) => toast.error(err.response?.data?.error || 'Registration failed')
  });

  const handleClose = () => {
    setSlots(Array.from({ length: requiredMembers }, () => ({ prn: '', student: null, loading: false, error: '' })));
    setTeamName('');
    setStep('input');
    onClose();
  };

  const updateSlot = (idx: number, patch: Partial<typeof slots[0]>) => {
    setSlots(prev => prev.map((s, i) => i === idx ? { ...s, ...patch } : s));
  };

  const lookupPRN = async (idx: number) => {
    const prn = slots[idx].prn.trim();
    if (!prn) return;
    updateSlot(idx, { loading: true, error: '', student: null });
    try {
      const { data } = await api.get(`/group-registrations/lookup-prn/${encodeURIComponent(prn)}`);
      // Check for duplicates with other slots
      const isDuplicate = slots.some((s, i) => i !== idx && s.student?.id === data.id);
      if (isDuplicate) {
        updateSlot(idx, { loading: false, error: 'This student is already in another slot', student: null });
      } else {
        updateSlot(idx, { loading: false, student: data });
      }
    } catch (err: any) {
      updateSlot(idx, { loading: false, error: err.response?.data?.error || 'Not found', student: null });
    }
  };

  const allResolved = slots.every(s => s.student !== null) && teamName.trim().length > 0;

  useDialogA11y(isOpen, handleClose);

  return (
    <AnimatePresence>
    {isOpen && <motion.div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Group Registration"
      initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div variants={motionPresets.dialog} initial={reduced ? false : 'hidden'} animate="visible" exit={reduced ? undefined : 'exit'}
        className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90dvh]">
        {/* Header */}
        <div className="tx-role-banner bg-gradient-to-r from-emerald-700 to-teal-600 p-6 text-white shrink-0">
          <div className="flex items-center justify-between mb-1">
            <div className="flex items-center gap-2">
              <Users size={22} />
              <h2 className="text-xl font-bold">Group Registration</h2>
            </div>
            <button type="button" aria-label="Close modal" onClick={handleClose} className="p-1 hover:bg-white/20 rounded-lg transition-colors">
              <X size={20} />
            </button>
          </div>
          <p className="text-emerald-100 text-sm">{event.name}</p>
          <div className="mt-3 flex flex-col gap-2 items-start">
            <div className="inline-flex items-center gap-2 bg-white/15 rounded-full px-3 py-1 text-sm font-medium">
              <Users size={14} />
              Group of {event.group_size} &nbsp;·&nbsp; You + {requiredMembers} member{requiredMembers !== 1 ? 's' : ''}
            </div>
          </div>
        </div>

        {/* Steps indicator */}
        <div className="flex border-b border-gray-100 shrink-0">
          {['Invite Members', 'Confirm'].map((label, i) => (
            <div key={label} className={`flex-1 py-3 text-center text-sm font-medium transition-colors ${
              (i === 0 && step === 'input') || (i === 1 && step === 'confirm')
                ? 'text-emerald-700 border-b-2 border-emerald-600'
                : 'text-gray-400'
            }`}>
              {i + 1}. {label}
            </div>
          ))}
        </div>

        <div className="p-4 sm:p-6 flex-1 mobile-modal-scroll">
          {step === 'input' ? (
            <>
              <p className="text-sm text-gray-500 mb-5">
                Enter a Team Name and the PRN of each group member. They will receive an invitation to accept or decline.
                <strong className="text-gray-700"> You are automatically added as the leader.</strong>
              </p>

              <div className="space-y-4">
                <div>
                  <label htmlFor="group-reg-team-name" className="text-sm font-medium text-gray-700 mb-1.5 block">
                    Team Name *
                  </label>
                  <input
                    id="group-reg-team-name"
                    type="text"
                    value={teamName}
                    onChange={e => setTeamName(e.target.value)}
                    placeholder="e.g. CSE Strikers"
                    className="form-input w-full"
                  />
                </div>

                {slots.map((slot, idx) => (
                  <div key={idx}>
                    <label htmlFor={`group-reg-member-${idx}`} className="text-sm font-medium text-gray-700 mb-1.5 flex items-center gap-1.5">
                      <UserPlus size={14} className="text-emerald-600" />
                      Member {idx + 1} PRN
                    </label>
                    <div className="flex gap-2">
                      <input
                        id={`group-reg-member-${idx}`}
                        type="text"
                        value={slot.prn}
                        onChange={e => updateSlot(idx, { prn: e.target.value, student: null, error: '' })}
                        onKeyDown={e => e.key === 'Enter' && lookupPRN(idx)}
                        placeholder="e.g. PRN2024001"
                        className={`form-input flex-1 ${slot.error ? 'border-red-300 focus:ring-red-400' : slot.student ? 'border-emerald-400 focus:ring-emerald-400' : ''}`}
                      />
                      <button
                        type="button"
                        aria-label={`Look up Member ${idx + 1} PRN`}
                        onClick={() => lookupPRN(idx)}
                        disabled={!slot.prn.trim() || slot.loading}
                        className="btn-secondary px-3 flex items-center gap-1"
                      >
                        {slot.loading ? <Loader size={14} className="animate-spin" /> : <Search size={14} />}
                      </button>
                    </div>
                    {slot.student && (
                      <div className="mt-1.5 flex items-center gap-2 text-sm text-emerald-700 bg-emerald-50 rounded-lg px-3 py-2">
                        <CheckCircle size={14} />
                        <span className="font-medium">{slot.student.name}</span>
                        {slot.student.chest_number && <span className="text-xs text-emerald-500">· Chest {formatChestNumber(slot.student.chest_number)}</span>}
                        {slot.student.class_course && <span className="text-xs text-gray-500">· {slot.student.class_course}</span>}
                        {slot.student.semester && <span className="text-xs text-gray-500">· Sem {slot.student.semester}</span>}
                      </div>
                    )}
                    {slot.error && (
                      <div className="mt-1.5 flex items-center gap-2 text-sm text-red-600 bg-red-50 rounded-lg px-3 py-2">
                        <AlertCircle size={14} />
                        {slot.error}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex gap-3 mt-6">
                <button onClick={handleClose} className="flex-1 btn-secondary">Cancel</button>
                <button
                  onClick={() => setStep('confirm')}
                  disabled={!allResolved}
                  className="flex-1 btn-primary"
                >
                  {allResolved ? 'Review & Confirm →' : `Fill team name & all member PRNs`}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-gray-500 mb-5">
                Review your group before sending invitations. Members will need to <strong>accept</strong> to complete the registration.
              </p>

              <div className="space-y-3 mb-6">
                {/* Team Name Review */}
                <div className="mb-4">
                  <p className="text-sm text-gray-500">Team Name</p>
                  <p className="font-bold text-lg text-emerald-700">{teamName}</p>
                </div>

                {/* Leader */}
                <div className="flex items-center gap-3 p-3 bg-emerald-50 border border-emerald-200 rounded-xl">
                  <div className="w-9 h-9 bg-emerald-600 text-white rounded-full flex items-center justify-center text-sm font-bold">You</div>
                  <div>
                    <p className="font-semibold text-sm text-gray-900">You (Leader)</p>
                    <p className="text-xs text-emerald-600">Automatically registered</p>
                  </div>
                  <CheckCircle size={16} className="ml-auto text-emerald-600" />
                </div>

                {/* Members */}
                {slots.map((slot, idx) => slot.student && (
                  <div key={idx} className="flex items-center gap-3 p-3 bg-gray-50 border border-gray-200 rounded-xl">
                    <div className="w-9 h-9 bg-gray-300 text-gray-700 rounded-full flex items-center justify-center text-sm font-bold">
                      {slot.student.name.charAt(0)}
                    </div>
                    <div>
                      <p className="font-semibold text-sm text-gray-900">{slot.student.name}</p>
                      <p className="text-xs text-gray-500">PRN: {slot.prn}</p>
                    </div>
                    <span className="ml-auto text-xs bg-amber-100 text-amber-700 font-medium px-2 py-0.5 rounded-full">Pending invite</span>
                  </div>
                ))}
              </div>

              <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-sm text-amber-800 mb-5">
                <strong>Note:</strong> If any member declines, the entire group registration will be cancelled and you'll need to start over.
              </div>

              <div className="flex gap-3">
                <button onClick={() => setStep('input')} className="flex-1 btn-secondary">← Go Back</button>
                <button
                  onClick={() => submitMut.mutate()}
                  disabled={submitMut.isPending}
                  className="flex-1 btn-primary flex items-center justify-center gap-2"
                >
                  {submitMut.isPending ? <><Loader size={14} className="animate-spin" /> Sending...</> : 'Send Invitations 🚀'}
                </button>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>}
    </AnimatePresence>
  );
}
