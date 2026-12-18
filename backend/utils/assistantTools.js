import User from '../models/User.js';
import Company from '../models/Company.js';
import Department from '../models/Department.js';
import Team from '../models/Team.js';
import AuditLog from '../models/AuditLog.js';
import { ROLES, EMPLOYMENT_STATUS, AUDIT_ACTIONS } from './constants.js';
import {
  getAccessibleUsersFilter,
  getAccessibleDepartmentsFilter,
  getAccessibleTeamsFilter,
  canAccessUser,
} from './accessScope.js';

const { COMPANY_HEAD, DEPT_HEAD, TEAM_MANAGER, EMPLOYEE } = ROLES;
const EVERYONE = [COMPANY_HEAD, DEPT_HEAD, TEAM_MANAGER, EMPLOYEE];
const MANAGERS = [COMPANY_HEAD, DEPT_HEAD, TEAM_MANAGER];
const STATUS_VALUES = Object.values(EMPLOYMENT_STATUS);
const NOT_FOUND = 'No one in your view matches that.';

// An expected problem with a tool call. Its message goes back to the model as the answer.
class ToolError extends Error {}

// ----------------------------------------------------------------------------------
// Checking what the model sends (it is untrusted input, like any other)
// ----------------------------------------------------------------------------------
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exactly = (value) => new RegExp(`^${escapeRegex(value)}$`, 'i'); // the whole text, any capitals

// Only the options a tool declares are allowed. Anything else is an error.
const checkInput = (input, allowed) => {
  if (input === undefined || input === null) return {};
  if (typeof input !== 'object' || Array.isArray(input)) throw new ToolError('The input must be an object.');
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) throw new ToolError(`Unknown option: ${key}`);
  }
  return input;
};

const shortText = (value, name) => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.length > 100) {
    throw new ToolError(`${name} must be short text.`);
  }
  return value.trim();
};

const oneOf = (value, allowed, name) => {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new ToolError(`${name} must be one of: ${allowed.join(', ')}`);
  }
  return value;
};

const limitFrom = (value, fallback = 10, max = 20) => {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < 1) throw new ToolError('limit must be a whole number of 1 or more.');
  return Math.min(value, max);
};

// ----------------------------------------------------------------------------------
// What a person looks like in an answer. No contact details, no password data.
// ----------------------------------------------------------------------------------
const peopleQuery = (filter) =>
  User.find(filter).populate('department', 'name').populate('team', 'name').populate('reportingManager', 'name');

const shapePerson = (person) => ({
  name: person.name,
  role: person.role,
  designation: person.designation || null,
  department: person.department?.name || null,
  team: person.team?.name || null,
  reportsTo: person.reportingManager?.name || null,
  status: person.employmentStatus,
  email: person.email,
  employeeId: person.employeeId || null,
});

// Finds people by exact name, email, username or employee ID, among those the user may see
const resolvePeople = async (user, who) => {
  const match = exactly(who);
  const found = await peopleQuery({
    $and: [
      getAccessibleUsersFilter(user),
      { $or: [{ name: match }, { email: match }, { username: match }, { employeeId: match }] },
    ],
  })
    .limit(6)
    .lean();

  return found.filter((candidate) => canAccessUser(user, candidate)); // checked twice, on purpose
};

// ----------------------------------------------------------------------------------
// The tools
// ----------------------------------------------------------------------------------
const getMyProfile = async (user, input) => {
  checkInput(input, []);
  const [me, company] = await Promise.all([
    peopleQuery({ _id: user._id }).lean().then((rows) => rows[0]),
    user.company ? Company.findById(user.company).select('name').lean() : null,
  ]);
  return { ...shapePerson(me), company: company?.name || null };
};

const searchPeople = async (user, input) => {
  const options = checkInput(input, ['search', 'role', 'department', 'team', 'status', 'limit']);
  const filters = [];

  const search = shortText(options.search, 'search');
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    filters.push({ $or: [{ name: pattern }, { email: pattern }, { username: pattern }, { employeeId: pattern }] });
  }
  if (options.role !== undefined) filters.push({ role: oneOf(options.role, EVERYONE, 'role') });
  if (options.status !== undefined) filters.push({ employmentStatus: oneOf(options.status, STATUS_VALUES, 'status') });

  const departmentName = shortText(options.department, 'department');
  if (departmentName) {
    const department = await Department.findOne({
      $and: [getAccessibleDepartmentsFilter(user), { name: exactly(departmentName) }],
    })
      .select('_id')
      .lean();
    if (!department) return { total: 0, people: [], note: NOT_FOUND };
    filters.push({ department: department._id });
  }

  const teamName = shortText(options.team, 'team');
  if (teamName) {
    const team = await Team.findOne({ $and: [getAccessibleTeamsFilter(user), { name: exactly(teamName) }] })
      .select('_id')
      .lean();
    if (!team) return { total: 0, people: [], note: NOT_FOUND };
    filters.push({ team: team._id });
  }

  // $and keeps the scope rule in force: the filters can only narrow it
  const query = { $and: [getAccessibleUsersFilter(user), ...filters] };
  const [total, people] = await Promise.all([
    User.countDocuments(query),
    peopleQuery(query).sort({ name: 1 }).limit(limitFrom(options.limit)).lean(),
  ]);

  return { total, shown: people.length, people: people.map(shapePerson) };
};

const getPerson = async (user, input) => {
  const { who } = checkInput(input, ['who']);
  const name = shortText(who, 'who');
  if (!name) throw new ToolError('who is required: a name, email, username or employee ID.');

  const matches = await resolvePeople(user, name);
  if (matches.length === 0) return { found: false, note: NOT_FOUND };
  if (matches.length > 1) {
    return {
      found: false,
      note: 'Several people match. Ask which one.',
      matches: matches.map(({ name: matchName, role, department, team }) => ({
        name: matchName,
        role,
        department: department?.name || null,
        team: team?.name || null,
      })),
    };
  }
  return { found: true, person: shapePerson(matches[0]) };
};

const overview = async (user, input) => {
  checkInput(input, []);
  const scope = getAccessibleUsersFilter(user);
  const count = (extra) => User.countDocuments({ $and: [scope, ...extra] });
  const sees = [COMPANY_HEAD, DEPT_HEAD].includes(user.role);

  const [active, onLeave, inactive, byRole, departments, teams] = await Promise.all([
    count([{ employmentStatus: EMPLOYMENT_STATUS.ACTIVE }]),
    count([{ employmentStatus: EMPLOYMENT_STATUS.ON_LEAVE }]),
    count([{ employmentStatus: EMPLOYMENT_STATUS.INACTIVE }]),
    Promise.all(EVERYONE.map((role) => count([{ role }, { employmentStatus: { $ne: EMPLOYMENT_STATUS.INACTIVE } }]))),
    sees ? Department.countDocuments(getAccessibleDepartmentsFilter(user)) : null,
    Team.countDocuments(getAccessibleTeamsFilter(user)),
  ]);

  const peopleByRole = {};
  EVERYONE.forEach((role, index) => {
    if (byRole[index] > 0) peopleByRole[role] = byRole[index];
  });

  const result = {
    people: { total: active + onLeave + inactive, active, onLeave, inactive },
    peopleByRoleNotDeactivated: peopleByRole,
    teams,
  };
  if (departments !== null) result.departments = departments;
  return result;
};

const listDepartments = async (user, input) => {
  checkInput(input, []);
  const departments = await Department.find(getAccessibleDepartmentsFilter(user))
    .sort({ name: 1 })
    .populate('head', 'name')
    .lean();

  const result = await Promise.all(
    departments.map(async (department) => {
      const [teams, people] = await Promise.all([
        Team.find({ $and: [getAccessibleTeamsFilter(user), { department: department._id }] })
          .sort({ name: 1 })
          .select('name')
          .lean(),
        User.countDocuments({
          $and: [
            getAccessibleUsersFilter(user),
            { department: department._id },
            { employmentStatus: { $ne: EMPLOYMENT_STATUS.INACTIVE } },
          ],
        }),
      ]);
      return {
        name: department.name,
        description: department.description || null,
        head: department.head?.name || null,
        teams: teams.map((team) => team.name),
        activePeople: people,
      };
    })
  );
  return { departments: result };
};

const listTeams = async (user, input) => {
  checkInput(input, []);
  const teams = await Team.find(getAccessibleTeamsFilter(user))
    .sort({ name: 1 })
    .populate('department', 'name')
    .populate('manager', 'name')
    .lean();

  const result = await Promise.all(
    teams.map(async (team) => ({
      name: team.name,
      department: team.department?.name || null,
      manager: team.manager?.name || null,
      activeMembers: await User.countDocuments({
        $and: [
          getAccessibleUsersFilter(user),
          { team: team._id },
          { employmentStatus: { $ne: EMPLOYMENT_STATUS.INACTIVE } },
        ],
      }),
    }))
  );
  return { teams: result };
};

const personHistory = async (user, input) => {
  const { who } = checkInput(input, ['who']);
  const name = shortText(who, 'who');

  let target = user; // no name given: the signed-in person's own history
  if (name) {
    const matches = await resolvePeople(user, name);
    if (matches.length === 0) return { found: false, note: NOT_FOUND };
    if (matches.length > 1) return { found: false, note: 'Several people match. Ask which one.' };
    [target] = matches;
  }

  const logs = await AuditLog.find({
    company: user.company,
    target: target._id,
    action: { $in: [AUDIT_ACTIONS.USER_CREATED, AUDIT_ACTIONS.USER_POSITION_CHANGED] },
  })
    .sort({ createdAt: -1, _id: -1 })
    .limit(20)
    .lean();

  return {
    person: target.name,
    history: logs.map((log) =>
      log.action === AUDIT_ACTIONS.USER_CREATED
        ? { when: log.createdAt.toISOString(), by: log.actorName, kind: 'JOINED', to: log.details }
        : {
            when: log.createdAt.toISOString(),
            by: log.actorName,
            kind: log.details?.kind,
            from: log.details?.from,
            to: log.details?.to,
          }
    ),
  };
};

const recentActivity = async (user, input) => {
  const options = checkInput(input, ['action', 'who', 'limit']);
  const filters = [{ company: user.company }];

  if (options.action !== undefined) {
    filters.push({ action: oneOf(options.action, Object.values(AUDIT_ACTIONS), 'action') });
  }
  const person = shortText(options.who, 'who');
  if (person) {
    const pattern = new RegExp(escapeRegex(person), 'i');
    filters.push({ $or: [{ actorName: pattern }, { targetName: pattern }] });
  }

  const logs = await AuditLog.find({ $and: filters })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limitFrom(options.limit))
    .lean();

  return {
    entries: logs.map((log) => ({
      when: log.createdAt.toISOString(),
      by: log.actorName,
      byRole: log.actorRole,
      action: log.action,
      about: log.targetName || null,
      details: log.details || null,
    })),
  };
};

// ----------------------------------------------------------------------------------
// The list of tools, who gets which, and how the model is told about them
// ----------------------------------------------------------------------------------
const text = (description) => ({ type: 'string', description });

const TOOLS = [
  {
    name: 'get_my_profile',
    roles: EVERYONE,
    description:
      "Returns the signed-in person's own details: name, role, designation, department, team, who they report to, status and email.",
    run: getMyProfile,
  },
  {
    name: 'search_people',
    roles: MANAGERS,
    description:
      'Finds people the signed-in person is allowed to see. Every filter is optional and they combine. Department and team are matched by exact name. Returns the total and up to "limit" people (default 10, at most 20).',
    properties: {
      search: text('Part of a name, email, username or employee ID.'),
      role: { type: 'string', enum: EVERYONE },
      department: text('Exact department name.'),
      team: text('Exact team name.'),
      status: { type: 'string', enum: STATUS_VALUES },
      limit: { type: 'integer', description: 'How many people to return (default 10, at most 20).' },
    },
    run: searchPeople,
  },
  {
    name: 'get_person',
    roles: MANAGERS,
    description:
      'Looks up one person by exact name, email, username or employee ID, among the people the signed-in person is allowed to see.',
    properties: { who: text('A name, email, username or employee ID.') },
    required: ['who'],
    run: getPerson,
  },
  {
    name: 'overview',
    roles: MANAGERS,
    description: 'Counts of the people, teams and (if visible) departments the signed-in person is allowed to see.',
    run: overview,
  },
  {
    name: 'list_departments',
    roles: [COMPANY_HEAD, DEPT_HEAD],
    description: 'Lists the departments the signed-in person is allowed to see, with each head, its teams and its active headcount.',
    run: listDepartments,
  },
  {
    name: 'list_teams',
    roles: MANAGERS,
    description: 'Lists the teams the signed-in person is allowed to see, with each department, manager and active headcount.',
    run: listTeams,
  },
  {
    name: 'person_history',
    roles: EVERYONE,
    description:
      'Shows when someone joined and every promotion, demotion or transfer. Leave "who" empty for the signed-in person\'s own history.',
    properties: { who: text('A name, email, username or employee ID. Optional.') },
    run: personHistory,
  },
  {
    name: 'recent_activity',
    roles: [COMPANY_HEAD],
    description: "The audit log of the signed-in Company Head's own company: who did what to whom, newest first.",
    properties: {
      action: { type: 'string', enum: Object.values(AUDIT_ACTIONS) },
      who: text('Part of the name of the person who acted, or of the person or thing it was about.'),
      limit: { type: 'integer', description: 'How many entries to return (default 10, at most 20).' },
    },
    run: recentActivity,
  },
];

// The tool definitions in the form the Claude API expects, for one role
export const toolsFor = (role) =>
  TOOLS.filter((tool) => tool.roles.includes(role)).map(({ name, description, properties = {}, required = [] }) => {
    const schema = { type: 'object', properties, additionalProperties: false };
    if (required.length > 0) schema.required = required;
    return { name, description, input_schema: schema };
  });

// Runs one tool for the signed-in user. Always returns an object, never throws for expected problems.
export const runTool = async (name, input, user) => {
  const tool = TOOLS.find((candidate) => candidate.name === name);
  if (!tool || !tool.roles.includes(user.role)) return { error: 'That tool is not available.' };

  try {
    return await tool.run(user, input);
  } catch (error) {
    if (error instanceof ToolError) return { error: error.message };
    console.error('Nesto tool failed:', error.message);
    return { error: 'That lookup failed. Please try again.' };
  }
};