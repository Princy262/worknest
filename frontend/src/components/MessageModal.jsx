import Modal from './Modal';

const MessageModal = ({ title = "That can't be done", message, onClose }) => (
  <Modal title={title} onClose={onClose}>
    <p className="text-sm text-ink mb-6">{message}</p>
    <div className="flex justify-end">
      <button
        onClick={onClose}
        className="rounded-lg bg-primary hover:bg-primary-hover text-white text-sm font-medium px-5 py-2.5 transition-colors"
      >
        OK
      </button>
    </div>
  </Modal>
);

export default MessageModal;