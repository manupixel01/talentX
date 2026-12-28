import { Modal } from './ui/Modal';
import toast from 'react-hot-toast';

export function TemporaryCredentialDialog({ username, password, onClose }: {
  username: string;
  password: string;
  onClose: () => void;
}) {
  return (
    <Modal isOpen onClose={onClose} title="Temporary sign-in details" size="sm">
      <div className="space-y-4">
        <p className="text-sm text-gray-600">Share these details securely with the student. The password is shown only once.</p>
        {username && <p className="break-all"><strong>Username</strong><br /><code>{username}</code></p>}
        <p className="break-all"><strong>Temporary password</strong><br /><code>{password}</code></p>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary" onClick={async () => {
            try {
              await navigator.clipboard.writeText(username ? `Username: ${username}\nTemporary password: ${password}` : password);
              toast.success('Copied');
            } catch { toast.error('Copy unavailable. Select the details to copy them.'); }
          }}>Copy details</button>
          <button type="button" className="btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </Modal>
  );
}
