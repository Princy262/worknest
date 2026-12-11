import crypto from 'crypto';
import Company from '../models/Company.js';
import Department from '../models/Department.js';
import Team from '../models/Team.js';
import User from '../models/User.js';
import AuditLog from '../models/AuditLog.js';
import makeUsername from './makeUsername.js';
import { recomputeReportingManagers } from './hierarchy.js';
import { logAudit } from './audit.js';
import { ROLES, EMPLOYMENT_STATUS, AUDIT_ACTIONS, AUDIT_TARGET_TYPES } from './constants.js';

const { COMPANY_HEAD, DEPT_HEAD, TEAM_MANAGER, EMPLOYEE } = ROLES;

export const DEMO_COMPANY_NAME = 'WorkNest Demo';
export const DEMO_ROLES = [COMPANY_HEAD, DEPT_HEAD, TEAM_MANAGER, EMPLOYEE]; // the demo buttons
export const DEMO_LIMITS = { users: 40, departments: 10, teams: 15 };

export const isDemoEnabled = () => process.env.DEMO_ENABLED === 'true';

// The demo is rebuilt after this long (default 24 hours, set DEMO_RESET_HOURS to change it).
const resetAfterMs = () => {
  const hours = Number(process.env.DEMO_RESET_HOURS);
  return (hours > 0 ? hours : 24) * 60 * 60 * 1000;
};

// ----- The made-up data. "anchor: true" marks the four people the demo buttons open. -----
const DEPARTMENTS = [
  { key: 'eng', name: 'Engineering', description: 'Builds and runs the product' },
  { key: 'mkt', name: 'Marketing', description: 'Campaigns and brand' },
  { key: 'hr', name: 'Human Resources', description: 'Hiring and people support' },
];

const TEAMS = [
  { key: 'fe', name: 'Frontend', department: 'eng', description: 'Web and mobile interfaces' },
  { key: 'be', name: 'Backend', department: 'eng', description: 'Servers and databases' },
  { key: 'camp', name: 'Campaigns', department: 'mkt', description: 'Launches and promotions' },
];

const PEOPLE = [
  { name: 'Asha Mehta', id: 'D001', role: COMPANY_HEAD, designation: 'Company Head', anchor: true },

  { name: 'Rohan Iyer', id: 'D101', role: DEPT_HEAD, designation: 'Head of Engineering', department: 'eng', anchor: true },
  { name: 'Tanya Bose', id: 'D102', role: DEPT_HEAD, designation: 'Head of Marketing', department: 'mkt' },
  { name: 'Isha Rao', id: 'D103', role: DEPT_HEAD, designation: 'Head of HR', department: 'hr' },

  { name: 'Meera Nair', id: 'D201', role: TEAM_MANAGER, designation: 'Frontend Lead', team: 'fe', anchor: true },
  { name: 'Arjun Das', id: 'D202', role: TEAM_MANAGER, designation: 'Backend Lead', team: 'be' },
  { name: 'Neha Kapoor', id: 'D203', role: TEAM_MANAGER, designation: 'Campaign Lead', team: 'camp' },

  { name: 'Kabir Sethi', id: 'D301', role: EMPLOYEE, designation: 'Frontend Developer', team: 'fe', anchor: true },
  { name: 'Zoya Khan', id: 'D302', role: EMPLOYEE, designation: 'UI Designer', team: 'fe' },
  { name: 'Vikram Rao', id: 'D303', role: EMPLOYEE, designation: 'Frontend Developer', team: 'fe' },
  { name: 'Dev Malhotra', id: 'D304', role: EMPLOYEE, designation: 'Backend Developer', team: 'be' },
  { name: 'Anaya Gupta', id: 'D305', role: EMPLOYEE, designation: 'Database Engineer', team: 'be' },
  { name: 'Rhea Joshi', id: 'D306', role: EMPLOYEE, designation: 'Content Writer', team: 'camp' },
  { name: 'Samir Patel', id: 'D307', role: EMPLOYEE, designation: 'Marketing Analyst', team: 'camp' },
  { name: 'Leela Menon', id: 'D308', role: EMPLOYEE, designation: 'HR Executive', department: 'hr' },
];

const emailOf = (name) => `${name.toLowerCase().replace(/\s+/g, '.')}@demo.worknest.test`;

// Wipes the demo company's data and rebuilds it from the lists above.
const buildDemoData = async (company) => {
  await Promise.all([
    User.deleteMany({ company: company._id }),
    Department.deleteMany({ company: company._id }),
    Team.deleteMany({ company: company._id }),
    AuditLog.deleteMany({ company: company._id }),
  ]);

  // Nobody knows this password. The demo accounts are opened by the demo buttons only.
  const password = crypto.randomBytes(24).toString('hex');

  const departments = {};
  for (const spec of DEPARTMENTS) {
    departments[spec.key] = await Department.create({
      name: spec.name,
      description: spec.description,
      company: company._id,
    });
  }

  const teams = {};
  const departmentOfTeam = {};
  for (const spec of TEAMS) {
    departmentOfTeam[spec.key] = spec.department;
    teams[spec.key] = await Team.create({
      name: spec.name,
      description: spec.description,
      company: company._id,
      department: departments[spec.department]._id,
    });
  }

  const created = [];
  for (const spec of PEOPLE) {
    const departmentKey = spec.team ? departmentOfTeam[spec.team] : spec.department;
    const user = await User.create({
      name: spec.name,
      email: emailOf(spec.name),
      employeeId: spec.id,
      username: makeUsername(spec.name, spec.id),
      password,
      mustChangePassword: false,
      role: spec.role,
      designation: spec.designation,
      company: company._id,
      department: departmentKey ? departments[departmentKey]._id : undefined,
      team: spec.team ? teams[spec.team]._id : undefined,
      demoAnchor: spec.anchor ? spec.role : undefined,
    });
    created.push({ spec, user });
  }

  // Link the heads and managers to their departments and teams
  for (const { spec, user } of created) {
    if (spec.role === DEPT_HEAD) {
      departments[spec.department].head = user._id;
      await departments[spec.department].save();
    }
    if (spec.role === TEAM_MANAGER) {
      teams[spec.team].manager = user._id;
      await teams[spec.team].save();
    }
  }

  await recomputeReportingManagers(company._id);

  // A few audit entries, so the Company Head's log is not empty
  const head = created.find(({ spec }) => spec.role === COMPANY_HEAD).user;
  for (const { user } of created) {
    await logAudit({
      actor: head,
      action: AUDIT_ACTIONS.USER_CREATED,
      targetType: AUDIT_TARGET_TYPES.USER,
      target: user._id,
      targetName: user.name,
      details: { role: user.role },
    });
  }

  company.demoResetAt = new Date();
  await company.save();
};

let running = null; // while a rebuild is in progress, everybody waits for the same one

const prepare = async () => {
  let company = await Company.findOne({ isDemo: true });
  if (!company) {
    company = await Company.create({ name: DEMO_COMPANY_NAME, domain: 'demo.worknest.test', isDemo: true });
  }

  const stale = !company.demoResetAt || Date.now() - company.demoResetAt.getTime() > resetAfterMs();
  const activeAnchors = stale
    ? 0
    : await User.countDocuments({
        company: company._id,
        demoAnchor: { $in: DEMO_ROLES },
        employmentStatus: EMPLOYMENT_STATUS.ACTIVE,
      });

  // Rebuild when the data is a day old, or when a demo account has gone missing
  if (stale || activeAnchors < DEMO_ROLES.length) {
    await buildDemoData(company);
  }
  return Company.findById(company._id);
};

// Makes sure the demo company exists and is fresh. Returns it.
export const ensureDemo = () => {
  if (!running) {
    running = prepare().finally(() => {
      running = null;
    });
  }
  return running;
};