import User from '../models/User.js';
import Department from '../models/Department.js';
import Team from '../models/Team.js';
import AuditLog from '../models/AuditLog.js';
import {
  ROLES,
  ROLE_LEVELS,
  EMPLOYMENT_STATUS,
  AUDIT_ACTIONS,
  AUDIT_TARGET_TYPES,
} from '../utils/constants.js';
import { canAccessUser, canManageUser, canCreateRole } from '../utils/accessScope.js';
import { logAudit } from '../utils/audit.js';
import { recomputeReportingManagers } from '../utils/hierarchy.js';
import { isId } from '../utils/validators.js';

const sameId = (a, b) => String(a ?? '') === String(b ?? '');
const given = (value) => value !== undefined && value !== null && value !== '';
const compact = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));

// ------------------------------------------------------------------
// CHANGE A POSITION   PUT /api/users/:id/position   (Company Head, Dept Head)
// ------------------------------------------------------------------
export const changePosition = async (req, res) => {
  const actor = req.user;
  const { id } = req.params;
  if (!isId(id)) return res.status(400).json({ message: 'Invalid ID' });

  // 1. Who is being moved? Same answers as the other user routes.
  const target = await User.findById(id);
  if (!target || !canAccessUser(actor, target)) {
    return res.status(404).json({ message: 'User not found' });
  }
  if (!canManageUser(actor, target)) {
    return res.status(403).json({ message: "You cannot change this person's position" });
  }
  if (target.employmentStatus === EMPLOYMENT_STATUS.INACTIVE) {
    return res.status(400).json({ message: 'This account is inactive. Reactivate it first.' });
  }

  // 2. The new role must be real, and below the actor's own
  const { role, department, team } = req.body || {};
  if (typeof role !== 'string' || !Object.values(ROLES).includes(role)) {
    return res.status(400).json({ message: 'Choose a valid role' });
  }
  if (!canCreateRole(actor, role)) {
    return res.status(403).json({ message: 'You cannot give someone this role' });
  }

  // 3. Find the new department and team, always inside the actor's own company
  let teamDoc = null;
  let departmentDoc = null;

  if (given(team)) {
    if (!isId(team)) return res.status(400).json({ message: 'Invalid team' });
    teamDoc = await Team.findOne({ _id: team, company: actor.company });
    if (!teamDoc) return res.status(404).json({ message: 'Team not found' });
  }
  if (given(department)) {
    if (!isId(department)) return res.status(400).json({ message: 'Invalid department' });
    departmentDoc = await Department.findOne({ _id: department, company: actor.company });
    if (!departmentDoc) return res.status(404).json({ message: 'Department not found' });
  }

  // 4. The rules for each role
  if (role === ROLES.DEPT_HEAD) {
    if (!departmentDoc) return res.status(400).json({ message: 'department is required for a Department Head' });
    teamDoc = null; // a Department Head belongs to a department, not a team
    if (departmentDoc.head && !sameId(departmentDoc.head, target._id)) {
      return res.status(409).json({ message: 'This department already has a head' });
    }
  } else {
    if (teamDoc) {
      if (departmentDoc && !sameId(departmentDoc._id, teamDoc.department)) {
        return res.status(400).json({ message: 'That team is not in that department' });
      }
      departmentDoc = await Department.findById(teamDoc.department); // the team decides the department
    }
    if (!departmentDoc) return res.status(400).json({ message: 'team or department is required' });

    if (role === ROLES.TEAM_MANAGER) {
      if (!teamDoc) return res.status(400).json({ message: 'team is required for a Team Manager' });
      if (teamDoc.manager && !sameId(teamDoc.manager, target._id)) {
        return res.status(409).json({ message: 'This team already has a manager' });
      }
    }
  }

  // A Department Head can only move people inside their own department
  if (actor.role === ROLES.DEPT_HEAD && !sameId(departmentDoc._id, actor.department)) {
    return res.status(403).json({ message: 'You can only move people within your own department' });
  }

  // 5. Is anything actually changing?
  const unchanged =
    role === target.role &&
    sameId(departmentDoc._id, target.department) &&
    sameId(teamDoc ? teamDoc._id : null, target.team);
  if (unchanged) {
    return res.status(400).json({ message: 'Nothing to change: this is already their position' });
  }

  // 6. Remember where they were, for the history
  const [oldDepartment, oldTeam] = await Promise.all([
    target.department ? Department.findById(target.department).select('name') : null,
    target.team ? Team.findById(target.team).select('name') : null,
  ]);
  const from = compact({ role: target.role, department: oldDepartment?.name, team: oldTeam?.name });
  const to = compact({ role, department: departmentDoc.name, team: teamDoc?.name });

  const oldLevel = ROLE_LEVELS[target.role];
  const newLevel = ROLE_LEVELS[role];
  const kind = newLevel > oldLevel ? 'PROMOTION' : newLevel < oldLevel ? 'DEMOTION' : 'TRANSFER';

  // 7. Everything is checked. Now save.
  // The old positions are freed first: a department they led, a team they managed
  await Department.updateMany({ company: actor.company, head: target._id }, { $unset: { head: 1 } });
  await Team.updateMany({ company: actor.company, manager: target._id }, { $unset: { manager: 1 } });

  target.role = role;
  target.department = departmentDoc._id;
  target.team = teamDoc ? teamDoc._id : undefined;
  await target.save();

  if (role === ROLES.DEPT_HEAD) {
    departmentDoc.head = target._id;
    await departmentDoc.save();
  }
  if (role === ROLES.TEAM_MANAGER) {
    teamDoc.manager = target._id;
    await teamDoc.save();
  }

  // Everyone's reporting manager may have changed (the moved person and the people around them)
  await recomputeReportingManagers(target.company);

  await logAudit({
    actor,
    action: AUDIT_ACTIONS.USER_POSITION_CHANGED,
    targetType: AUDIT_TARGET_TYPES.USER,
    target: target._id,
    targetName: target.name,
    details: { kind, from, to },
  });

  const user = await User.findById(target._id)
    .populate('department', 'name')
    .populate('team', 'name')
    .populate('reportingManager', 'name');

  res.json({ user, kind });
};

// ------------------------------------------------------------------
// POSITION HISTORY   GET /api/users/:id/history   (anyone who may see that person)
// ------------------------------------------------------------------
export const getPositionHistory = async (req, res) => {
  const { id } = req.params;
  if (!isId(id)) return res.status(400).json({ message: 'Invalid ID' });

  const target = await User.findById(id);
  if (!target || !canAccessUser(req.user, target)) {
    return res.status(404).json({ message: 'User not found' });
  }

  const logs = await AuditLog.find({
    company: req.user.company,
    target: target._id,
    action: { $in: [AUDIT_ACTIONS.USER_CREATED, AUDIT_ACTIONS.USER_POSITION_CHANGED] },
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(50)
    .lean();

  const history = logs.map((log) =>
    log.action === AUDIT_ACTIONS.USER_CREATED
      ? { _id: log._id, createdAt: log.createdAt, actorName: log.actorName, actorRole: log.actorRole, kind: 'JOINED', to: log.details }
      : {
          _id: log._id,
          createdAt: log.createdAt,
          actorName: log.actorName,
          actorRole: log.actorRole,
          kind: log.details?.kind,
          from: log.details?.from,
          to: log.details?.to,
        }
  );

  res.json({ history });
};