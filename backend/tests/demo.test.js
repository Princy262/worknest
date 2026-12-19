import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import app from '../app.js';
import AuditLog from '../models/AuditLog.js';
import Company from '../models/Company.js';
import Department from '../models/Department.js';
import Team from '../models/Team.js';
import User from '../models/User.js';
import { DEMO_LIMITS } from '../utils/demoService.js';
import { sendPasswordResetEmail } from '../utils/sendEmail.js';
import { startDb, stopDb } from './helpers/db.js';
import { buildWorld, loginAll } from './helpers/fixtures.js';
import { loginWith } from './helpers/auth.js';

// Emails are never really sent in tests
vi.mock('../utils/sendEmail.js', () => ({
  sendEmail: vi.fn(async () => {}),
  sendPasswordResetEmail: vi.fn(async () => {}),
  sendInvitationEmail: vi.fn(async () => {}),  
}));

let w; // the world of real companies, to prove the demo never touches them
let agents;

const DEMO_DOMAIN = '@demo.worknest.test';
const DEMO_NAMES = {
  COMPANY_HEAD: 'Asha Mehta',
  DEPT_HEAD: 'Rohan Iyer',
  TEAM_MANAGER: 'Meera Nair',
  EMPLOYEE: 'Kabir Sethi',
};
const BUTTON_ROLES = Object.keys(DEMO_NAMES);

const demoLoginRaw = (body) => request(app).post('/api/demo/login').send(body);

// A "browser" logged in through a demo button
const demoAgent = async (role) => {
  const agent = request.agent(app);
  const res = await agent.post('/api/demo/login').send({ role });
  expect(res.status).toBe(200);
  return agent;
};

const demoCompany = () => Company.findOne({ isDemo: true });
const demoPerson = (name) => User.findOne({ email: `${name.toLowerCase().replace(/\s+/g, '.')}${DEMO_DOMAIN}` });
const makeStale = () => Company.updateOne({ isDemo: true }, { demoResetAt: new Date(0) }); // "a day has passed"

let counter = 700;

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  agents = await loginAll(w, ['ceoA', 'owner']);
  process.env.DEMO_ENABLED = 'true';
});

afterAll(async () => {
  delete process.env.DEMO_ENABLED;
  await stopDb();
});

beforeEach(() => {
  sendPasswordResetEmail.mockClear();
});

// ----------------------------------------------------------------------------------
describe('the on/off switch', () => {
  test('the status route says the demo is on, and which buttons to show', async () => {
    const res = await request(app).get('/api/demo/status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: true, roles: BUTTON_ROLES });
  });

  test('when it is off there are no buttons, no login, and no demo company is created', async () => {
    process.env.DEMO_ENABLED = 'false';
    try {
      const status = await request(app).get('/api/demo/status');
      expect(status.body).toEqual({ enabled: false, roles: [] });

      expect((await demoLoginRaw({ role: 'COMPANY_HEAD' })).status).toBe(404);
      expect(await Company.countDocuments({ isDemo: true })).toBe(0);
    } finally {
      process.env.DEMO_ENABLED = 'true';
    }
  });
});

// ----------------------------------------------------------------------------------
describe.each(BUTTON_ROLES)('the "Try as %s" button', (role) => {
  test('opens the right made-up person, and sets a login cookie', async () => {
    const res = await demoLoginRaw({ role });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe(role);
    expect(res.body.user.name).toBe(DEMO_NAMES[role]);
    expect(res.body.user.password).toBeUndefined();
    expect((res.headers['set-cookie'] || []).join(';')).toContain('token=');
  });

  test('the session works, inside the demo company, with no password change needed', async () => {
    const agent = await demoAgent(role);
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.company.name).toBe('WorkNest Demo');
    expect(me.body.user.company.isDemo).toBe(true);
    expect(me.body.user.mustChangePassword).toBe(false);
  });
});

describe('bad demo requests', () => {
  test.each([
    ['nothing', {}],
    ['the Platform Owner', { role: 'PLATFORM_OWNER' }],
    ['a role that does not exist', { role: 'SUPERUSER' }],
    ['a list', { role: ['COMPANY_HEAD'] }],
    ['an object', { role: { $ne: '' } }],
    ['a number', { role: 123 }],
  ])('%s is refused with 400', async (label, body) => {
    expect((await demoLoginRaw(body)).status).toBe(400);
  });
});

// ----------------------------------------------------------------------------------
describe('what the demo company contains', () => {
  let head;
  beforeAll(async () => {
    head = await demoAgent('COMPANY_HEAD');
  });

  test('15 made-up people, all with demo email addresses', async () => {
    const res = await head.get('/api/users?limit=100');
    expect(res.body.total).toBe(15);
    expect(res.body.users.every((user) => user.email.endsWith(DEMO_DOMAIN))).toBe(true);
  });

  test('3 departments, each with a head', async () => {
    const res = await head.get('/api/departments');
    expect(res.body.departments.map((d) => d.name).sort()).toEqual(['Engineering', 'Human Resources', 'Marketing']);
    expect(res.body.departments.every((d) => d.head)).toBe(true);
  });

  test('3 teams, each with a manager', async () => {
    const res = await head.get('/api/teams');
    expect(res.body.teams.map((t) => t.name).sort()).toEqual(['Backend', 'Campaigns', 'Frontend']);
    expect(res.body.teams.every((t) => t.manager)).toBe(true);
  });

  test('everyone reports to the right person', async () => {
    const [asha, rohan, meera, kabir] = await Promise.all(
      ['Asha Mehta', 'Rohan Iyer', 'Meera Nair', 'Kabir Sethi'].map(demoPerson)
    );
    expect(String(kabir.reportingManager)).toBe(String(meera._id));
    expect(String(meera.reportingManager)).toBe(String(rohan._id));
    expect(String(rohan.reportingManager)).toBe(String(asha._id));
  });

  test('the audit log has the first entries', async () => {
    const res = await head.get('/api/audit?action=USER_CREATED');
    expect(res.body.total).toBe(15);
  });

  test('a Team Manager sees only their team, and an Employee has no management powers', async () => {
    const manager = await demoAgent('TEAM_MANAGER');
    expect((await manager.get('/api/users')).body.total).toBe(4); // Meera, Kabir, Zoya and Vikram

    const employee = await demoAgent('EMPLOYEE');
    expect((await employee.get('/api/users')).status).toBe(403);
  });
});

// ----------------------------------------------------------------------------------
describe('the demo never touches the real companies', () => {
  test('the demo Company Head cannot see a real person, and the real Company Head cannot see a demo person', async () => {
    const head = await demoAgent('COMPANY_HEAD');
    expect((await head.get(`/api/users/${w.feA._id}`)).status).toBe(404);

    const asha = await demoPerson('Asha Mehta');
    expect((await agents.ceoA.get(`/api/users/${asha._id}`)).status).toBe(404);
  });

  test('the real Company Head still sees exactly their own 10 people', async () => {
    const res = await agents.ceoA.get('/api/users');
    expect(res.body.total).toBe(10);
    expect(res.body.users.every((user) => user.email.endsWith('@acme.test'))).toBe(true);
  });

  test('the Platform Owner lists the demo company, and still sees no employees', async () => {
    const res = await agents.owner.get('/api/platform/companies');
    const demo = res.body.companies.find((c) => c.name === 'WorkNest Demo');
    expect(demo.isDemo).toBe(true);
    expect(demo.head.name).toBe('Asha Mehta');
    expect((await agents.owner.get('/api/users')).status).toBe(403);
  });
});

// ----------------------------------------------------------------------------------
describe('passwords and email are switched off in the demo', () => {
  test('the normal login form refuses demo accounts, even with the right password', async () => {
    const kabir = await demoPerson('Kabir Sethi');
    kabir.password = 'Known@12345'; // make a known password, only to prove the form still refuses
    await kabir.save();

    const right = await loginWith(kabir.email, 'Known@12345');
    expect(right.res.status).toBe(403);
    expect(right.res.body.message).toContain('demo buttons');

    const wrong = await loginWith(kabir.email, 'not-the-password');
    expect(wrong.res.status).toBe(401);
  });

  test('changing a password is refused', async () => {
    const head = await demoAgent('COMPANY_HEAD');
    const res = await head
      .put('/api/auth/change-password')
      .send({ currentPassword: 'anything', newPassword: 'Brand#New99' });
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('switched off');
  });

  test('resetting a password is refused', async () => {
    const head = await demoAgent('COMPANY_HEAD');
    const zoya = await demoPerson('Zoya Khan');
    const res = await head.post(`/api/users/${zoya._id}/reset-password`);
    expect(res.status).toBe(403);
    expect(res.body.message).toContain('switched off');
  });

  test('"Forgot password" gives the usual answer but sends no email', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({ identifier: `asha.mehta${DEMO_DOMAIN}` });
    expect(res.status).toBe(200);
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  test('real companies are not affected: their password resets still work', async () => {
    const res = await agents.ceoA.post(`/api/users/${w.feB._id}/reset-password`);
    expect(res.status).toBe(200);
  });
});

// ----------------------------------------------------------------------------------
describe('the four demo accounts are locked, everyone else can be changed', () => {
  const LOCKED = ['Rohan Iyer', 'Meera Nair', 'Kabir Sethi'];
  const ACTIONS = [
    ['update', (agent, id) => agent.put(`/api/users/${id}`).send({ designation: 'Hacked' })],
    ['deactivate', (agent, id) => agent.delete(`/api/users/${id}`)],
    ['reset the password of', (agent, id) => agent.post(`/api/users/${id}/reset-password`)],
    [
      'change the position of',
      (agent, id) => agent.put(`/api/users/${id}/position`).send({ role: 'EMPLOYEE', department: '0'.repeat(24) }),
    ],
  ];

  describe.each(LOCKED)('%s', (name) => {
    test.each(ACTIONS)('the demo Company Head cannot %s them', async (label, send) => {
      const head = await demoAgent('COMPANY_HEAD');
      const person = await demoPerson(name);
      const res = await send(head, person._id);

      expect(res.status).toBe(403);
      expect(res.body.message).toContain('locked');
    });
  });

  test('the locked accounts are exactly as they were, and can still be viewed', async () => {
    const head = await demoAgent('COMPANY_HEAD');
    for (const name of LOCKED) {
      const person = await demoPerson(name);
      expect(person.employmentStatus).toBe('ACTIVE');
      expect(person.designation).not.toBe('Hacked');
      expect((await head.get(`/api/users/${person._id}`)).status).toBe(200);
    }
  });

  test('other people can be edited, moved and deactivated', async () => {
    const head = await demoAgent('COMPANY_HEAD');
    const company = await demoCompany();
    const frontend = await Team.findOne({ company: company._id, name: 'Frontend' });

    const vikram = await demoPerson('Vikram Rao');
    expect((await head.put(`/api/users/${vikram._id}`).send({ designation: 'Senior Developer' })).status).toBe(200);

    const dev = await demoPerson('Dev Malhotra');
    const moved = await head.put(`/api/users/${dev._id}/position`).send({ role: 'EMPLOYEE', team: String(frontend._id) });
    expect(moved.status).toBe(200);

    const zoya = await demoPerson('Zoya Khan');
    expect((await head.delete(`/api/users/${zoya._id}`)).status).toBe(200);
  });
});

// ----------------------------------------------------------------------------------
describe('the demo cannot grow without limit', () => {
  // Starts every test from a freshly rebuilt demo
  const freshHead = async () => {
    await makeStale();
    return demoAgent('COMPANY_HEAD');
  };

  test('people are capped', async () => {
    const head = await freshHead();
    const company = await demoCompany();
    const frontend = await Team.findOne({ company: company._id, name: 'Frontend' });

    const add = () => {
      counter += 1;
      return head.post('/api/users').send({
        name: `Filler ${counter}`,
        email: `filler${counter}${DEMO_DOMAIN}`,
        employeeId: `F${counter}`,
        password: 'Temp@12345',
        role: 'EMPLOYEE',
        team: String(frontend._id),
      });
    };

    for (let i = 0; i < DEMO_LIMITS.users - 15; i += 1) expect((await add()).status).toBe(201);

    const over = await add();
    expect(over.status).toBe(403);
    expect(over.body.message).toContain('demo is full');
    expect(await User.countDocuments({ company: company._id })).toBe(DEMO_LIMITS.users);
  });

  test('departments are capped', async () => {
    const head = await freshHead();
    const add = () => {
      counter += 1;
      return head.post('/api/departments').send({ name: `Dept ${counter}` });
    };

    for (let i = 0; i < DEMO_LIMITS.departments - 3; i += 1) expect((await add()).status).toBe(201);
    expect((await add()).status).toBe(403);
  });

  test('teams are capped', async () => {
    const head = await freshHead();
    const company = await demoCompany();
    const engineering = await Department.findOne({ company: company._id, name: 'Engineering' });
    const add = () => {
      counter += 1;
      return head.post('/api/teams').send({ name: `Squad ${counter}`, department: String(engineering._id) });
    };

    for (let i = 0; i < DEMO_LIMITS.teams - 3; i += 1) expect((await add()).status).toBe(201);
    expect((await add()).status).toBe(403);
  });

  test('real companies are never capped', async () => {
    const res = await agents.ceoA.post('/api/departments').send({ name: 'Plenty 1' });
    expect(res.status).toBe(201);
  });
});

// ----------------------------------------------------------------------------------
describe('the daily reset', () => {
  test('rebuilds everything after a day, and ends the old sessions', async () => {
    await makeStale();
    const oldHead = await demoAgent('COMPANY_HEAD');
    const company = await demoCompany();
    const engineering = await Department.findOne({ company: company._id, name: 'Engineering' });

    await oldHead.post('/api/departments').send({ name: 'Vandalism' });
    await oldHead.put(`/api/departments/${engineering._id}`).send({ name: 'Hacked' });
    const zoya = await demoPerson('Zoya Khan');
    await oldHead.delete(`/api/users/${zoya._id}`);

    await makeStale(); // a day passes
    const newHead = await demoAgent('COMPANY_HEAD');

    const departments = await newHead.get('/api/departments');
    expect(departments.body.departments.map((d) => d.name).sort()).toEqual([
      'Engineering',
      'Human Resources',
      'Marketing',
    ]);
    expect((await newHead.get('/api/users?limit=100')).body.total).toBe(15);
    expect((await demoPerson('Zoya Khan')).employmentStatus).toBe('ACTIVE');
    expect((await oldHead.get('/api/auth/me')).status).toBe(401); // the old session is gone
  });

  test('does not reset while the demo is still fresh', async () => {
    await makeStale();
    const head = await demoAgent('COMPANY_HEAD');
    await head.post('/api/departments').send({ name: 'Keep Me' });

    await demoAgent('EMPLOYEE');
    const again = await demoAgent('COMPANY_HEAD');
    const departments = await again.get('/api/departments');
    expect(departments.body.departments.map((d) => d.name)).toContain('Keep Me');
  });

  test('repairs itself when a demo account is missing or deactivated', async () => {
    await User.deleteOne({ demoAnchor: 'TEAM_MANAGER' });
    await User.updateOne({ demoAnchor: 'EMPLOYEE' }, { employmentStatus: 'INACTIVE' });

    await demoAgent('TEAM_MANAGER');
    await demoAgent('EMPLOYEE');

    const company = await demoCompany();
    expect(await User.countDocuments({ company: company._id })).toBe(15);
    expect(await User.countDocuments({ company: company._id, demoAnchor: { $exists: true }, employmentStatus: 'ACTIVE' })).toBe(4);
  });

  test('visitors who arrive together share one rebuild, so there is only one demo company', async () => {
    const company = await demoCompany();
    await Promise.all([
      User.deleteMany({ company: company._id }),
      Department.deleteMany({ company: company._id }),
      Team.deleteMany({ company: company._id }),
      AuditLog.deleteMany({ company: company._id }),
      Company.deleteOne({ _id: company._id }),
    ]);

    const results = await Promise.all(BUTTON_ROLES.map((role) => demoLoginRaw({ role })));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);

    expect(await Company.countDocuments({ isDemo: true })).toBe(1);
    const created = await demoCompany();
    expect(await User.countDocuments({ company: created._id })).toBe(15);
    expect(await Department.countDocuments({ company: created._id })).toBe(3);
    expect(await Team.countDocuments({ company: created._id })).toBe(3);
  });

  test('a demo that was switched off stays off, even after a reset', async () => {
    const company = await demoCompany();
    await Company.updateOne({ _id: company._id }, { status: 'INACTIVE', demoResetAt: new Date(0) });

    expect((await demoLoginRaw({ role: 'COMPANY_HEAD' })).status).toBe(503);
    expect((await Company.findById(company._id)).status).toBe('INACTIVE');

    await Company.updateOne({ _id: company._id }, { status: 'ACTIVE' });
    expect((await demoLoginRaw({ role: 'COMPANY_HEAD' })).status).toBe(200);
  });
});

// ----------------------------------------------------------------------------------
describe('after everything above', () => {
  test('the real companies are exactly as they were', async () => {
    expect((await agents.ceoA.get('/api/users')).body.total).toBe(10);
    expect(await Department.countDocuments({ company: w.acme._id })).toBeGreaterThanOrEqual(2);
    expect(await User.countDocuments({ company: w.acme._id, email: { $regex: 'demo.worknest' } })).toBe(0);
    expect(await Company.countDocuments({ isDemo: true })).toBe(1);
  });
});