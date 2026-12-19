import Modal from './Modal';

const tones = {
  danger: 'bg-status-inactive-text hover:opacity-90',
  primary: 'bg-primary hover:bg-primary-hover',
};

// 'Are you sure?' window. The confirm button is red by default and teal for harmless actions.
const ConfirmDialog = ({ title, message, confirmLabel, busy, tone = 'danger', onConfirm, onCancel }) => (
  <Modal title={title} onClose={onCancel}>
    <p className="text-sm text-ink mb-6">{message}</p>
    <div className="flex justify-end gap-3">
      <button
        onClick={onCancel}
        className="rounded-lg border border-line text-ink hover:bg-background text-sm font-medium px-5 py-2.5"
      >
        Cancel
      </button>
      <button
        onClick={onConfirm}
        disabled={busy}
        className={`rounded-lg ${tones[tone]} disabled:opacity-60 text-white text-sm font-medium px-5 py-2.5 transition-colors`}
      >
        {busy ? 'Working...' : confirmLabel}
      </button>
    </div>
  </Modal>
);

export default ConfirmDialog;