import request from 'supertest';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import app from '../app.js';
import AuditLog from '../models/AuditLog.js';
import Department from '../models/Department.js';
import Team from '../models/Team.js';
import User from '../models/User.js';
import { startDb, stopDb } from './helpers/db.js';
import { buildWorld, loginAll } from './helpers/fixtures.js';
import { loginWith } from './helpers/auth.js';

let w; // the world: every company, department, team and person
let agents; // one logged-in "browser" per person

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  agents = await loginAll(w, ['owner', 'ceoA', 'techHead', 'hrHead', 'feManager', 'feA', 'ceoZ']);
});

afterAll(stopDb);

const TEMP = 'Temp@12345';
const id = (doc) => String(doc._id);
let counter = 600;
let nameCounter = 0;
const unique = (base) => `${base} ${(nameCounter += 1)}`;

// A new person, made through the real API, so everything the server decides is realistic
const createPerson = async (agent, extra) => {
  counter += 1;
  const res = await agent.post('/api/users').send({
    name: `Mover ${counter}`,
    email: `mover${counter}@acme.test`,
    employeeId: String(counter),
    password: TEMP,
    role: 'EMPLOYEE',
    ...extra,
  });
  expect(res.status).toBe(201);
  return res.body.user;
};

const newEmployee = () => createPerson(agents.ceoA, { team: id(w.frontend) });

const makeTeam = async (department = w.tech) => {
  const res = await agents.ceoA.post('/api/teams').send({ name: unique('Squad'), department: id(department) });
  expect(res.status).toBe(201);
  return res.body.team;
};

const makeDepartment = async () => {
  const res = await agents.ceoA.post('/api/departments').send({ name: unique('Unit') });
  expect(res.status).toBe(201);
  return res.body.department;
};

const move = (agent, person, body) => agent.put(`/api/users/${person._id}/position`).send(body);

const expectUnchanged = async (person) => {
  const stored = await User.findById(person._id).lean();
  expect(stored.role).toBe(person.role);
  expect(String(stored.team)).toBe(String(person.team));
  expect(String(stored.department)).toBe(String(person.department));
};

const positionLogs = (filter = {}) => AuditLog.find({ action: 'USER_POSITION_CHANGED', ...filter }).lean();

// ----------------------------------------------------------------------------------
describe('who can change positions at all', () => {
  test.each(['feManager', 'feA', 'owner'])('%s is refused with 403', async (actor) => {
    const res = await move(agents[actor], w.beD, { role: 'EMPLOYEE', team: id(w.frontend) });
    expect(res.status).toBe(403);
  });

  test('nobody who is not logged in can', async () => {
    const res = await request(app).put(`/api/users/${w.beD._id}/position`).send({ role: 'EMPLOYEE', team: id(w.frontend) });
    expect(res.status).toBe(401);
  });
});

// ----------------------------------------------------------------------------------
describe('changes that must be refused', () => {
  test.each([
    ['a Department Head moving someone of another department', 'techHead', 'hrEmp', 404],
    ['a Department Head moving the Company Head', 'techHead', 'ceoA', 404],
    ['a Department Head moving themselves', 'techHead', 'techHead', 403],
    ['a Company Head moving themselves', 'ceoA', 'ceoA', 403],
    ['a Company Head moving someone of another company', 'ceoA', 'zackEmp', 404],
    ['a Company Head moving the Platform Owner', 'ceoA', 'owner', 404],
    ['another company moving an Acme employee', 'ceoZ', 'feA', 404],
  ])('%s is refused', async (label, actor, target, status) => {
    const res = await move(agents[actor], w[target], { role: 'EMPLOYEE', team: id(w.frontend) });
    expect(res.status).toBe(status);
  });

  test.each([
    ['making someone Company Head', 'ceoA', () => ({ role: 'COMPANY_HEAD', department: id(w.tech) }), 403],
    ['making someone Platform Owner', 'ceoA', () => ({ role: 'PLATFORM_OWNER', department: id(w.tech) }), 403],
    ['a Department Head making someone Department Head', 'techHead', () => ({ role: 'DEPT_HEAD', department: id(w.tech) }), 403],
    ['a role that does not exist', 'ceoA', () => ({ role: 'SUPERUSER', team: id(w.frontend) }), 400],
    ['a role that is not text', 'ceoA', () => ({ role: 123, team: id(w.frontend) }), 400],
    ['a list instead of a role', 'ceoA', () => ({ role: ['EMPLOYEE'], team: id(w.frontend) }), 400],
    ['no role at all', 'ceoA', () => ({ team: id(w.backend) }), 400],
  ])('%s is refused and changes nothing', async (label, actor, makeBody, status) => {
    const person = await newEmployee();
    const res = await move(agents[actor], person, makeBody());
    expect(res.status).toBe(status);
    await expectUnchanged(person);
  });

  test.each([
    ['a Department Head role without a department', () => ({ role: 'DEPT_HEAD' }), 400],
    ['a Department Head role in a department that already has a head', () => ({ role: 'DEPT_HEAD', department: id(w.tech) }), 409],
    ['a Team Manager role without a team', () => ({ role: 'TEAM_MANAGER' }), 400],
    ['a Team Manager role in a team that already has a manager', () => ({ role: 'TEAM_MANAGER', team: id(w.backend) }), 409],
    ['an employee role without a team or a department', () => ({ role: 'EMPLOYEE' }), 400],
    ['a team that is not in the given department', () => ({ role: 'EMPLOYEE', team: id(w.frontend), department: id(w.hr) }), 400],
    ['a malformed team', () => ({ role: 'EMPLOYEE', team: 'not-an-id' }), 400],
    ['a team that is not text', () => ({ role: 'EMPLOYEE', team: { $ne: null } }), 400],
    ['a malformed department', () => ({ role: 'EMPLOYEE', department: 'not-an-id' }), 400],
    ['a team that does not exist', () => ({ role: 'EMPLOYEE', team: '0'.repeat(24) }), 404],
    ['a department of another company', () => ({ role: 'EMPLOYEE', department: id(w.zDept) }), 404],
    ['a team of another company', () => ({ role: 'EMPLOYEE', team: id(w.zTeam) }), 404],
    ['the position they already have', () => ({ role: 'EMPLOYEE', team: id(w.frontend) }), 400],
  ])('%s is refused and changes nothing', async (label, makeBody, status) => {
    const person = await newEmployee();
    const res = await move(agents.ceoA, person, makeBody());
    expect(res.status).toBe(status);
    await expectUnchanged(person);
  });

  test('a Department Head cannot move someone to another department', async () => {
    const person = await newEmployee();
    const res = await move(agents.techHead, person, { role: 'EMPLOYEE', department: id(w.hr) });
    expect(res.status).toBe(403);
    await expectUnchanged(person);
  });

  test('a deactivated person cannot be moved', async () => {
    const person = await newEmployee();
    await agents.ceoA.delete(`/api/users/${person._id}`);

    const res = await move(agents.ceoA, person, { role: 'EMPLOYEE', team: id(w.backend) });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('inactive');
  });

  test('none of the refused attempts wrote an audit entry', async () => {
    const before = await AuditLog.countDocuments({ action: 'USER_POSITION_CHANGED' });
    const person = await newEmployee();

    await move(agents.ceoA, person, { role: 'COMPANY_HEAD' });
    await move(agents.techHead, w.hrEmp, { role: 'EMPLOYEE', team: id(w.frontend) });
    await move(agents.ceoA, person, { role: 'EMPLOYEE', team: id(w.frontend) }); // already there

    expect(await AuditLog.countDocuments({ action: 'USER_POSITION_CHANGED' })).toBe(before);
  });
});

// ----------------------------------------------------------------------------------
describe('transfers between teams and departments', () => {
  test('a Company Head moves an employee to another team: the manager changes with it', async () => {
    const person = await newEmployee();
    const res = await move(agents.ceoA, person, { role: 'EMPLOYEE', team: id(w.backend) });

    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('TRANSFER');
    expect(res.body.user.team.name).toBe('Backend');
    expect(res.body.user.department.name).toBe('Technology');
    expect(res.body.user.reportingManager.name).toBe('Ben Back');
  });

  test('a Department Head moves an employee to another team of their own department', async () => {
    const person = await newEmployee();
    const res = await move(agents.techHead, person, { role: 'EMPLOYEE', team: id(w.backend) });

    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('TRANSFER');
    expect(res.body.user.team.name).toBe('Backend');
  });

  test('an employee can be taken out of a team and left in the department', async () => {
    const person = await newEmployee();
    const res = await move(agents.ceoA, person, { role: 'EMPLOYEE', department: id(w.tech) });

    expect(res.status).toBe(200);
    expect(res.body.user.team).toBeUndefined();
    expect(res.body.user.reportingManager.name).toBe('Tom Tech');
  });

  test('a Company Head moves an employee to another department: no team, and the new head is the manager', async () => {
    const person = await newEmployee();
    const res = await move(agents.ceoA, person, { role: 'EMPLOYEE', department: id(w.hr) });

    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('TRANSFER');
    expect(res.body.user.department.name).toBe('HR');
    expect(res.body.user.team).toBeUndefined();
    expect(res.body.user.reportingManager.name).toBe('Hana Hr');
  });

  test('a Team Manager can move to manage another empty team, and the old team is left empty', async () => {
    const teamA = await makeTeam();
    const teamB = await makeTeam();
    const manager = await createPerson(agents.ceoA, { role: 'TEAM_MANAGER', team: teamA._id });

    const res = await move(agents.ceoA, manager, { role: 'TEAM_MANAGER', team: teamB._id });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('TRANSFER');

    expect((await Team.findById(teamA._id)).manager).toBeFalsy();
    expect(String((await Team.findById(teamB._id)).manager)).toBe(manager._id);
  });

  test('a Department Head can move to lead another empty department, and the old one is left empty', async () => {
    const unitX = await makeDepartment();
    const unitY = await makeDepartment();
    const head = await createPerson(agents.ceoA, { role: 'DEPT_HEAD', department: unitX._id });

    const res = await move(agents.ceoA, head, { role: 'DEPT_HEAD', department: unitY._id });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('TRANSFER');

    expect((await Department.findById(unitX._id)).head).toBeFalsy();
    expect(String((await Department.findById(unitY._id)).head)).toBe(head._id);
  });
});

// ----------------------------------------------------------------------------------
describe('promotions', () => {
  test('an employee becomes the manager of an empty team, and the people in that team now report to them', async () => {
    const team = await makeTeam();
    const mate = await createPerson(agents.ceoA, { team: team._id }); // reports to the department head for now
    const person = await newEmployee();

    const res = await move(agents.ceoA, person, { role: 'TEAM_MANAGER', team: team._id });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('PROMOTION');
    expect(res.body.user.role).toBe('TEAM_MANAGER');
    expect(res.body.user.team.name).toBe(team.name);
    expect(res.body.user.reportingManager.name).toBe('Tom Tech');

    expect(String((await Team.findById(team._id)).manager)).toBe(person._id);
    expect(String((await User.findById(mate._id)).reportingManager)).toBe(person._id);
  });

  test('a Department Head promotes an employee to manager of an empty team in their own department', async () => {
    const team = await makeTeam();
    const person = await newEmployee();

    const res = await move(agents.techHead, person, { role: 'TEAM_MANAGER', team: team._id });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('PROMOTION');
  });

  test('an employee becomes the head of an empty department', async () => {
    const department = await makeDepartment();
    const person = await newEmployee();

    const res = await move(agents.ceoA, person, { role: 'DEPT_HEAD', department: department._id });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('PROMOTION');
    expect(res.body.user.role).toBe('DEPT_HEAD');
    expect(res.body.user.department.name).toBe(department.name);
    expect(res.body.user.team).toBeUndefined();
    expect(res.body.user.reportingManager.name).toBe('Ann Head');

    expect(String((await Department.findById(department._id)).head)).toBe(person._id);
  });

  test('a Team Manager becomes a Department Head, and their old team is left empty', async () => {
    const team = await makeTeam();
    const department = await makeDepartment();
    const manager = await createPerson(agents.ceoA, { role: 'TEAM_MANAGER', team: team._id });

    const res = await move(agents.ceoA, manager, { role: 'DEPT_HEAD', department: department._id });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('PROMOTION');
    expect((await Team.findById(team._id)).manager).toBeFalsy();
  });
});

// ----------------------------------------------------------------------------------
describe('demotions', () => {
  test('a Team Manager becomes an employee: the team is left empty and the team now reports to the department head', async () => {
    const team = await makeTeam();
    const manager = await createPerson(agents.ceoA, { role: 'TEAM_MANAGER', team: team._id });
    const mate = await createPerson(agents.ceoA, { team: team._id });
    expect(String((await User.findById(mate._id)).reportingManager)).toBe(manager._id);

    const res = await move(agents.ceoA, manager, { role: 'EMPLOYEE', team: team._id });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('DEMOTION');
    expect(res.body.user.role).toBe('EMPLOYEE');
    expect(res.body.user.reportingManager.name).toBe('Tom Tech');

    expect((await Team.findById(team._id)).manager).toBeFalsy();
    expect(String((await User.findById(mate._id)).reportingManager)).toBe(id(w.techHead));
  });

  test('a Department Head becomes an employee, and the department is left empty', async () => {
    const department = await makeDepartment();
    const head = await createPerson(agents.ceoA, { role: 'DEPT_HEAD', department: department._id });

    const res = await move(agents.ceoA, head, { role: 'EMPLOYEE', department: department._id });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('DEMOTION');
    expect((await Department.findById(department._id)).head).toBeFalsy();
  });

  test('a Department Head demotes a Team Manager of their own department', async () => {
    const team = await makeTeam();
    const manager = await createPerson(agents.ceoA, { role: 'TEAM_MANAGER', team: team._id });

    const res = await move(agents.techHead, manager, { role: 'EMPLOYEE', team: team._id });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('DEMOTION');
  });

  test('a Department Head cannot promote a Team Manager to Department Head', async () => {
    const res = await move(agents.techHead, w.feManager, { role: 'DEPT_HEAD', department: id(w.tech) });
    expect(res.status).toBe(403);
  });
});

// ----------------------------------------------------------------------------------
describe('a new position takes effect straight away', () => {
  test('the same login gains and loses powers as the role changes', async () => {
    const person = await newEmployee();
    await User.updateOne({ _id: person._id }, { mustChangePassword: false });
    const { agent } = await loginWith(person.email, TEMP);
    const team = await makeTeam();

    expect((await agent.get('/api/users')).status).toBe(403); // an employee cannot list people

    await move(agents.ceoA, person, { role: 'TEAM_MANAGER', team: team._id });
    expect((await agent.get('/api/users')).status).toBe(200); // now they can

    await move(agents.ceoA, person, { role: 'EMPLOYEE', team: team._id });
    expect((await agent.get('/api/users')).status).toBe(403); // and now they cannot again
  });
});

// ----------------------------------------------------------------------------------
describe('the audit log', () => {
  test('a promotion leaves one entry with where they were and where they are now', async () => {
    const person = await newEmployee();
    const team = await makeTeam();
    await move(agents.ceoA, person, { role: 'TEAM_MANAGER', team: team._id });

    const logs = await positionLogs({ target: person._id });
    expect(logs).toHaveLength(1);
    expect(logs[0].actorName).toBe('Ann Head');
    expect(logs[0].targetName).toBe(person.name);
    expect(logs[0].details).toEqual({
      kind: 'PROMOTION',
      from: { role: 'EMPLOYEE', department: 'Technology', team: 'Frontend' },
      to: { role: 'TEAM_MANAGER', department: 'Technology', team: team.name },
    });
  });

  test('a Department Head who makes a change is the one named in the entry', async () => {
    const person = await newEmployee();
    await move(agents.techHead, person, { role: 'EMPLOYEE', team: id(w.backend) });

    const logs = await positionLogs({ target: person._id });
    expect(logs).toHaveLength(1);
    expect(logs[0].actorName).toBe('Tom Tech');
    expect(logs[0].actorRole).toBe('DEPT_HEAD');
    expect(logs[0].details.kind).toBe('TRANSFER');
  });

  test('the Company Head can find these entries in the audit log', async () => {
    const person = await newEmployee();
    await move(agents.ceoA, person, { role: 'EMPLOYEE', department: id(w.hr) });

    const res = await agents.ceoA.get(`/api/audit?action=USER_POSITION_CHANGED&target=${person._id}`);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.logs[0].details.to.department).toBe('HR');
  });
});

// ----------------------------------------------------------------------------------
describe('position history (GET /api/users/:id/history)', () => {
  test('lists joining, promotion and demotion, newest first', async () => {
    const person = await newEmployee();
    const team = await makeTeam();
    await move(agents.ceoA, person, { role: 'TEAM_MANAGER', team: team._id });
    await move(agents.ceoA, person, { role: 'EMPLOYEE', team: id(w.backend) });

    const res = await agents.ceoA.get(`/api/users/${person._id}/history`);
    expect(res.status).toBe(200);
    expect(res.body.history.map((item) => item.kind)).toEqual(['DEMOTION', 'PROMOTION', 'JOINED']);

    const [demotion, , joined] = res.body.history;
    expect(demotion.from.role).toBe('TEAM_MANAGER');
    expect(demotion.to).toEqual({ role: 'EMPLOYEE', department: 'Technology', team: 'Backend' });
    expect(demotion.actorName).toBe('Ann Head');
    expect(joined.to).toEqual({ role: 'EMPLOYEE', department: 'Technology', team: 'Frontend' });
    expect(joined.from).toBeUndefined();
  });

  test('a person can read their own history', async () => {
    const person = await newEmployee();
    await User.updateOne({ _id: person._id }, { mustChangePassword: false });
    const { agent } = await loginWith(person.email, TEMP);

    const res = await agent.get(`/api/users/${person._id}/history`);
    expect(res.status).toBe(200);
    expect(res.body.history.map((item) => item.kind)).toEqual(['JOINED']);
  });

  test('a Department Head can read it for their own department, and not for another', async () => {
    const person = await newEmployee();
    expect((await agents.techHead.get(`/api/users/${person._id}/history`)).status).toBe(200);
    expect((await agents.techHead.get(`/api/users/${w.hrEmp._id}/history`)).status).toBe(404);
  });

  test("an employee cannot read someone else's, and another company cannot read any", async () => {
    expect((await agents.feA.get(`/api/users/${w.feB._id}/history`)).status).toBe(404);
    expect((await agents.ceoZ.get(`/api/users/${w.feA._id}/history`)).status).toBe(404);
  });

  test('the Platform Owner, logged-out visitors and malformed IDs are refused', async () => {
    expect((await agents.owner.get(`/api/users/${w.feA._id}/history`)).status).toBe(403);
    expect((await request(app).get(`/api/users/${w.feA._id}/history`)).status).toBe(401);
    expect((await agents.ceoA.get('/api/users/not-an-id/history')).status).toBe(400);
  });
});

// ----------------------------------------------------------------------------------
describe('after everything above', () => {
  test('the original heads, managers and employees are exactly where they were', async () => {
    expect(String((await Department.findById(w.tech._id)).head)).toBe(id(w.techHead));
    expect(String((await Department.findById(w.hr._id)).head)).toBe(id(w.hrHead));
    expect(String((await Team.findById(w.frontend._id)).manager)).toBe(id(w.feManager));
    expect(String((await Team.findById(w.backend._id)).manager)).toBe(id(w.beManager));

    const alice = await User.findById(w.feA._id);
    expect(String(alice.team)).toBe(id(w.frontend));
    expect(String(alice.reportingManager)).toBe(id(w.feManager));

    const hugo = await User.findById(w.hrEmp._id);
    expect(String(hugo.department)).toBe(id(w.hr));
    expect(String(hugo.reportingManager)).toBe(id(w.hrHead));
  });
});