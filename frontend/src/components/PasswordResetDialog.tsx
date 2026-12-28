import { useState } from 'react';
import { Modal } from './ui/Modal';

export function PasswordResetDialog({ name, onClose, onReset, pending }: {
  name: string;
  onClose: () => void;
  onReset: (password: string) => void;
  pending: boolean;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  return <Modal isOpen onClose={onClose} title="Reset password" size="sm">
    <form className="space-y-4" onSubmit={event => {
      event.preventDefault();
      if (password !== confirm) { setError('Passwords do not match'); return; }
      setError('');
      onReset(password);
    }}>
      <p className="text-sm text-gray-600">Set a new password for {name}. Existing sessions will be signed out.</p>
      <label className="form-label">New password
        <input className="form-input" type="password" autoComplete="new-password" minLength={6} required value={password} onChange={e => setPassword(e.target.value)} />
      </label>
      <label className="form-label">Confirm password
        <input className="form-input" type="password" autoComplete="new-password" required value={confirm} onChange={e => setConfirm(e.target.value)} />
      </label>
      {error && <p role="alert" className="text-red-600 text-sm">{error}</p>}
      <div className="flex gap-2 justify-end">
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={pending}>Reset password</button>
      </div>
    </form>
  </Modal>;
}
