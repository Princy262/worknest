import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import app from '../app.js';
import AuditLog from '../models/AuditLog.js';
import User from '../models/User.js';
import { startDb, stopDb } from './helpers/db.js';
import { buildWorld, loginAll } from './helpers/fixtures.js';
import { loginWith } from './helpers/auth.js';

let w; // the world: every company, department, team and person
let agents; // one logged-in "browser" per person

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  agents = await loginAll(w, ['owner', 'ceoA', 'techHead', 'feManager', 'feA', 'ceoZ']);
});

afterAll(stopDb);

// Every test starts with an empty log, so it only sees what it did itself
beforeEach(async () => {
  await AuditLog.deleteMany({});
});

const id = (doc) => String(doc._id);
const TEMP = 'Temp@12345';
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

const allLogs = () => AuditLog.find().sort({ _id: 1 }).lean();
const onlyLog = async (action) => {
  const logs = await AuditLog.find({ action }).lean();
  expect(logs).toHaveLength(1);
  return logs[0];
};

let personCounter = 800;
const newPerson = (extra = {}) => {
  personCounter += 1;
  return {
    name: 'Nina Newhire',
    email: `nina${personCounter}@acme.test`,
    employeeId: String(personCounter),
    password: TEMP,
    role: 'EMPLOYEE',
    ...extra,
  };
};

let nameCounter = 0;
const uniqueName = (base) => `${base} ${(nameCounter += 1)}`;

// ----------------------------------------------------------------------------------
describe('what gets recorded: people', () => {
  test('adding a person', async () => {
    const res = await agents.ceoA.post('/api/users').send(newPerson({ team: id(w.frontend) }));
    expect(res.status).toBe(201);

    const log = await onlyLog('USER_CREATED');
    expect(String(log.actor)).toBe(id(w.ceoA));
    expect(log.actorName).toBe('Ann Head');
    expect(log.actorRole).toBe('COMPANY_HEAD');
    expect(String(log.company)).toBe(id(w.acme));
    expect(log.targetType).toBe('USER');
    expect(String(log.target)).toBe(res.body.user._id);
    expect(log.targetName).toBe('Nina Newhire');
    expect(log.details).toEqual({ role: 'EMPLOYEE', department: 'Technology', team: 'Frontend' });
    expect(log.createdAt).toBeInstanceOf(Date);
  });

  test('adding a Department Head records the department they lead', async () => {
    const legal = await agents.ceoA.post('/api/departments').send({ name: uniqueName('Legal') });
    const res = await agents.ceoA
      .post('/api/users')
      .send(newPerson({ role: 'DEPT_HEAD', department: legal.body.department._id }));
    expect(res.status).toBe(201);

    const log = await onlyLog('USER_CREATED');
    expect(log.details.role).toBe('DEPT_HEAD');
    expect(log.details.department).toBe(legal.body.department.name);
  });

  test('updating a person records which fields changed, never their values', async () => {
    const res = await agents.ceoA.put(`/api/users/${w.feA._id}`).send({ designation: 'Senior Dev' });
    expect(res.status).toBe(200);

    const log = await onlyLog('USER_UPDATED');
    expect(log.details.changed).toEqual(['designation']);
    expect(String(log.target)).toBe(id(w.feA));
    expect(JSON.stringify(log)).not.toContain('Senior Dev');
  });

  test('changing a name records the username change too', async () => {
    await agents.ceoA.put(`/api/users/${w.feB._id}`).send({ name: 'Robert Beta' });

    const log = await onlyLog('USER_UPDATED');
    expect(log.details.changed).toEqual(expect.arrayContaining(['name', 'username']));
    expect(log.targetName).toBe('Robert Beta');
  });

  test('an update that changes nothing records nothing', async () => {
    await agents.ceoA.put(`/api/users/${w.beD._id}`).send({ designation: 'Steady Title' });
    await AuditLog.deleteMany({});

    const res = await agents.ceoA.put(`/api/users/${w.beD._id}`).send({ designation: 'Steady Title' });
    expect(res.status).toBe(200);
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  test('deactivating a person', async () => {
    const res = await agents.ceoA.delete(`/api/users/${w.hrEmp._id}`);
    expect(res.status).toBe(200);

    const log = await onlyLog('USER_DEACTIVATED');
    expect(String(log.target)).toBe(id(w.hrEmp));
    expect(log.targetName).toBe('Hugo Hr');
    expect(log.details).toEqual({ role: 'EMPLOYEE' });
  });

  test('resetting a password records who did it, and never the password', async () => {
    const res = await agents.techHead.post(`/api/users/${w.beE._id}/reset-password`);
    expect(res.status).toBe(200);

    const log = await onlyLog('USER_PASSWORD_RESET');
    expect(log.actorName).toBe('Tom Tech');
    expect(log.actorRole).toBe('DEPT_HEAD');
    expect(String(log.target)).toBe(id(w.beE));
    expect(log.details).toBeUndefined();
    expect(JSON.stringify(log)).not.toContain(res.body.temporaryPassword);
  });
});

// ----------------------------------------------------------------------------------
describe('what gets recorded: departments and teams', () => {
  test('a department: created, renamed, then deleted', async () => {
    const created = await agents.ceoA.post('/api/departments').send({ name: 'Finance' });
    const deptId = created.body.department._id;
    await agents.ceoA.put(`/api/departments/${deptId}`).send({ name: 'Finance Team' });
    const removed = await agents.ceoA.delete(`/api/departments/${deptId}`);
    expect(removed.status).toBe(200);

    const logs = await allLogs();
    expect(logs.map((l) => l.action)).toEqual(['DEPARTMENT_CREATED', 'DEPARTMENT_UPDATED', 'DEPARTMENT_DELETED']);
    expect(logs.map((l) => l.targetName)).toEqual(['Finance', 'Finance Team', 'Finance Team']);
    expect(logs[1].details.changed).toEqual(['name']);
    expect(logs.every((l) => l.targetType === 'DEPARTMENT')).toBe(true);
  });

  test('a team: created by a Department Head, renamed, then deleted', async () => {
    const created = await agents.techHead.post('/api/teams').send({ name: 'DevOps' });
    expect(created.status).toBe(201);
    const teamId = created.body.team._id;
    await agents.techHead.put(`/api/teams/${teamId}`).send({ name: 'Platform Ops' });
    await agents.techHead.delete(`/api/teams/${teamId}`);

    const logs = await allLogs();
    expect(logs.map((l) => l.action)).toEqual(['TEAM_CREATED', 'TEAM_UPDATED', 'TEAM_DELETED']);
    expect(logs[0].actorRole).toBe('DEPT_HEAD');
    expect(logs[0].details).toEqual({ department: 'Technology' });
    expect(logs[1].details.changed).toEqual(['name']);
    expect(logs.every((l) => l.targetType === 'TEAM')).toBe(true);
  });

  test('a rename that changes nothing records nothing', async () => {
    const created = await agents.ceoA.post('/api/departments').send({ name: uniqueName('Steady') });
    await AuditLog.deleteMany({});

    const res = await agents.ceoA
      .put(`/api/departments/${created.body.department._id}`)
      .send({ name: created.body.department.name });
    expect(res.status).toBe(200);
    expect(await AuditLog.countDocuments()).toBe(0);
  });
});

// ----------------------------------------------------------------------------------
describe('what gets recorded: the Platform Owner', () => {
  const makeCompany = async () => {
    const n = (nameCounter += 1);
    const res = await agents.owner.post('/api/platform/companies').send({
      company: { name: `Audit Co ${n}` },
      head: { name: `Head${n}`, email: `head${n}@auditco.test`, employeeId: '1', password: TEMP },
    });
    expect(res.status).toBe(201);
    return res.body;
  };

  test('creating a company', async () => {
    const { company } = await makeCompany();

    const log = await onlyLog('COMPANY_CREATED');
    expect(String(log.company)).toBe(company._id);
    expect(log.actorRole).toBe('PLATFORM_OWNER');
    expect(log.targetType).toBe('COMPANY');
    expect(log.targetName).toBe(company.name);
    expect(log.details.head).toMatch(/^Head/);
    expect(JSON.stringify(log)).not.toContain(TEMP);
  });

  test('renaming a company and changing its status are recorded separately', async () => {
    const { company } = await makeCompany();
    await AuditLog.deleteMany({});

    const res = await agents.owner
      .put(`/api/platform/companies/${company._id}`)
      .send({ name: `${company.name} Renamed`, status: 'INACTIVE' });
    expect(res.status).toBe(200);

    const logs = await allLogs();
    expect(logs.map((l) => l.action).sort()).toEqual(['COMPANY_STATUS_CHANGED', 'COMPANY_UPDATED']);
    expect(logs.find((l) => l.action === 'COMPANY_STATUS_CHANGED').details).toEqual({ status: 'INACTIVE' });
    expect(logs.find((l) => l.action === 'COMPANY_UPDATED').details.changed).toEqual(['name']);
    expect(logs.every((l) => String(l.company) === company._id)).toBe(true);
  });

  test("resetting a Company Head's password", async () => {
    const { company, head } = await makeCompany();
    await AuditLog.deleteMany({});

    const res = await agents.owner.post(`/api/platform/companies/${company._id}/reset-head-password`);
    expect(res.status).toBe(200);

    const log = await onlyLog('COMPANY_HEAD_PASSWORD_RESET');
    expect(String(log.company)).toBe(company._id);
    expect(log.actorRole).toBe('PLATFORM_OWNER');
    expect(log.targetType).toBe('USER');
    expect(String(log.target)).toBe(head._id);
    expect(JSON.stringify(log)).not.toContain(res.body.temporaryPassword);
  });
});

// ----------------------------------------------------------------------------------
describe('what is NOT recorded', () => {
  test('blocked and failed attempts leave no entry', async () => {
    const attempts = [
      agents.feManager.delete(`/api/users/${w.beD._id}`), // another team: 404
      agents.techHead.post('/api/users').send(newPerson({ role: 'DEPT_HEAD' })), // above their rank: 403
      agents.ceoA.post('/api/users').send(newPerson({ team: id(w.frontend), email: w.feA.email })), // duplicate: 409
      agents.ceoA.post('/api/users').send(newPerson({ team: id(w.frontend), name: '' })), // bad input: 400
      agents.ceoA.post('/api/departments').send({ name: 'Technology' }), // duplicate: 409
      agents.owner.post('/api/departments').send({ name: 'Nope' }), // wrong role: 403
      agents.owner.post('/api/platform/companies').send({ company: { name: 'Acme' }, head: {} }), // bad input: 400
    ];
    const results = await Promise.all(attempts);

    expect(results.map((r) => r.status)).toEqual([404, 403, 409, 400, 409, 403, 400]);
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  test('a failing log write never breaks the action', async () => {
    const failing = vi.spyOn(AuditLog, 'create').mockRejectedValueOnce(new Error('disk full'));
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await agents.ceoA.post('/api/departments').send({ name: uniqueName('Unlogged') });

    expect(res.status).toBe(201); // the department was still created
    expect(quiet).toHaveBeenCalledWith('Audit log failed:', 'disk full');
    failing.mockRestore();
    quiet.mockRestore();
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  test('an entry keeps the name from the time, even after the person is renamed', async () => {
    const created = await agents.ceoA.post('/api/users').send(newPerson({ team: id(w.frontend) }));
    await agents.ceoA.put(`/api/users/${created.body.user._id}`).send({ name: 'Nina Renamed' });

    const makeEntry = await onlyLog('USER_CREATED');
    const editEntry = await onlyLog('USER_UPDATED');
    expect(makeEntry.targetName).toBe('Nina Newhire');
    expect(editEntry.targetName).toBe('Nina Renamed');
  });
});

// ----------------------------------------------------------------------------------
describe('reading the log', () => {
  // Three actions as Ann: a department, a person, and an update of that person
  let ids;
  beforeEach(async () => {
    const dept = await agents.ceoA.post('/api/departments').send({ name: uniqueName('Sales') });
    const person = await agents.ceoA.post('/api/users').send(newPerson({ team: id(w.frontend) }));
    await agents.ceoA.put(`/api/users/${person.body.user._id}`).send({ designation: uniqueName('Title') });
    ids = { person: person.body.user._id };
  });

  const read = (agent, query = '') => agent.get(`/api/audit${query}`);

  test('the Company Head sees their own entries, newest first', async () => {
    const res = await read(agents.ceoA);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.page).toBe(1);
    expect(res.body.limit).toBe(25);
    expect(res.body.totalPages).toBe(1);
    expect(res.body.logs.map((l) => l.action)).toEqual(['USER_UPDATED', 'USER_CREATED', 'DEPARTMENT_CREATED']);
    expect(res.body.logs.every((l) => l.company === id(w.acme))).toBe(true);
  });

  test.each(['techHead', 'feManager', 'feA', 'owner'])('%s cannot read the log', async (actor) => {
    const res = await read(agents[actor]);
    expect(res.status).toBe(403);
  });

  test('nobody who is not logged in can read it', async () => {
    const res = await request(app).get('/api/audit');
    expect(res.status).toBe(401);
  });

  test('another company sees none of it, and its own entries stay its own', async () => {
    expect((await read(agents.ceoZ)).body.total).toBe(0);

    await agents.ceoZ.post('/api/departments').send({ name: uniqueName('Zen') });
    expect((await read(agents.ceoZ)).body.total).toBe(1);
    expect((await read(agents.ceoA)).body.total).toBe(3);
  });

  test('nothing can change or remove an entry through the API', async () => {
    for (const method of ['post', 'put', 'patch', 'delete']) {
      const res = await agents.ceoA[method]('/api/audit').send({});
      expect(res.status).toBe(404);
    }
    expect((await read(agents.ceoA)).body.total).toBe(3);
  });

  describe('filters', () => {
    test('by action', async () => {
      expect((await read(agents.ceoA, '?action=USER_CREATED')).body.total).toBe(1);
      expect((await read(agents.ceoA, '?action=USER_DEACTIVATED')).body.total).toBe(0);
    });

    test('by what kind of thing it is about', async () => {
      expect((await read(agents.ceoA, '?targetType=DEPARTMENT')).body.total).toBe(1);
      expect((await read(agents.ceoA, '?targetType=USER')).body.total).toBe(2);
    });

    test('by a name, ignoring capitals', async () => {
      expect((await read(agents.ceoA, '?search=sales')).body.total).toBe(1);
      expect((await read(agents.ceoA, '?search=ANN')).body.total).toBe(3);
    });

    test('by the person who acted, and by the person it was about', async () => {
      expect((await read(agents.ceoA, `?actor=${w.ceoA._id}`)).body.total).toBe(3);
      expect((await read(agents.ceoA, `?actor=${w.techHead._id}`)).body.total).toBe(0);
      expect((await read(agents.ceoA, `?target=${ids.person}`)).body.total).toBe(2);
    });

    test('by date', async () => {
      expect((await read(agents.ceoA, `?from=${day(-1)}&to=${day(1)}`)).body.total).toBe(3);
      expect((await read(agents.ceoA, `?from=${day(1)}`)).body.total).toBe(0);
      expect((await read(agents.ceoA, `?to=${day(-1)}`)).body.total).toBe(0);
    });

    test('filters can be combined', async () => {
      const res = await read(agents.ceoA, `?targetType=USER&target=${ids.person}&action=USER_UPDATED`);
      expect(res.body.total).toBe(1);
    });

    test('filters can only narrow the list, never reach another company', async () => {
      expect((await read(agents.ceoZ, `?actor=${w.ceoA._id}`)).body.total).toBe(0);
      expect((await read(agents.ceoZ, '?action=USER_CREATED')).body.total).toBe(0);
      expect((await read(agents.ceoZ, `?target=${ids.person}`)).body.total).toBe(0);
    });

    test('regular-expression characters in the search are plain text', async () => {
      expect((await read(agents.ceoA, '?search=.*')).body.total).toBe(0);
    });

    test('a bracket trick never shows another company', async () => {
      const res = await read(agents.ceoZ, '?action[$ne]=nothing');
      expect([200, 400]).toContain(res.status);
      if (res.status === 200) expect(res.body.total).toBe(0);
    });

    test.each([
      ['an unknown action', '?action=NOPE'],
      ['two actions at once', '?action=USER_CREATED&action=USER_UPDATED'],
      ['an unknown kind of thing', '?targetType=ROBOT'],
      ['a malformed actor', '?actor=not-an-id'],
      ['a malformed target', '?target=abc'],
      ['two searches at once', '?search=a&search=b'],
      ['an impossible date', '?from=2026-13-45'],
      ['a date in the wrong format', '?to=tomorrow'],
    ])('%s is refused with 400', async (label, query) => {
      const res = await read(agents.ceoA, query);
      expect(res.status).toBe(400);
    });
  });

  describe('paging', () => {
    test('the list is split into pages', async () => {
      const first = await read(agents.ceoA, '?limit=2');
      expect(first.body.logs).toHaveLength(2);
      expect(first.body.total).toBe(3);
      expect(first.body.totalPages).toBe(2);

      const second = await read(agents.ceoA, '?limit=2&page=2');
      expect(second.body.logs).toHaveLength(1);
      expect(second.body.logs[0].action).toBe('DEPARTMENT_CREATED'); // the oldest comes last
    });

    test('silly values are tamed', async () => {
      expect((await read(agents.ceoA, '?limit=1000')).body.limit).toBe(100);
      expect((await read(agents.ceoA, '?limit=0')).body.limit).toBe(25);
      expect((await read(agents.ceoA, '?page=0')).body.page).toBe(1);
    });
  });
});

// ----------------------------------------------------------------------------------
describe('a Company Head sees what the Platform Owner did to their company', () => {
  test('creating the company and resetting its head show up, and the owner still cannot read the log', async () => {
    const n = (nameCounter += 1);
    const email = `auditor${n}@audited.test`;
    const created = await agents.owner.post('/api/platform/companies').send({
      company: { name: `Audited Ltd ${n}` },
      head: { name: `Auditor${n}`, email, employeeId: '1', password: TEMP },
    });
    expect(created.status).toBe(201);
    const companyId = created.body.company._id;

    // the new head must change the temporary password before anything else works
    const first = await loginWith(email, TEMP);
    expect(first.res.status).toBe(200);
    expect((await first.agent.get('/api/audit')).status).toBe(403);
    await first.agent.put('/api/auth/change-password').send({ currentPassword: TEMP, newPassword: 'Brand#New99' });

    const before = await first.agent.get('/api/audit');
    expect(before.status).toBe(200);
    expect(before.body.logs.map((l) => l.action)).toEqual(['COMPANY_CREATED']);
    expect(before.body.logs[0].actorRole).toBe('PLATFORM_OWNER');

    const reset = await agents.owner.post(`/api/platform/companies/${companyId}/reset-head-password`);
    expect(reset.status).toBe(200);

    const second = await loginWith(email, reset.body.temporaryPassword);
    await second.agent
      .put('/api/auth/change-password')
      .send({ currentPassword: reset.body.temporaryPassword, newPassword: 'Another#Pass77' });

    const after = await second.agent.get('/api/audit');
    expect(after.body.logs.map((l) => l.action)).toEqual(['COMPANY_HEAD_PASSWORD_RESET', 'COMPANY_CREATED']);
    expect(after.body.logs.every((l) => l.actorRole === 'PLATFORM_OWNER')).toBe(true);

    expect((await agents.owner.get('/api/audit')).status).toBe(403);
  });
});

// ----------------------------------------------------------------------------------
describe('edits made through the forms report only what really changed', () => {
  // The edit form always sends every field, even the empty ones
  const personForm = (person, designation, contact = {}) => ({
    name: person.name,
    email: person.email,
    employeeId: person.employeeId,
    designation,
    contact: { phone: '', address: '', emergencyContact: '', ...contact },
  });

  const newEmployee = async () => {
    const res = await agents.ceoA.post('/api/users').send(newPerson({ team: id(w.frontend) }));
    expect(res.status).toBe(201);
    await AuditLog.deleteMany({});
    return res.body.user;
  };

  test('a person: only the designation changed, so only the designation is reported', async () => {
    const person = await newEmployee();
    const res = await agents.ceoA.put(`/api/users/${person._id}`).send(personForm(person, 'Support Engineer'));
    expect(res.status).toBe(200);

    const log = await onlyLog('USER_UPDATED');
    expect(log.details.changed).toEqual(['designation']);
  });

  test('saving the same form again records nothing', async () => {
    const person = await newEmployee();
    await agents.ceoA.put(`/api/users/${person._id}`).send(personForm(person, 'Support Engineer'));
    await AuditLog.deleteMany({});

    const again = await agents.ceoA.put(`/api/users/${person._id}`).send(personForm(person, 'Support Engineer'));
    expect(again.status).toBe(200);
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  test('a form with nothing filled in, saved for a person who has nothing, records nothing', async () => {
    const person = await newEmployee();
    const res = await agents.ceoA.put(`/api/users/${person._id}`).send(personForm(person, ''));
    expect(res.status).toBe(200);
    expect(await AuditLog.countDocuments()).toBe(0);
  });

  test('empty boxes are not stored as empty text', async () => {
    const person = await newEmployee();
    await agents.ceoA.put(`/api/users/${person._id}`).send(personForm(person, 'Support Engineer'));

    const stored = await User.findById(person._id).lean();
    expect(stored.contact?.phone).toBeUndefined();
    expect(stored.contact?.address).toBeUndefined();
    expect(stored.contact?.emergencyContact).toBeUndefined();
  });

  test('filling in a phone number, and later clearing it, are each reported as that one field', async () => {
    const person = await newEmployee();

    await agents.ceoA.put(`/api/users/${person._id}`).send(personForm(person, '', { phone: '5551234' }));
    expect((await onlyLog('USER_UPDATED')).details.changed).toEqual(['contact.phone']);
    await AuditLog.deleteMany({});

    await agents.ceoA.put(`/api/users/${person._id}`).send(personForm(person, '', { phone: '' }));
    expect((await onlyLog('USER_UPDATED')).details.changed).toEqual(['contact.phone']);
    expect(JSON.stringify(await allLogs())).not.toContain('5551234'); // the number itself is never logged
  });

  test('a department: renaming with an empty description reports only the name', async () => {
    const created = await agents.ceoA.post('/api/departments').send({ name: uniqueName('Ops') });
    const department = created.body.department;
    await AuditLog.deleteMany({});

    const res = await agents.ceoA
      .put(`/api/departments/${department._id}`)
      .send({ name: `${department.name} Renamed`, description: '' });
    expect(res.status).toBe(200);
    expect((await onlyLog('DEPARTMENT_UPDATED')).details.changed).toEqual(['name']);
  });

  test('a team: renaming with an empty description reports only the name', async () => {
    const created = await agents.techHead.post('/api/teams').send({ name: uniqueName('Crew') });
    const team = created.body.team;
    await AuditLog.deleteMany({});

    const res = await agents.techHead.put(`/api/teams/${team._id}`).send({ name: `${team.name} Renamed`, description: '' });
    expect(res.status).toBe(200);
    expect((await onlyLog('TEAM_UPDATED')).details.changed).toEqual(['name']);
  });

  test('a company: renaming with an empty domain reports only the name', async () => {
    const n = (nameCounter += 1);
    const created = await agents.owner.post('/api/platform/companies').send({
      company: { name: `Formed Co ${n}` },
      head: { name: `Former${n}`, email: `former${n}@formed.test`, employeeId: '1', password: TEMP },
    });
    const { company } = created.body;
    await AuditLog.deleteMany({});

    const res = await agents.owner
      .put(`/api/platform/companies/${company._id}`)
      .send({ name: `${company.name} Renamed`, domain: '' });
    expect(res.status).toBe(200);
    expect((await onlyLog('COMPANY_UPDATED')).details.changed).toEqual(['name']);
  });
});