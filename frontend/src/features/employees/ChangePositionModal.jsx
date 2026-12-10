import { useState } from 'react';
import { useSelector } from 'react-redux';
import api from '../../api/axios';
import Modal from '../../components/Modal';
import SelectField from '../../components/SelectField';
import { ROLES, ROLE_LABELS, POSITION_KIND_LABELS, getCreatableRoles } from '../../constants';
import { describePosition } from '../../utils/position';

const ChangePositionModal = ({ employee, departments, teams, onClose, onSaved }) => {
  const { user: actor } = useSelector((state) => state.auth);
  const isCompanyHead = actor.role === ROLES.COMPANY_HEAD;
  const roleOptions = getCreatableRoles(actor.role);

  const [form, setForm] = useState({
    role: roleOptions.includes(employee.role) ? employee.role : roleOptions[roleOptions.length - 1],
    department: employee.department?._id || '',
    team: employee.team?._id || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({
      ...prev,
      [name]: value,
      ...(name === 'role' || name === 'department' ? { team: '' } : {}), // a new role or department clears the team
    }));
  };

  // A Department Head works only inside their own department
  const departmentChoices = isCompanyHead ? departments : actor.department ? [actor.department] : [];
  const vacantDepartments = departmentChoices.filter((d) => !d.head || d.head._id === employee._id);
  const vacantTeams = teams.filter((t) => !t.manager || t.manager._id === employee._id);
  const teamsOfDepartment = teams.filter((t) => t.department?._id === form.department);

  const buildBody = () => {
    if (form.role === ROLES.DEPT_HEAD) return { role: form.role, department: form.department };
    if (form.role === ROLES.TEAM_MANAGER) return { role: form.role, team: form.team };
    return form.team ? { role: form.role, team: form.team } : { role: form.role, department: form.department };
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (form.role === ROLES.DEPT_HEAD && !form.department) return setError('Choose the department they will lead.');
    if (form.role === ROLES.TEAM_MANAGER && !form.team) return setError('Choose the team they will manage.');
    if (form.role === ROLES.EMPLOYEE && !form.team && !form.department) return setError('Choose a department.');

    setSaving(true);
    try {
      const { data } = await api.put(`/users/${employee._id}/position`, buildBody());
      onSaved(`${employee.name}: ${POSITION_KIND_LABELS[data.kind] || 'Position changed'}.`);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not change the position.');
    } finally {
      setSaving(false);
    }
  };

  const current = describePosition({
    role: employee.role,
    department: employee.department?.name,
    team: employee.team?.name,
  });

  return (
    <Modal title={`Change position: ${employee.name}`} onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-status-inactive/30 bg-status-inactive-soft px-4 py-3 text-sm text-status-inactive-text"
          >
            {error}
          </div>
        )}

        <p className="rounded-lg bg-accent/30 px-4 py-3 text-sm text-dark">Now: {current}</p>

        <SelectField label="New role" id="role" name="role" value={form.role} onChange={handleChange}>
          {roleOptions.map((role) => (
            <option key={role} value={role}>
              {ROLE_LABELS[role]}
            </option>
          ))}
        </SelectField>

        {form.role === ROLES.DEPT_HEAD && (
          <SelectField
            label="Department to lead"
            id="department"
            name="department"
            value={form.department}
            onChange={handleChange}
            hint={vacantDepartments.length === 0 ? 'Every department already has a head.' : undefined}
          >
            <option value="">Choose a department</option>
            {vacantDepartments.map((d) => (
              <option key={d._id} value={d._id}>
                {d.name}
              </option>
            ))}
          </SelectField>
        )}

        {form.role === ROLES.TEAM_MANAGER && (
          <SelectField
            label="Team to manage"
            id="team"
            name="team"
            value={form.team}
            onChange={handleChange}
            hint={vacantTeams.length === 0 ? 'Every team already has a manager.' : undefined}
          >
            <option value="">Choose a team</option>
            {vacantTeams.map((t) => (
              <option key={t._id} value={t._id}>
                {t.name} ({t.department?.name})
              </option>
            ))}
          </SelectField>
        )}

        {form.role === ROLES.EMPLOYEE && (
          <div className="grid gap-4 sm:grid-cols-2">
            <SelectField
              label="Department"
              id="department"
              name="department"
              value={form.department}
              onChange={handleChange}
              disabled={!isCompanyHead}
            >
              <option value="">Choose a department</option>
              {departmentChoices.map((d) => (
                <option key={d._id} value={d._id}>
                  {d.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="Team (optional)"
              id="team"
              name="team"
              value={form.team}
              onChange={handleChange}
              disabled={!form.department}
            >
              <option value="">No team (department only)</option>
              {teamsOfDepartment.map((t) => (
                <option key={t._id} value={t._id}>
                  {t.name}
                </option>
              ))}
            </SelectField>
          </div>
        )}

        <p className="text-xs text-muted">
          If this person leads a department or manages a team now, that position becomes empty. Who people
          report to is updated automatically, and the change is recorded in the audit log.
        </p>

        <div className="flex justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-line text-ink hover:bg-background text-sm font-medium px-5 py-2.5"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-60 text-white text-sm font-medium px-5 py-2.5 transition-colors"
          >
            {saving ? 'Saving...' : 'Change position'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default ChangePositionModal;