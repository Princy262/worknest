import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import Team from '../models/Team.js';
import User from '../models/User.js';
import { startDb, stopDb } from './helpers/db.js';
import { PASSWORD, buildWorld, loginAll } from './helpers/fixtures.js';

let w; // the world: every company, department, team and person
let agents; // one logged-in "browser" per person

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  agents = await loginAll(w, ['ceoA', 'techHead', 'hrHead', 'feManager', 'beManager', 'feA', 'owner', 'ceoZ']);
});

afterAll(stopDb);

const id = (doc) => String(doc._id);
const namesOf = (res) => res.body.teams.map((t) => t.name).sort();
const UNKNOWN_ID = '0'.repeat(24); // a well-formed ID that belongs to nobody

// ----------------------------------------------------------------------------------
describe('who can use the team routes at all', () => {
  const REQUESTS = [
    ['list teams', (agent) => agent.get('/api/teams')],
    ['open a team', (agent) => agent.get(`/api/teams/${w.frontend._id}`)],
    ['create a team', (agent) => agent.post('/api/teams').send({ name: 'Sneaky', department: id(w.tech) })],
    ['rename a team', (agent) => agent.put(`/api/teams/${w.frontend._id}`).send({ name: 'Sneaky' })],
    ['delete a team', (agent) => agent.delete(`/api/teams/${w.frontend._id}`)],
  ];

  describe.each(['feA', 'owner'])('%s', (actor) => {
    test.each(REQUESTS)('cannot %s', async (label, send) => {
      const res = await send(agents[actor]);
      expect(res.status).toBe(403);
    });
  });

  test.each(REQUESTS.slice(2))('a Team Manager can read teams but cannot %s', async (label, send) => {
    const res = await send(agents.feManager);
    expect(res.status).toBe(403);
  });

  test('none of those attempts changed anything', async () => {
    expect((await Team.findById(w.frontend._id)).name).toBe('Frontend');
    expect(await Team.countDocuments({ name: 'Sneaky' })).toBe(0);
  });
});

// ----------------------------------------------------------------------------------
describe('listing teams', () => {
  test('a Company Head sees every team of their company, with department and manager named', async () => {
    const res = await agents.ceoA.get('/api/teams');
    expect(res.status).toBe(200);
    expect(namesOf(res)).toEqual(['Backend', 'Frontend']);

    const frontend = res.body.teams.find((t) => t.name === 'Frontend');
    expect(frontend.department.name).toBe('Technology');
    expect(frontend.manager.name).toBe('Fay Front');
    expect(frontend.manager.password).toBeUndefined();
  });

  test.each([
    ['techHead', ['Backend', 'Frontend']],
    ['hrHead', []],
    ['feManager', ['Frontend']],
    ['beManager', ['Backend']],
    ['ceoZ', ['Support']],
  ])('%s sees exactly %j', async (actor, expected) => {
    const res = await agents[actor].get('/api/teams');
    expect(res.status).toBe(200);
    expect(namesOf(res)).toEqual(expected);
  });

  describe('the department filter can only narrow the list, never widen it', () => {
    test.each([
      ['ceoA', 'tech', 2],
      ['ceoA', 'hr', 0],
      ['ceoA', 'zDept', 0],
      ['techHead', 'hr', 0],
      ['feManager', 'tech', 1],
      ['feManager', 'hr', 0],
    ])('%s filtering by the %s department gets %i teams', async (actor, department, count) => {
      const res = await agents[actor].get(`/api/teams?department=${w[department]._id}`);
      expect(res.status).toBe(200);
      expect(res.body.teams).toHaveLength(count);
    });

    test('a malformed department is refused with 400', async () => {
      const res = await agents.ceoA.get('/api/teams?department=not-an-id');
      expect(res.status).toBe(400);
    });
  });
});

// ----------------------------------------------------------------------------------
describe('opening one team', () => {
  test('shows the team and how many active people it has', async () => {
    const res = await agents.ceoA.get(`/api/teams/${w.frontend._id}`);
    expect(res.status).toBe(200);
    expect(res.body.team.name).toBe('Frontend');
    expect(res.body.team.manager.name).toBe('Fay Front');
    expect(res.body.memberCount).toBe(3); // Fay, Alice and Bob
  });

  test.each([
    ['ceoA', 'frontend', 200],
    ['ceoA', 'backend', 200],
    ['ceoA', 'zTeam', 404],
    ['techHead', 'backend', 200],
    ['hrHead', 'frontend', 404],
    ['hrHead', 'backend', 404],
    ['feManager', 'frontend', 200],
    ['feManager', 'backend', 404],
    ['beManager', 'frontend', 404],
    ['ceoZ', 'frontend', 404],
    ['ceoZ', 'zTeam', 200],
  ])('%s opens the %s team and gets %i', async (actor, team, status) => {
    const res = await agents[actor].get(`/api/teams/${w[team]._id}`);
    expect(res.status).toBe(status);
    if (status === 404) expect(res.body.team).toBeUndefined();
  });

  test('a malformed ID is refused with 400, and an unknown one is not found', async () => {
    expect((await agents.ceoA.get('/api/teams/not-an-id')).status).toBe(400);
    expect((await agents.ceoA.get(`/api/teams/${UNKNOWN_ID}`)).status).toBe(404);
  });
});

// ----------------------------------------------------------------------------------
describe('creating teams', () => {
  test('a Company Head creates a team in a department of their own company', async () => {
    const res = await agents.ceoA
      .post('/api/teams')
      .send({ name: 'QA', description: 'Testing', department: id(w.tech) });
    expect(res.status).toBe(201);
    expect(res.body.team.name).toBe('QA');
    expect(res.body.team.department).toBe(id(w.tech));
    expect(res.body.team.company).toBe(id(w.acme));
    expect(res.body.team.manager).toBeUndefined();
  });

  test('a Company Head must say which department', async () => {
    const res = await agents.ceoA.post('/api/teams').send({ name: 'Nowhere' });
    expect(res.status).toBe(400);
  });

  test.each([
    ['a malformed department', 'not-an-id', 400],
    ['a department of another company', 'zDept', 404],
  ])('%s is refused', async (label, department, status) => {
    const value = department === 'zDept' ? id(w.zDept) : department;
    const res = await agents.ceoA.post('/api/teams').send({ name: 'Elsewhere', department: value });
    expect(res.status).toBe(status);
  });

  test('the company in the request body is ignored', async () => {
    const res = await agents.ceoA
      .post('/api/teams')
      .send({ name: 'Mobile', department: id(w.tech), company: id(w.zenith) });
    expect(res.status).toBe(201);
    expect(res.body.team.company).toBe(id(w.acme));
  });

  test('a Department Head creates teams in their own department without saying which', async () => {
    const res = await agents.techHead.post('/api/teams').send({ name: 'DevOps' });
    expect(res.status).toBe(201);
    expect(res.body.team.department).toBe(id(w.tech));
  });

  test('a Department Head cannot place a team in another department by asking', async () => {
    const res = await agents.techHead.post('/api/teams').send({ name: 'Spy', department: id(w.hr) });
    expect(res.status).toBe(201);
    expect(res.body.team.department).toBe(id(w.tech)); // it landed in their own department
    expect(await Team.countDocuments({ name: 'Spy', department: w.hr._id })).toBe(0);
  });

  test('the other Department Head creates a team in their own department', async () => {
    const res = await agents.hrHead.post('/api/teams').send({ name: 'Payroll' });
    expect(res.status).toBe(201);
    expect(res.body.team.department).toBe(id(w.hr));
  });

  test('a name already used in the same department is refused with 409', async () => {
    const res = await agents.ceoA.post('/api/teams').send({ name: 'Backend', department: id(w.tech) });
    expect(res.status).toBe(409);
  });

  test('another department, or another company, may use the same name', async () => {
    const inHr = await agents.ceoA.post('/api/teams').send({ name: 'Frontend', department: id(w.hr) });
    expect(inHr.status).toBe(201);

    const inZenith = await agents.ceoZ.post('/api/teams').send({ name: 'Frontend', department: id(w.zDept) });
    expect(inZenith.status).toBe(201);
  });

  test.each([
    ['nothing', {}],
    ['an empty name', { name: '' }],
    ['only spaces', { name: '   ' }],
    ['a number', { name: 123 }],
    ['an object', { name: { $ne: '' } }],
  ])('%s as the name is refused with 400', async (label, body) => {
    const res = await agents.ceoA.post('/api/teams').send({ department: id(w.tech), ...body });
    expect(res.status).toBe(400);
  });
});

// ----------------------------------------------------------------------------------
describe('renaming teams', () => {
  const makeOne = async (name) => {
    const res = await agents.ceoA.post('/api/teams').send({ name, department: id(w.tech) });
    expect(res.status).toBe(201);
    return res.body.team._id;
  };

  test('a Company Head renames a team and changes its description', async () => {
    const teamId = await makeOne('Data');
    const res = await agents.ceoA.put(`/api/teams/${teamId}`).send({ name: 'Data Science', description: 'Models' });
    expect(res.status).toBe(200);
    expect(res.body.team.name).toBe('Data Science');
    expect(res.body.team.description).toBe('Models');
  });

  test('a Department Head updates a team of their own department', async () => {
    const res = await agents.techHead.put(`/api/teams/${w.backend._id}`).send({ description: 'Servers and APIs' });
    expect(res.status).toBe(200);
    expect(res.body.team.description).toBe('Servers and APIs');
  });

  test("a Department Head cannot touch another department's team", async () => {
    const res = await agents.hrHead.put(`/api/teams/${w.frontend._id}`).send({ name: 'Taken Over' });
    expect(res.status).toBe(404);
    expect((await Team.findById(w.frontend._id)).name).toBe('Frontend');
  });

  test("another company's Company Head cannot rename it", async () => {
    const res = await agents.ceoZ.put(`/api/teams/${w.frontend._id}`).send({ name: 'Taken Over' });
    expect(res.status).toBe(404);
    expect((await Team.findById(w.frontend._id)).name).toBe('Frontend');
  });

  test('a new name that another team in the department already has is refused with 409', async () => {
    const teamId = await makeOne('Platform');
    const res = await agents.ceoA.put(`/api/teams/${teamId}`).send({ name: 'Backend' });
    expect(res.status).toBe(409);
  });

  test('a team cannot be moved to another department or company through an update', async () => {
    const teamId = await makeOne('Stays Put');
    const res = await agents.ceoA
      .put(`/api/teams/${teamId}`)
      .send({ name: 'Stays Put 2', department: id(w.hr), company: id(w.zenith), manager: id(w.zackEmp) });
    expect(res.status).toBe(200);

    const after = await Team.findById(teamId);
    expect(after.name).toBe('Stays Put 2');
    expect(String(after.department)).toBe(id(w.tech));
    expect(String(after.company)).toBe(id(w.acme));
    expect(after.manager).toBeFalsy();
  });

  test.each([
    ['an empty name', { name: '' }],
    ['a name that is not text', { name: 123 }],
    ['a description that is not text', { description: 123 }],
  ])('%s is refused with 400', async (label, body) => {
    const res = await agents.ceoA.put(`/api/teams/${w.backend._id}`).send(body);
    expect(res.status).toBe(400);
  });

  test('a malformed ID is refused with 400, and an unknown one is not found', async () => {
    expect((await agents.ceoA.put('/api/teams/not-an-id').send({ name: 'x' })).status).toBe(400);
    expect((await agents.ceoA.put(`/api/teams/${UNKNOWN_ID}`).send({ name: 'x' })).status).toBe(404);
  });
});

// ----------------------------------------------------------------------------------
describe('deleting teams', () => {
  test('a team with active members cannot be deleted', async () => {
    const res = await agents.ceoA.delete(`/api/teams/${w.frontend._id}`);
    expect(res.status).toBe(409);
    expect(res.body.message).toContain('active members');
    expect(await Team.exists({ _id: w.frontend._id })).toBeTruthy();
  });

  test('an empty team can be deleted, and is then gone', async () => {
    const created = await agents.techHead.post('/api/teams').send({ name: 'Throwaway' });
    const teamId = created.body.team._id;

    expect((await agents.techHead.delete(`/api/teams/${teamId}`)).status).toBe(200);
    expect((await agents.ceoA.get(`/api/teams/${teamId}`)).status).toBe(404);
  });

  test('a team whose only people are deactivated can be deleted', async () => {
    const created = await agents.ceoA.post('/api/teams').send({ name: 'Old Crew', department: id(w.tech) });
    const teamId = created.body.team._id;

    await User.create({
      name: 'Past Member',
      email: 'past.member@acme.test',
      employeeId: '960',
      username: 'Past960',
      password: PASSWORD,
      role: 'EMPLOYEE',
      company: w.acme._id,
      department: w.tech._id,
      team: teamId,
      employmentStatus: 'INACTIVE',
    });

    expect((await agents.ceoA.delete(`/api/teams/${teamId}`)).status).toBe(200);
  });

  test("a Department Head cannot delete another department's team", async () => {
    const res = await agents.techHead.delete(`/api/teams/${w.zTeam._id}`);
    expect(res.status).toBe(404);

    const payroll = await Team.findOne({ name: 'Payroll', department: w.hr._id });
    expect((await agents.techHead.delete(`/api/teams/${payroll._id}`)).status).toBe(404);
    expect(await Team.exists({ _id: payroll._id })).toBeTruthy();
  });

  test("another company's Company Head cannot delete it", async () => {
    const res = await agents.ceoZ.delete(`/api/teams/${w.backend._id}`);
    expect(res.status).toBe(404);
    expect(await Team.exists({ _id: w.backend._id })).toBeTruthy();
  });

  test('a malformed ID is refused with 400, and an unknown one is not found', async () => {
    expect((await agents.ceoA.delete('/api/teams/not-an-id')).status).toBe(400);
    expect((await agents.ceoA.delete(`/api/teams/${UNKNOWN_ID}`)).status).toBe(404);
  });
});

// ----------------------------------------------------------------------------------
describe('after everything above', () => {
  test('the original teams and their managers are exactly as they were', async () => {
    const frontend = await Team.findById(w.frontend._id);
    const backend = await Team.findById(w.backend._id);
    expect(frontend.name).toBe('Frontend');
    expect(String(frontend.manager)).toBe(id(w.feManager));
    expect(backend.name).toBe('Backend');
    expect(String(backend.manager)).toBe(id(w.beManager));
  });
});