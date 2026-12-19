import { useState } from 'react';
import { useSelector } from 'react-redux';
import api from '../../api/axios';
import Modal from '../../components/Modal';
import FormField from '../../components/FormField';
import SelectField from '../../components/SelectField';
import GeneratePasswordField from '../../components/GeneratePasswordField';
import CopyRow from '../../components/CopyRow';
import { generatePassword } from '../../utils/passwordGenerator';
import {
  ROLES,
  ROLE_LABELS,
  EMPLOYMENT_STATUS,
  STATUS_LABELS,
  getCreatableRoles,
} from '../../constants';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMPLOYEE_ID_PATTERN = /^[A-Za-z0-9]+$/;
const INVITE_HOURS = 48; // matches backend/utils/invitations.js

// Used for both 'Add employee' (mode='add') and 'Edit' (mode='edit').
const EmployeeFormModal = ({ mode, employee, departments, teams, onClose, onSaved }) => {
  const { user: actor } = useSelector((state) => state.auth);
  const isEdit = mode === 'edit';
  const roleOptions = getCreatableRoles(actor.role);
  const canInvite = !actor.company?.isDemo; // invitations are switched off in the demo

  const [form, setForm] = useState(() =>
    isEdit
      ? {
          name: employee.name,
          email: employee.email,
          employeeId: employee.employeeId || '',
          designation: employee.designation || '',
          employmentStatus: employee.employmentStatus,
          phone: employee.contact?.phone || '',
          address: employee.contact?.address || '',
          emergencyContact: employee.contact?.emergencyContact || '',
        }
      : {
          name: '',
          email: '',
          employeeId: '',
          designation: '',
          role: roleOptions[roleOptions.length - 1], // the lowest role is the default
          // A Dept Head always adds people to their own department
          department: actor.role === ROLES.DEPT_HEAD ? actor.department?._id || '' : '',
          team: '',
          phone: '',
          address: '',
          emergencyContact: '',
        }
  );
  const [password, setPassword] = useState(() => (isEdit ? '' : generatePassword()));
  const [method, setMethod] = useState('password'); // 'password' = a temporary password, 'invite' = an emailed link
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null); // what the result window shows after 'Create'

  const inviting = !isEdit && canInvite && method === 'invite';

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm((prev) => ({
      ...prev,
      [name]: value,
      // Changing the role or the department clears the team picked before
      ...(name === 'role' || name === 'department' ? { team: '' } : {}),
    }));
  };

  // ----- What the dropdowns offer (add mode) -----
  const departmentsWithoutHead = departments.filter((d) => !d.head);
  const teamsWithoutManager = teams.filter((t) => !t.manager);
  const teamsInDepartment = teams.filter((t) => t.department?._id === form.department);

  const validate = () => {
    if (!form.name.trim()) return 'Name is required.';
    if (!EMAIL_PATTERN.test(form.email.trim())) return 'Enter a valid email address.';
    if (!EMPLOYEE_ID_PATTERN.test(form.employeeId.trim())) {
      return 'Employee ID can contain letters and numbers only.';
    }
    if (isEdit) return '';

    if (!inviting && password.length < 8) return 'The temporary password must be at least 8 characters.';
    if (form.role === ROLES.DEPT_HEAD && !form.department) return 'Choose the department this person will head.';
    if (form.role === ROLES.TEAM_MANAGER && !form.team) return 'Choose the team this person will manage.';
    if (form.role === ROLES.EMPLOYEE && actor.role === ROLES.COMPANY_HEAD && !form.department) {
      return 'Choose a department.';
    }
    return '';
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const problem = validate();
    if (problem) return setError(problem);

    setSaving(true);
    try {
      if (isEdit) {
        const body = {
          name: form.name.trim(),
          email: form.email.trim(),
          employeeId: form.employeeId.trim(),
          designation: form.designation.trim(),
          contact: {
            phone: form.phone.trim(),
            address: form.address.trim(),
            emergencyContact: form.emergencyContact.trim(),
          },
        };
        // Only send the status when it really changed (the backend refuses 'INACTIVE' here)
        if (form.employmentStatus !== employee.employmentStatus) {
          body.employmentStatus = form.employmentStatus;
        }

        await api.put(`/users/${employee._id}`, body);
        onSaved('Changes saved.');
      } else {
        const contact = {};
        if (form.phone.trim()) contact.phone = form.phone.trim();
        if (form.address.trim()) contact.address = form.address.trim();
        if (form.emergencyContact.trim()) contact.emergencyContact = form.emergencyContact.trim();

        const body = {
          name: form.name.trim(),
          email: form.email.trim(),
          employeeId: form.employeeId.trim(),
          role: form.role,
          contact,
        };
        if (inviting) body.invite = true; // no password: the person chooses their own from the emailed link
        else body.password = password;
        if (form.designation.trim()) body.designation = form.designation.trim();

        // Send only what the backend needs for this role
        if (form.role === ROLES.DEPT_HEAD) {
          body.department = form.department;
        } else if (form.role === ROLES.TEAM_MANAGER) {
          body.team = form.team;
        } else if (form.team) {
          body.team = form.team;
        } else if (form.department) {
          body.department = form.department;
        }

        const { data } = await api.post('/users', body);
        setCreated(
          inviting
            ? {
                invited: true,
                sent: Boolean(data.invitation?.sent),
                name: data.user.name,
                email: data.user.email,
                username: data.user.username,
              }
            : {
                name: data.user.name,
                email: data.user.email,
                username: data.user.username,
                password,
              }
        );
      }
    } catch (err) {
      setError(
        err.response?.status === 409
          ? 'An account with this email, employee ID or username already exists.'
          : err.response?.data?.message || 'Could not save. Please try again.'
      );
    } finally {
      setSaving(false);
    }
  };

  // ----- After 'Create' with an invitation -----
  if (created?.invited) {
    const finish = () =>
      onSaved(
        created.sent
          ? `Invitation sent to ${created.email}.`
          : `Account created for ${created.name}. The invitation email could not be sent.`
      );

    return (
      <Modal title={created.sent ? 'Invitation sent' : 'Account created, invitation not sent'} onClose={finish}>
        {created.sent ? (
          <p className="text-sm text-muted mb-4">
            We emailed {created.name} a link to choose their own password. It works once and expires in{' '}
            {INVITE_HOURS} hours. Check the address below: anyone who opens the link can set the password.
            They show as Invited in the table until they accept.
          </p>
        ) : (
          <div
            role="alert"
            className="mb-4 rounded-lg border border-status-inactive/30 bg-status-inactive-soft px-4 py-3 text-sm text-status-inactive-text"
          >
            The account was created, but the invitation email could not be sent. Use the Resend invitation
            icon on their row in the table, or reset their password to give them a temporary one.
          </div>
        )}
        <div className="border border-line rounded-xl divide-y divide-line mb-6">
          <CopyRow label="Email" value={created.email} />
          <CopyRow label="Username" value={created.username} />
        </div>
        <div className="flex justify-end">
          <button
            onClick={finish}
            className="rounded-lg bg-primary hover:bg-primary-hover text-white text-sm font-medium px-5 py-2.5 transition-colors"
          >
            Done
          </button>
        </div>
      </Modal>
    );
  }

  // ----- After 'Create' with a temporary password: show the new login details once -----
  if (created) {
    const finish = () => onSaved(`Account created for ${created.name}.`);

    return (
      <Modal title="Account created" onClose={finish}>
        <p className="text-sm text-muted mb-4">
          Share these details with {created.name} securely. The password is shown only now, and they must
          change it the first time they log in.
        </p>
        <div className="border border-line rounded-xl divide-y divide-line mb-6">
          <CopyRow label="Email" value={created.email} />
          <CopyRow label="Username" value={created.username} />
          <CopyRow label="Temporary password" value={created.password} mono />
        </div>
        <div className="flex justify-end">
          <button
            onClick={finish}
            className="rounded-lg bg-primary hover:bg-primary-hover text-white text-sm font-medium px-5 py-2.5 transition-colors"
          >
            Done
          </button>
        </div>
      </Modal>
    );
  }

  const statusOptions = [EMPLOYMENT_STATUS.ACTIVE, EMPLOYMENT_STATUS.ON_LEAVE];
  if (isEdit && employee.employmentStatus === EMPLOYMENT_STATUS.INACTIVE) {
    statusOptions.unshift(EMPLOYMENT_STATUS.INACTIVE);
  }

  return (
    <Modal title={isEdit ? `Edit ${employee.name}` : 'Add employee'} onClose={onClose} size="lg">
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="rounded-lg border border-status-inactive/30 bg-status-inactive-soft px-4 py-3 text-sm text-status-inactive-text"
          >
            {error}
          </div>
        )}

        {isEdit && (
          <p className="text-xs text-muted">
            Role, department and team can't be changed here. Changing the name or employee ID also updates
            the username.
            {employee.inviteStatus &&
              ' Changing the email cancels the invitation that was sent to the old address, so resend it afterwards.'}
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Full name" id="name" name="name" value={form.name} onChange={handleChange} required />
          <FormField label="Email" id="email" name="email" type="email" value={form.email} onChange={handleChange} required />
          <FormField
            label="Employee ID"
            id="employeeId"
            name="employeeId"
            value={form.employeeId}
            onChange={handleChange}
            placeholder="Letters and numbers, e.g. 123"
            required
          />
          <FormField label="Designation" id="designation" name="designation" value={form.designation} onChange={handleChange} placeholder="e.g. Frontend Developer" />
        </div>

        {/* ----- Edit: status ----- */}
        {isEdit && (
          <SelectField label="Status" id="employmentStatus" name="employmentStatus" value={form.employmentStatus} onChange={handleChange}>
            {statusOptions.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </SelectField>
        )}

        {/* ----- Add: role, where the person belongs, and how they get access ----- */}
        {!isEdit && (
          <>
            {roleOptions.length > 1 && (
              <SelectField label="Role" id="role" name="role" value={form.role} onChange={handleChange}>
                {roleOptions.map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
              </SelectField>
            )}

            {/* A Team Manager adds people to their own team automatically */}
            {actor.role === ROLES.TEAM_MANAGER && (
              <p className="rounded-lg bg-accent/30 px-4 py-3 text-sm text-dark">
                This person will join your team{actor.team?.name ? `: ${actor.team.name}` : ''}.
              </p>
            )}

            {/* Department head: pick a department that has no head yet */}
            {form.role === ROLES.DEPT_HEAD && (
              <SelectField
                label="Department to lead"
                id="department"
                name="department"
                value={form.department}
                onChange={handleChange}
                hint={
                  departmentsWithoutHead.length === 0
                    ? 'Every department already has a head. Create a new department first.'
                    : undefined
                }
              >
                <option value="">Choose a department</option>
                {departmentsWithoutHead.map((d) => (
                  <option key={d._id} value={d._id}>
                    {d.name}
                  </option>
                ))}
              </SelectField>
            )}

            {/* Team manager: pick a team that has no manager yet */}
            {form.role === ROLES.TEAM_MANAGER && (
              <SelectField
                label="Team to manage"
                id="team"
                name="team"
                value={form.team}
                onChange={handleChange}
                hint={
                  teamsWithoutManager.length === 0
                    ? 'Every team already has a manager. Create a new team first.'
                    : undefined
                }
              >
                <option value="">Choose a team</option>
                {teamsWithoutManager.map((t) => (
                  <option key={t._id} value={t._id}>
                    {t.name} ({t.department?.name})
                  </option>
                ))}
              </SelectField>
            )}

            {/* Employee added by a Company Head: department, then an optional team */}
            {form.role === ROLES.EMPLOYEE && actor.role === ROLES.COMPANY_HEAD && (
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField label="Department" id="department" name="department" value={form.department} onChange={handleChange}>
                  <option value="">Choose a department</option>
                  {departments.map((d) => (
                    <option key={d._id} value={d._id}>
                      {d.name}
                    </option>
                  ))}
                </SelectField>
                <SelectField label="Team (optional)" id="team" name="team" value={form.team} onChange={handleChange} disabled={!form.department}>
                  <option value="">No team yet</option>
                  {teamsInDepartment.map((t) => (
                    <option key={t._id} value={t._id}>
                      {t.name}
                    </option>
                  ))}
                </SelectField>
              </div>
            )}

            {/* Employee added by a Dept Head: an optional team in their department */}
            {form.role === ROLES.EMPLOYEE && actor.role === ROLES.DEPT_HEAD && (
              <SelectField label="Team (optional)" id="team" name="team" value={form.team} onChange={handleChange}>
                <option value="">No team yet (department only)</option>
                {teamsInDepartment.map((t) => (
                  <option key={t._id} value={t._id}>
                    {t.name}
                  </option>
                ))}
              </SelectField>
            )}

            {/* How does the new person get access? */}
            <fieldset>
              <legend className="text-sm font-medium text-ink mb-2">How do they get access?</legend>
              <div className="space-y-2">
                <label className="flex items-start gap-2 text-sm text-ink">
                  <input
                    type="radio"
                    name="method"
                    value="password"
                    checked={method === 'password'}
                    onChange={() => setMethod('password')}
                    className="mt-1 accent-primary"
                  />
                  <span>
                    <span className="font-medium">Give them a temporary password</span>
                    <span className="block text-xs text-muted">
                      You see it once and share it yourself. They must change it when they first log in.
                    </span>
                  </span>
                </label>
                <label className={`flex items-start gap-2 text-sm text-ink ${canInvite ? '' : 'opacity-50'}`}>
                  <input
                    type="radio"
                    name="method"
                    value="invite"
                    checked={method === 'invite' && canInvite}
                    onChange={() => setMethod('invite')}
                    disabled={!canInvite}
                    className="mt-1 accent-primary"
                  />
                  <span>
                    <span className="font-medium">Email them an invitation link</span>
                    <span className="block text-xs text-muted">
                      They choose their own password from a link that works once and expires in {INVITE_HOURS}{' '}
                      hours. You never see a password.
                      {!canInvite && ' Switched off in the demo.'}
                    </span>
                  </span>
                </label>
              </div>
            </fieldset>

            {inviting ? (
              <p className="rounded-lg bg-accent/30 px-4 py-3 text-sm text-dark">
                An email goes to the address above. Check it carefully: anyone who opens the link can set the
                password for this account.
              </p>
            ) : (
              <GeneratePasswordField value={password} onChange={setPassword} />
            )}
          </>
        )}

        {/* ----- Contact information (optional) ----- */}
        <div>
          <p className="text-sm font-medium text-ink mb-3">Contact information (optional)</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Phone" id="phone" name="phone" value={form.phone} onChange={handleChange} />
            <FormField label="Emergency contact" id="emergencyContact" name="emergencyContact" value={form.emergencyContact} onChange={handleChange} placeholder="Name and phone number" />
            <div className="sm:col-span-2">
              <FormField label="Address" id="address" name="address" value={form.address} onChange={handleChange} />
            </div>
          </div>
        </div>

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
            {saving ? 'Saving...' : isEdit ? 'Save changes' : inviting ? 'Send invitation' : 'Create account'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default EmployeeFormModal;