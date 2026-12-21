import React from 'react';
import { X } from 'lucide-react';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { motionPresets } from '../motion/Transitions';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

export function Modal({ isOpen, onClose, title, children, size = 'md' }: ModalProps) {
  useDialogA11y(isOpen, onClose);
  const reduced = useReducedMotion();

  const sizeClasses = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' };
  return (
    <AnimatePresence>
    {isOpen && <motion.div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <motion.div className="absolute inset-0 bg-black/50" onClick={onClose}
        initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.div variants={motionPresets.dialog} initial={reduced ? false : 'hidden'} animate="visible" exit={reduced ? undefined : 'exit'}
        className={`relative bg-white rounded-2xl shadow-xl w-full ${sizeClasses[size]} max-h-[90dvh] flex flex-col overflow-hidden`}>
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-6 sm:py-5 border-b shrink-0">
          <h2 className="text-base sm:text-lg font-semibold text-gray-900 min-w-0 break-words">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close modal" className="p-2 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 shrink-0 transition-colors">
            <X size={20} />
          </button>
        </div>
        <div className="mobile-modal-scroll p-4 sm:p-6 flex-1">{children}</div>
      </motion.div>
    </motion.div>}
    </AnimatePresence>
  );
}
