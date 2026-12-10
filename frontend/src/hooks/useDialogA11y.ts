import { useEffect } from 'react';
import { useScrollLock } from './useScrollLock';

/**
 * Combines body scroll locking and Escape key dismissal for overlays/dialogs.
 */
export function useDialogA11y(isOpen: boolean, onClose: () => void) {
  useScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);
}
