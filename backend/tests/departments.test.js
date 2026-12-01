import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import Department from '../models/Department.js';
import User from '../models/User.js';
import { startDb, stopDb } from './helpers/db.js';
import { PASSWORD, buildWorld, loginAll } from './helpers/fixtures.js';

let w; // the world: every company, department, team and person
let agents; // one logged-in "browser" per person

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  agents = await loginAll(w, ['ceoA', 'techHead', 'hrHead', 'feManager', 'feA', 'owner', 'ceoZ']);
});

afterAll(stopDb);

const id = (doc) => String(doc._id);
const namesOf = (res) => res.body.departments.map((d) => d.name).sort();
const UNKNOWN_ID = '0'.repeat(24); // a well-formed ID that belongs to nobody

// ----------------------------------------------------------------------------------
describe('who can use the department routes at all', () => {
  const REQUESTS = [
    ['list departments', (agent) => agent.get('/api/departments')],
    ['open a department', (agent) => agent.get(`/api/departments/${w.tech._id}`)],
    ['create a department', (agent) => agent.post('/api/departments').send({ name: 'Sneaky' })],
    ['rename a department', (agent) => agent.put(`/api/departments/${w.tech._id}`).send({ name: 'Sneaky' })],
    ['delete a department', (agent) => agent.delete(`/api/departments/${w.tech._id}`)],
  ];

  describe.each(['feManager', 'feA', 'owner'])('%s', (actor) => {
    test.each(REQUESTS)('cannot %s', async (label, send) => {
      const res = await send(agents[actor]);
      expect(res.status).toBe(403);
    });
  });

  test.each(REQUESTS.slice(2))('a Department Head cannot %s', async (label, send) => {
    const res = await send(agents.techHead);
    expect(res.status).toBe(403);
  });

  test('none of those attempts changed anything', async () => {
    expect((await Department.findById(w.tech._id)).name).toBe('Technology');
    expect(await Department.countDocuments({ name: 'Sneaky' })).toBe(0);
  });
});

// ----------------------------------------------------------------------------------
describe('listing departments', () => {
  test('a Company Head sees every department of their own company, with the head named', async () => {
    const res = await agents.ceoA.get('/api/departments');
    expect(res.status).toBe(200);
    expect(namesOf(res)).toEqual(['HR', 'Technology']);

    const technology = res.body.departments.find((d) => d.name === 'Technology');
    expect(technology.head.name).toBe('Tom Tech');
    expect(technology.head.email).toBe(w.techHead.email);
    expect(technology.head.password).toBeUndefined();
    expect(technology.head.role).toBeUndefined();
  });

  test.each([
    ['techHead', ['Technology']],
    ['hrHead', ['HR']],
    ['ceoZ', ['Operations']],
  ])('%s sees only %j', async (actor, expected) => {
    const res = await agents[actor].get('/api/departments');
    expect(res.status).toBe(200);
    expect(namesOf(res)).toEqual(expected);
  });
});

// ----------------------------------------------------------------------------------
describe('opening one department', () => {
  test('a Company Head sees its teams, with their managers named', async () => {
    const res = await agents.ceoA.get(`/api/departments/${w.tech._id}`);
    expect(res.status).toBe(200);
    expect(res.body.department.name).toBe('Technology');
    expect(res.body.teams.map((t) => t.name).sort()).toEqual(['Backend', 'Frontend']);

    const frontend = res.body.teams.find((t) => t.name === 'Frontend');
    expect(frontend.manager.name).toBe('Fay Front');
  });

  test.each([
    ['ceoA', 'tech', 200],
    ['ceoA', 'hr', 200],
    ['ceoA', 'zDept', 404],
    ['techHead', 'tech', 200],
    ['techHead', 'hr', 404],
    ['techHead', 'zDept', 404],
    ['hrHead', 'tech', 404],
    ['hrHead', 'hr', 200],
    ['ceoZ', 'tech', 404],
    ['ceoZ', 'hr', 404],
    ['ceoZ', 'zDept', 200],
  ])('%s opens the %s department and gets %i', async (actor, department, status) => {
    const res = await agents[actor].get(`/api/departments/${w[department]._id}`);
    expect(res.status).toBe(status);
    if (status === 404) expect(res.body.department).toBeUndefined();
  });

  test('a malformed ID is refused with 400, and an unknown one is not found', async () => {
    expect((await agents.ceoA.get('/api/departments/not-an-id')).status).toBe(400);
    expect((await agents.ceoA.get(`/api/departments/${UNKNOWN_ID}`)).status).toBe(404);
  });
});

// ----------------------------------------------------------------------------------
describe('creating departments', () => {
  test('a Company Head creates one in their own company', async () => {
    const res = await agents.ceoA.post('/api/departments').send({ name: 'Finance', description: 'Money matters' });
    expect(res.status).toBe(201);
    expect(res.body.department.name).toBe('Finance');
    expect(res.body.department.description).toBe('Money matters');
    expect(res.body.department.company).toBe(id(w.acme));
    expect(res.body.department.head).toBeUndefined();
  });

  test('the company in the request body is ignored', async () => {
    const res = await agents.ceoA.post('/api/departments').send({ name: 'Sales', company: id(w.zenith) });
    expect(res.status).toBe(201);
    expect(res.body.department.company).toBe(id(w.acme));

    const zenithList = await agents.ceoZ.get('/api/departments');
    expect(namesOf(zenithList)).not.toContain('Sales');
  });

  test('the name is trimmed, and a description that is not text is ignored', async () => {
    const res = await agents.ceoA.post('/api/departments').send({ name: '  Marketing  ', description: 123 });
    expect(res.status).toBe(201);
    expect(res.body.department.name).toBe('Marketing');
    expect(res.body.department.description).toBeUndefined();
  });

  test('a name already used in the same company is refused with 409', async () => {
    const res = await agents.ceoA.post('/api/departments').send({ name: 'Technology' });
    expect(res.status).toBe(409);
  });

  test('another company may use the same name', async () => {
    const res = await agents.ceoZ.post('/api/departments').send({ name: 'Technology' });
    expect(res.status).toBe(201);
    expect(res.body.department.company).toBe(id(w.zenith));
  });

  test.each([
    ['nothing', {}],
    ['an empty name', { name: '' }],
    ['only spaces', { name: '   ' }],
    ['a number', { name: 123 }],
    ['an object', { name: { $ne: '' } }],
    ['a list', { name: ['HR'] }],
  ])('%s as the name is refused with 400', async (label, body) => {
    const res = await agents.ceoA.post('/api/departments').send(body);
    expect(res.status).toBe(400);
  });
});

// ----------------------------------------------------------------------------------
describe('renaming departments', () => {
  const makeOne = async (name) => {
    const res = await agents.ceoA.post('/api/departments').send({ name });
    expect(res.status).toBe(201);
    return res.body.department._id;
  };

  test('a Company Head renames a department and changes its description', async () => {
    const deptId = await makeOne('Legal');
    const res = await agents.ceoA.put(`/api/departments/${deptId}`).send({ name: 'Legal Affairs', description: 'Contracts' });
    expect(res.status).toBe(200);
    expect(res.body.department.name).toBe('Legal Affairs');
    expect(res.body.department.description).toBe('Contracts');
  });

  test('a new name that another department already has is refused with 409', async () => {
    const deptId = await makeOne('Support Desk');
    const res = await agents.ceoA.put(`/api/departments/${deptId}`).send({ name: 'HR' });
    expect(res.status).toBe(409);
  });

  test('company and head cannot be changed through a rename', async () => {
    const deptId = await makeOne('Plans');
    const res = await agents.ceoA
      .put(`/api/departments/${deptId}`)
      .send({ name: 'Plans B', company: id(w.zenith), head: id(w.zackEmp) });
    expect(res.status).toBe(200);

    const after = await Department.findById(deptId);
    expect(after.name).toBe('Plans B');
    expect(String(after.company)).toBe(id(w.acme));
    expect(after.head).toBeFalsy();
  });

  test.each([
    ['an empty name', { name: '' }],
    ['a name that is not text', { name: 123 }],
    ['a description that is not text', { description: 123 }],
  ])('%s is refused with 400', async (label, body) => {
    const res = await agents.ceoA.put(`/api/departments/${w.hr._id}`).send(body);
    expect(res.status).toBe(400);
  });

  test("another company's Company Head cannot rename it", async () => {
    const res = await agents.ceoZ.put(`/api/departments/${w.tech._id}`).send({ name: 'Taken Over' });
    expect(res.status).toBe(404);
    expect((await Department.findById(w.tech._id)).name).toBe('Technology');
  });

  test('a malformed ID is refused with 400, and an unknown one is not found', async () => {
    expect((await agents.ceoA.put('/api/departments/not-an-id').send({ name: 'x' })).status).toBe(400);
    expect((await agents.ceoA.put(`/api/departments/${UNKNOWN_ID}`).send({ name: 'x' })).status).toBe(404);
  });
});

// ----------------------------------------------------------------------------------
describe('deleting departments', () => {
  test('a department that still has teams cannot be deleted', async () => {
    const res = await agents.ceoA.delete(`/api/departments/${w.tech._id}`);
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('teams');
    expect(await Department.exists({ _id: w.tech._id })).toBeTruthy();
  });

  test('a department that still has active people cannot be deleted', async () => {
    const res = await agents.ceoA.delete(`/api/departments/${w.hr._id}`);
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('active people');
    expect(await Department.exists({ _id: w.hr._id })).toBeTruthy();
  });

  test('an empty department can be deleted, and is then gone', async () => {
    const created = await agents.ceoA.post('/api/departments').send({ name: 'Temporary' });
    const deptId = created.body.department._id;

    const res = await agents.ceoA.delete(`/api/departments/${deptId}`);
    expect(res.status).toBe(200);
    expect((await agents.ceoA.get(`/api/departments/${deptId}`)).status).toBe(404);
  });

  test('a department whose only people are deactivated can be deleted', async () => {
    const created = await agents.ceoA.post('/api/departments').send({ name: 'Archive' });
    const deptId = created.body.department._id;

    await User.create({
      name: 'Old Timer',
      email: 'old.timer@acme.test',
      employeeId: '950',
      username: 'Old950',
      password: PASSWORD,
      role: 'EMPLOYEE',
      company: w.acme._id,
      department: deptId,
      employmentStatus: 'INACTIVE',
    });

    const res = await agents.ceoA.delete(`/api/departments/${deptId}`);
    expect(res.status).toBe(200);
  });

  test("another company's Company Head cannot delete it", async () => {
    const res = await agents.ceoZ.delete(`/api/departments/${w.hr._id}`);
    expect(res.status).toBe(404);
    expect(await Department.exists({ _id: w.hr._id })).toBeTruthy();
  });

  test('a malformed ID is refused with 400, and an unknown one is not found', async () => {
    expect((await agents.ceoA.delete('/api/departments/not-an-id')).status).toBe(400);
    expect((await agents.ceoA.delete(`/api/departments/${UNKNOWN_ID}`)).status).toBe(404);
  });
});

// ----------------------------------------------------------------------------------
describe('after everything above', () => {
  test('the original departments and their heads are exactly as they were', async () => {
    const technology = await Department.findById(w.tech._id);
    const hr = await Department.findById(w.hr._id);
    expect(technology.name).toBe('Technology');
    expect(String(technology.head)).toBe(id(w.techHead));
    expect(hr.name).toBe('HR');
    expect(String(hr.head)).toBe(id(w.hrHead));
  });
});