import User from '../models/User.js';
import Department from '../models/Department.js';
import Team from '../models/Team.js';
import { ROLES, EMPLOYMENT_STATUS } from './constants.js';

// Works out who everyone in one company should report to, and fixes anyone who is wrong:
//   Department Head -> the Company Head
//   Team Manager    -> their department's head (or the Company Head if there is none)
//   Employee        -> their team's manager, else their department's head, else the Company Head
export const recomputeReportingManagers = async (companyId) => {
  const [users, departments, teams] = await Promise.all([
    User.find({ company: companyId, employmentStatus: { $ne: EMPLOYMENT_STATUS.INACTIVE } })
      .select('role department team reportingManager')
      .lean(),
    Department.find({ company: companyId }).select('head').lean(),
    Team.find({ company: companyId }).select('manager').lean(),
  ]);

  const companyHead = users.find((user) => user.role === ROLES.COMPANY_HEAD);
  if (!companyHead) return;

  const activeIds = new Set(users.map((user) => String(user._id)));
  const headOf = new Map(departments.map((d) => [String(d._id), d.head ? String(d.head) : null]));
  const managerOf = new Map(teams.map((t) => [String(t._id), t.manager ? String(t.manager) : null]));

  // The first candidate who is a real, active person, otherwise the Company Head
  const firstReal = (...candidates) =>
    candidates.find((id) => id && activeIds.has(id)) || String(companyHead._id);

  const operations = [];

  for (const user of users) {
    let expected;
    if (user.role === ROLES.DEPT_HEAD) {
      expected = String(companyHead._id);
    } else if (user.role === ROLES.TEAM_MANAGER) {
      expected = firstReal(headOf.get(String(user.department)));
    } else if (user.role === ROLES.EMPLOYEE) {
      expected = firstReal(user.team ? managerOf.get(String(user.team)) : null, headOf.get(String(user.department)));
    } else {
      continue; // the Company Head reports to nobody
    }

    if (String(user.reportingManager ?? '') !== expected) {
      operations.push({ updateOne: { filter: { _id: user._id }, update: { $set: { reportingManager: expected } } } });
    }
  }

  if (operations.length > 0) await User.bulkWrite(operations);
};