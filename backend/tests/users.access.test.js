import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import app from '../app.js';
import User from '../models/User.js';
import { startDb, stopDb } from './helpers/db.js';
import { buildWorld, loginAll } from './helpers/fixtures.js';

// ----------------------------------------------------------------------------------
// THE RULES, written out by hand (not copied from the code, so the tests check the code)
// ----------------------------------------------------------------------------------

// Who each person may see. Everyone else must get "not found".
const VISIBLE = {
  ceoA: ['ceoA', 'techHead', 'hrHead', 'feManager', 'beManager', 'feA', 'feB', 'beD', 'beE', 'hrEmp'],
  techHead: ['techHead', 'feManager', 'beManager', 'feA', 'feB', 'beD', 'beE'],
  hrHead: ['hrHead', 'hrEmp'],
  feManager: ['feManager', 'feA', 'feB'],
  beManager: ['beManager', 'beD', 'beE'],
  feA: ['feA'],
  ceoZ: ['ceoZ', 'zoeHead', 'zackEmp'],
};

// How senior each person is. You can only manage people who are visible to you,
// are not you, and rank below you.
const RANK = {
  owner: 5,
  ceoA: 4, ceoZ: 4,
  techHead: 3, hrHead: 3, zoeHead: 3,
  feManager: 2, beManager: 2,
  feA: 1, feB: 1, beD: 1, beE: 1, hrEmp: 1, zackEmp: 1,
};

const TARGETS = Object.keys(RANK); // every person an action can be aimed at
const MANAGERS = ['ceoA', 'techHead', 'hrHead', 'feManager', 'beManager', 'ceoZ'];

// The answer a management action must get when it is NOT allowed.
// Returns null when the action IS allowed (those cases change data, so Part 2 tests them).
const blockedStatus = (actor, target) => {
  if (!VISIBLE[actor].includes(target)) return 404; // outside your scope: the person "does not exist" for you
  if (actor === target) return 403; // nobody manages themselves here
  if (RANK[target] >= RANK[actor]) return 403; // you cannot manage someone of equal or higher rank
  return null;
};

let w; // the world: every company, department, team and person
let agents; // one logged-in "browser" per person
let initialCount; // how many people existed before the tests started

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  agents = await loginAll(w, ['owner', 'ceoA', 'techHead', 'hrHead', 'feManager', 'beManager', 'feA', 'ceoZ']);
  initialCount = await User.countDocuments();
});

afterAll(stopDb);

// ----------------------------------------------------------------------------------
describe('requests without a valid login', () => {
  const cookie = (token) => ['token=' + token];

  test('no cookie at all is refused', async () => {
    const res = await request(app).get('/api/users');
    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Not logged in');
  });

  test('a garbage cookie is refused', async () => {
    const res = await request(app).get('/api/users').set('Cookie', cookie('not-a-real-token'));
    expect(res.status).toBe(401);
  });

  test('a token signed with a different secret is refused', async () => {
    const forged = jwt.sign({ id: String(w.ceoA._id) }, 'some-other-secret');
    const res = await request(app).get('/api/users').set('Cookie', cookie(forged));
    expect(res.status).toBe(401);
  });

  test('a token for a person who does not exist is refused', async () => {
    const ghost = jwt.sign({ id: '0'.repeat(24) }, process.env.JWT_SECRET);
    const res = await request(app).get('/api/users').set('Cookie', cookie(ghost));
    expect(res.status).toBe(401);
  });

  test('an expired token is refused', async () => {
    const expired = jwt.sign(
      { id: String(w.ceoA._id), exp: Math.floor(Date.now() / 1000) - 60 },
      process.env.JWT_SECRET
    );
    const res = await request(app).get('/api/users').set('Cookie', cookie(expired));
    expect(res.status).toBe(401);
  });

  test('a correctly signed token for a real person works (so the tests above mean something)', async () => {
    const good = jwt.sign({ id: String(w.ceoA._id) }, process.env.JWT_SECRET);
    const res = await request(app).get('/api/users').set('Cookie', cookie(good));
    expect(res.status).toBe(200);
  });
});

// ----------------------------------------------------------------------------------
describe('who can open whose profile (GET /api/users/:id)', () => {
  const cases = Object.keys(VISIBLE).flatMap((actor) =>
    TARGETS.map((target) => [actor, target, VISIBLE[actor].includes(target) ? 200 : 404])
  );

  test.each(cases)('%s opens the profile of %s and gets %i', async (actor, target, status) => {
    const res = await agents[actor].get(`/api/users/${w[target]._id}`);
    expect(res.status).toBe(status);
    if (status === 200) {
      expect(res.body.user.email).toBe(w[target].email);
    } else {
      expect(res.body.user).toBeUndefined(); // nothing about the person leaks
    }
  });
});

// ----------------------------------------------------------------------------------
describe('who appears in the people list (GET /api/users)', () => {
  const emailsOf = (res) => res.body.users.map((u) => u.email).sort();
  const expectedFor = (actor) => VISIBLE[actor].map((key) => w[key].email).sort();

  test.each(['ceoA', 'techHead', 'hrHead', 'feManager', 'beManager', 'ceoZ'])(
    '%s sees exactly the people in their own scope',
    async (actor) => {
      const res = await agents[actor].get('/api/users');
      expect(res.status).toBe(200);
      expect(emailsOf(res)).toEqual(expectedFor(actor));
      expect(res.body.total).toBe(VISIBLE[actor].length);
    }
  );

  describe('search and filters can only narrow the list, never widen it', () => {
    test('a Team Manager filtering by another department gets nobody', async () => {
      const res = await agents.feManager.get(`/api/users?department=${w.hr._id}`);
      expect(res.body.total).toBe(0);
    });

    test('a Team Manager filtering by another team gets nobody', async () => {
      const res = await agents.feManager.get(`/api/users?team=${w.backend._id}`);
      expect(res.body.total).toBe(0);
    });

    test('a Team Manager filtering by a role above their team gets nobody', async () => {
      const res = await agents.feManager.get('/api/users?role=DEPT_HEAD');
      expect(res.body.total).toBe(0);
    });

    test("a Team Manager searching for another team's employee by name gets nobody", async () => {
      const res = await agents.feManager.get('/api/users?search=Dan');
      expect(res.body.total).toBe(0);
    });

    test('a query-operator trick never returns anyone outside the scope', async () => {
      const res = await agents.feManager.get('/api/users').query('role[$ne]=EMPLOYEE');
      expect([200, 400]).toContain(res.status);
      if (res.status === 200) {
        const allowed = VISIBLE.feManager.map((key) => w[key].email);
        for (const user of res.body.users) expect(allowed).toContain(user.email);
      }
    });

    test('the Company Head can find a person by name', async () => {
      const res = await agents.ceoA.get('/api/users?search=Dan');
      expect(res.body.total).toBe(1);
    });

    test('the Company Head can filter by team', async () => {
      const res = await agents.ceoA.get(`/api/users?team=${w.backend._id}`);
      expect(res.body.total).toBe(3);
    });

    test('the Company Head can filter by role', async () => {
      const res = await agents.ceoA.get('/api/users?role=EMPLOYEE');
      expect(res.body.total).toBe(5);
    });

    test('regular-expression characters in the search box are treated as plain text', async () => {
      const res = await agents.ceoA.get('/api/users?search=.*');
      expect(res.body.total).toBe(0);
    });

    test('a Department Head can filter by status inside their department', async () => {
      const res = await agents.techHead.get('/api/users?employmentStatus=ACTIVE');
      expect(res.body.total).toBe(7);
    });
  });
});

// ----------------------------------------------------------------------------------
describe('employees and the Platform Owner cannot use the management routes at all', () => {
  const MANAGEMENT_REQUESTS = [
    ['list people', (agent) => agent.get('/api/users')],
    [
      'add a person',
      (agent) =>
        agent.post('/api/users').send({
          name: 'Test Person', email: 'test.person@acme.test', employeeId: '901',
          password: 'Passw0rd!x', role: 'EMPLOYEE',
        }),
    ],
    ['update', (agent, id) => agent.put(`/api/users/${id}`).send({ designation: 'Hacked' })],
    ['deactivate', (agent, id) => agent.delete(`/api/users/${id}`)],
    ['reset a password', (agent, id) => agent.post(`/api/users/${id}/reset-password`)],
  ];

  describe.each(['feA', 'owner'])('%s', (actor) => {
    test.each(MANAGEMENT_REQUESTS)('cannot %s', async (label, send) => {
      const res = await send(agents[actor], w.feB._id);
      expect(res.status).toBe(403);
    });
  });

  test('the Platform Owner cannot open any employee profile', async () => {
    const res = await agents.owner.get(`/api/users/${w.feA._id}`);
    expect(res.status).toBe(403);
  });
});

// ----------------------------------------------------------------------------------
describe('management actions that must be blocked', () => {
  const blockedCases = MANAGERS.flatMap((actor) =>
    TARGETS.map((target) => [actor, target, blockedStatus(actor, target)]).filter(
      ([, , status]) => status !== null
    )
  );

  const ACTIONS = [
    ['update', (agent, id) => agent.put(`/api/users/${id}`).send({ designation: 'Hacked' })],
    ['deactivate', (agent, id) => agent.delete(`/api/users/${id}`)],
    ['reset the password of', (agent, id) => agent.post(`/api/users/${id}/reset-password`)],
  ];

  for (const [label, send] of ACTIONS) {
    describe(`${label}`, () => {
      test.each(blockedCases)('%s tries it on %s and gets %i', async (actor, target, status) => {
        const res = await send(agents[actor], w[target]._id);
        expect(res.status).toBe(status);
      });
    });
  }
});

// ----------------------------------------------------------------------------------
describe('creating people: nobody can create a role at or above their own, or outside their scope', () => {
  const body = (role, extra = {}) => ({
    name: 'Mallory Test',
    email: `mallory.${role.toLowerCase()}@acme.test`,
    employeeId: '900',
    password: 'Passw0rd!x',
    role,
    ...extra,
  });

  test.each([
    ['feManager', 'TEAM_MANAGER'],
    ['feManager', 'DEPT_HEAD'],
    ['feManager', 'COMPANY_HEAD'],
    ['feManager', 'PLATFORM_OWNER'],
    ['techHead', 'DEPT_HEAD'],
    ['techHead', 'COMPANY_HEAD'],
    ['techHead', 'PLATFORM_OWNER'],
    ['ceoA', 'COMPANY_HEAD'],
    ['ceoA', 'PLATFORM_OWNER'],
    ['ceoA', 'SUPERUSER'],
  ])('%s cannot create a %s', async (actor, role) => {
    const res = await agents[actor].post('/api/users').send(body(role));
    expect(res.status).toBe(403);
  });

  test("a Company Head cannot put someone into another company's department", async () => {
    const res = await agents.ceoZ.post('/api/users').send(body('EMPLOYEE', { department: String(w.tech._id) }));
    expect(res.status).toBe(404);
  });

  test("a Company Head cannot put someone into another company's team", async () => {
    const res = await agents.ceoZ.post('/api/users').send(body('EMPLOYEE', { team: String(w.frontend._id) }));
    expect(res.status).toBe(404);
  });

  test("a Company Head cannot put someone into a department of another company", async () => {
    const res = await agents.ceoA.post('/api/users').send(body('EMPLOYEE', { department: String(w.zDept._id) }));
    expect(res.status).toBe(404);
  });

  test('a Department Head cannot add someone to a different department', async () => {
    const res = await agents.techHead.post('/api/users').send(body('EMPLOYEE', { department: String(w.hr._id) }));
    expect(res.status).toBe(403);
  });

  test('a team that already has a manager cannot get a second one', async () => {
    const res = await agents.ceoA.post('/api/users').send(body('TEAM_MANAGER', { team: String(w.frontend._id) }));
    expect(res.status).toBe(409);
  });

  test('a department that already has a head cannot get a second one', async () => {
    const res = await agents.ceoA.post('/api/users').send(body('DEPT_HEAD', { department: String(w.tech._id) }));
    expect(res.status).toBe(409);
  });
});

// ----------------------------------------------------------------------------------
describe('after all the blocked attempts', () => {
  test('nothing in the database changed', async () => {
    expect(await User.countDocuments()).toBe(initialCount);
    expect(await User.countDocuments({ designation: 'Hacked' })).toBe(0);
    expect(await User.countDocuments({ employmentStatus: 'INACTIVE' })).toBe(0);
  });
});