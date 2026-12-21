import { useEffect, useRef } from 'react';
import { useScrollLock } from './useScrollLock';

/**
 * Combines body scroll locking and Escape key dismissal for overlays/dialogs.
 */
export function useDialogA11y(isOpen: boolean, onClose: () => void) {
  useScrollLock(isOpen);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;
    const dialogs = () => Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'));
    const all = dialogs();
    const dialog = all[all.length - 1];
    const previous = document.activeElement as HTMLElement | null;
    const focusable = () => dialog ? Array.from(dialog.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((element) => element.getClientRects().length > 0) : [];

    if (dialog && !dialog.contains(previous)) focusable()[0]?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      const current = dialogs();
      if (dialog && current[current.length - 1] !== dialog) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
      } else if (e.key === 'Tab' && dialog) {
        const elements = focusable();
        const first = elements[0];
        const last = elements[elements.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [isOpen]);
}
