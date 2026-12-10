import { useEffect, useState } from 'react';
import api from '../../api/axios';
import Modal from '../../components/Modal';
import StatusBadge from '../../components/StatusBadge';
import { EMPLOYMENT_STATUS, ROLE_LABELS, POSITION_KIND_LABELS } from '../../constants';
import { getInitials, formatDateTime } from '../../utils/format';
import { describePosition } from '../../utils/position';

const Row = ({ label, value }) => (
  <div className="flex justify-between gap-4 px-4 py-3 text-sm">
    <dt className="text-muted">{label}</dt>
    <dd className="font-medium text-ink text-right wrap-break-word">{value || '-'}</dd>
  </div>
);

const EmployeeDetailsModal = ({ employee, canManage, canMove, onEdit, onMove, onDeactivate, onClose }) => {
  // "id" records whose history this is, so "loading" can be worked out
  const [history, setHistory] = useState({ id: null, items: [], failed: false });
  const loading = history.id !== employee._id;

  useEffect(() => {
    let cancelled = false;

    api
      .get(`/users/${employee._id}/history`)
      .then((res) => {
        if (!cancelled) setHistory({ id: employee._id, items: res.data.history, failed: false });
      })
      .catch(() => {
        if (!cancelled) setHistory({ id: employee._id, items: [], failed: true });
      });

    return () => {
      cancelled = true;
    };
  }, [employee._id]);

  return (
    <Modal title="Employee details" onClose={onClose} size="lg">
      <div className="flex items-center gap-4 mb-5">
        <span className="h-14 w-14 shrink-0 rounded-full bg-accent text-dark text-lg font-semibold flex items-center justify-center">
          {getInitials(employee.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold text-dark truncate">{employee.name}</p>
          <p className="text-sm text-muted">
            {ROLE_LABELS[employee.role]}
            {employee.designation && employee.designation !== ROLE_LABELS[employee.role]
              ? ` · ${employee.designation}`
              : ''}
          </p>
        </div>
        <StatusBadge status={employee.employmentStatus} />
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        <dl className="border border-line rounded-xl divide-y divide-line">
          <Row label="Employee ID" value={employee.employeeId} />
          <Row label="Username" value={employee.username} />
          <Row label="Email" value={employee.email} />
          <Row label="Department" value={employee.department?.name} />
          <Row label="Team" value={employee.team?.name} />
          <Row label="Reports to" value={employee.reportingManager?.name} />
        </dl>

        <dl className="border border-line rounded-xl divide-y divide-line self-start">
          <Row label="Phone" value={employee.contact?.phone} />
          <Row label="Address" value={employee.contact?.address} />
          <Row label="Emergency contact" value={employee.contact?.emergencyContact} />
        </dl>
      </div>

      {/* Position history */}
      <div className="mt-6">
        <h3 className="text-sm font-semibold text-dark mb-2">Position history</h3>
        {loading ? (
          <p className="text-sm text-muted">Loading...</p>
        ) : history.failed ? (
          <p className="text-sm text-muted">The history could not be loaded.</p>
        ) : history.items.length === 0 ? (
          <p className="text-sm text-muted">No history recorded yet.</p>
        ) : (
          <ul className="border border-line rounded-xl divide-y divide-line">
            {history.items.map((item) => (
              <li key={item._id} className="px-4 py-3">
                <p className="text-sm font-medium text-dark">{POSITION_KIND_LABELS[item.kind] || 'Changed'}</p>
                <p className="text-sm text-ink">
                  {item.from ? `${describePosition(item.from)} → ` : ''}
                  {describePosition(item.to)}
                </p>
                <p className="text-xs text-muted">
                  {formatDateTime(item.createdAt)} · by {item.actorName}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canManage && (
        <div className="flex flex-wrap justify-end gap-3 mt-6">
          {employee.employmentStatus !== EMPLOYMENT_STATUS.INACTIVE && (
            <button
              onClick={onDeactivate}
              className="rounded-lg border border-status-inactive-text text-status-inactive-text hover:bg-status-inactive-soft text-sm font-medium px-5 py-2.5"
            >
              Deactivate
            </button>
          )}
          {canMove && (
            <button
              onClick={onMove}
              className="rounded-lg border border-primary text-primary hover:bg-primary hover:text-white text-sm font-medium px-5 py-2.5 transition-colors"
            >
              Change position
            </button>
          )}
          <button
            onClick={onEdit}
            className="rounded-lg bg-primary hover:bg-primary-hover text-white text-sm font-medium px-5 py-2.5 transition-colors"
          >
            Edit
          </button>
        </div>
      )}
    </Modal>
  );
};

export default EmployeeDetailsModal;