import request from 'supertest';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import app from '../app.js';
import Company from '../models/Company.js';
import User from '../models/User.js';
import { startDb, stopDb } from './helpers/db.js';
import { PASSWORD, buildWorld, loginAll } from './helpers/fixtures.js';
import { cookieFor, loginWith, tokenFor } from './helpers/auth.js';

let w; // the world: every company, department, team and person
let agents; // one logged-in "browser" per person

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  agents = await loginAll(w, ['owner', 'ceoA', 'techHead', 'feManager', 'feA', 'ceoZ']);
});

afterAll(stopDb);

const id = (doc) => String(doc._id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const UNKNOWN_ID = '0'.repeat(24); // a well-formed ID that belongs to nobody
const TEMP = 'Temp@12345';

// A valid "create company" request. Every call gets a new company name, email and employee ID.
let counter = 0;
const newCompany = (extra = {}) => {
  counter += 1;
  return {
    company: { name: `Test Co ${counter}`, domain: `testco${counter}.test`, ...(extra.company || {}) },
    head: {
      name: 'Head Person',
      email: `head${counter}@testco.test`,
      employeeId: String(1000 + counter),
      password: TEMP,
      ...(extra.head || {}),
    },
  };
};

// Creates a company through the real API and returns { company, head }
const makeCompany = async (extra) => {
  const res = await agents.owner.post('/api/platform/companies').send(newCompany(extra));
  expect(res.status).toBe(201);
  return res.body;
};

const platform = (path = '') => `/api/platform/companies${path}`;

// ----------------------------------------------------------------------------------
describe('only the Platform Owner can use the platform routes', () => {
  const REQUESTS = [
    ['list companies', (agent) => agent.get(platform())],
    ['create a company', (agent) => agent.post(platform()).send(newCompany())],
    ['change a company', (agent) => agent.put(platform(`/${w.acme._id}`)).send({ name: 'Hacked' })],
    ['reset a Company Head password', (agent) => agent.post(platform(`/${w.acme._id}/reset-head-password`))],
  ];

  describe.each(['ceoA', 'techHead', 'feManager', 'feA'])('%s', (actor) => {
    test.each(REQUESTS)('cannot %s', async (label, send) => {
      const res = await send(agents[actor]);
      expect(res.status).toBe(403);
    });
  });

  test.each(REQUESTS)('nobody who is not logged in can %s', async (label, send) => {
    const res = await send(request(app));
    expect(res.status).toBe(401);
  });

  test('none of those attempts changed anything', async () => {
    expect((await Company.findById(w.acme._id)).name).toBe('Acme');
    expect(await Company.countDocuments()).toBe(3); // Acme, Zenith and Dormant Co
  });
});

// ----------------------------------------------------------------------------------
describe('what the Platform Owner can see', () => {
  test('lists every company with only its head, and no employee data', async () => {
    const res = await agents.owner.get(platform());
    expect(res.status).toBe(200);
    expect(res.body.companies.map((c) => c.name)).toEqual(['Acme', 'Dormant Co', 'Zenith']);

    const acme = res.body.companies.find((c) => c.name === 'Acme');
    expect(acme.status).toBe('ACTIVE');
    expect(acme.head.name).toBe('Ann Head');
    expect(acme.head.email).toBe(w.ceoA.email);
    expect(Object.keys(acme.head).sort()).toEqual(['_id', 'email', 'name']);

    expect(res.body.companies.find((c) => c.name === 'Dormant Co').status).toBe('INACTIVE');

    const text = JSON.stringify(res.body);
    expect(text).not.toContain(w.feA.email); // no ordinary employee anywhere
    expect(text).not.toContain(w.techHead.email);
    expect(text).not.toContain('password');
  });

  test.each([
    ['list people', () => '/api/users'],
    ['open an employee', () => `/api/users/${w.feA._id}`],
    ['list departments', () => '/api/departments'],
    ['open a department', () => `/api/departments/${w.tech._id}`],
    ['list teams', () => '/api/teams'],
    ['open a team', () => `/api/teams/${w.frontend._id}`],
  ])('cannot %s', async (label, path) => {
    const res = await agents.owner.get(path());
    expect(res.status).toBe(403);
  });
});

// ----------------------------------------------------------------------------------
describe('creating a company with its Company Head', () => {
  test('creates both together, and the server decides the sensitive fields', async () => {
    const body = newCompany({
      company: { name: '  Orbit Ltd  ', domain: 'ORBIT.COM' },
      head: { name: 'Omar Khan', email: 'OMAR@Orbit.TEST', employeeId: '1' },
    });
    const res = await agents.owner.post(platform()).send(body);

    expect(res.status).toBe(201);
    expect(res.body.company.name).toBe('Orbit Ltd');
    expect(res.body.company.domain).toBe('orbit.com');
    expect(res.body.company.status).toBe('ACTIVE');

    const { head } = res.body;
    expect(head.email).toBe('omar@orbit.test');
    expect(head.username).toBe('Omar1');
    expect(head.role).toBe('COMPANY_HEAD');
    expect(head.company).toBe(res.body.company._id);
    expect(head.mustChangePassword).toBe(true);
    expect(head.designation).toBe('Company Head');
    expect(head.password).toBeUndefined();
    expect(head.department).toBeUndefined();
    expect(head.team).toBeUndefined();
  });

  test('a role or status in the request is ignored', async () => {
    const body = newCompany({
      company: { name: 'Sneaky Ltd', status: 'INACTIVE' },
      head: { role: 'PLATFORM_OWNER' },
    });
    const res = await agents.owner.post(platform()).send(body);

    expect(res.status).toBe(201);
    expect(res.body.company.status).toBe('ACTIVE');
    expect(res.body.head.role).toBe('COMPANY_HEAD');
  });

  test('only phone, address and emergency contact are kept as contact details', async () => {
    const res = await agents.owner
      .post(platform())
      .send(newCompany({ head: { contact: { phone: '9876543210', isAdmin: true } } }));

    expect(res.status).toBe(201);
    expect(res.body.head.contact.phone).toBe('9876543210');
    expect(res.body.head.contact.isAdmin).toBeUndefined();
  });

  test('two companies may give their heads the same employee ID', async () => {
    const first = await agents.owner
      .post(platform())
      .send(newCompany({ head: { name: 'Uma One', employeeId: '1' } }));
    const second = await agents.owner
      .post(platform())
      .send(newCompany({ head: { name: 'Vic One', employeeId: '1' } }));

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
  });

  test('the new Company Head must change the password, then runs an isolated company', async () => {
    const body = newCompany({
      company: { name: 'Isolated Ltd' },
      head: { name: 'Isa Lane', email: 'isa@isolated.test', employeeId: '1' },
    });
    expect((await agents.owner.post(platform()).send(body)).status).toBe(201);

    const { agent, res } = await loginWith('isa@isolated.test', TEMP);
    expect(res.status).toBe(200);
    expect(res.body.user.mustChangePassword).toBe(true);
    expect((await agent.get('/api/users')).status).toBe(403); // the temporary password comes first

    const changed = await agent
      .put('/api/auth/change-password')
      .send({ currentPassword: TEMP, newPassword: 'Brand#New99' });
    expect(changed.status).toBe(200);

    const people = await agent.get('/api/users');
    expect(people.status).toBe(200);
    expect(people.body.total).toBe(1); // only herself: no one from any other company
    expect(people.body.users[0].email).toBe('isa@isolated.test');

    expect((await agent.get('/api/departments')).body.departments).toEqual([]);
    expect((await agent.get('/api/teams')).body.teams).toEqual([]);

    const hr = await agent.post('/api/departments').send({ name: 'HR' }); // Acme has an HR too
    expect(hr.status).toBe(201);
  });

  describe('bad requests create nothing', () => {
    test.each([
      ['nothing at all', () => ({})],
      ['no head', () => ({ company: { name: 'X Co' } })],
      ['no company', () => ({ head: newCompany().head })],
      ['a company that is not an object', () => ({ ...newCompany(), company: 'Acme' })],
      ['an empty company name', () => newCompany({ company: { name: '  ' } })],
      ['a company name that is not text', () => newCompany({ company: { name: 123 } })],
      ['a head without a name', () => newCompany({ head: { name: '' } })],
      ['a head with an invalid email', () => newCompany({ head: { email: 'nope' } })],
      ['an employee ID with symbols', () => newCompany({ head: { employeeId: 'a-1' } })],
      ['a password shorter than 8 characters', () => newCompany({ head: { password: 'Ab1!' } })],
      ['a password that is not text', () => newCompany({ head: { password: { $ne: '' } } })],
    ])('%s is refused with 400', async (label, makeBody) => {
      const companiesBefore = await Company.countDocuments();
      const usersBefore = await User.countDocuments();

      const res = await agents.owner.post(platform()).send(makeBody());

      expect(res.status).toBe(400);
      expect(await Company.countDocuments()).toBe(companiesBefore);
      expect(await User.countDocuments()).toBe(usersBefore);
    });
  });

  describe('duplicates are refused, and a failed head leaves no half-made company behind', () => {
    test('a company name that is already used', async () => {
      const before = await Company.countDocuments();
      const res = await agents.owner.post(platform()).send(newCompany({ company: { name: 'Acme' } }));

      expect(res.status).toBe(409);
      expect(await Company.countDocuments()).toBe(before);
    });

    test('a head email that is already used', async () => {
      const body = newCompany({ company: { name: 'Ghost Email Ltd' }, head: { email: w.ceoA.email } });
      const res = await agents.owner.post(platform()).send(body);

      expect(res.status).toBe(409);
      expect(await Company.exists({ name: 'Ghost Email Ltd' })).toBeNull(); // rolled back
    });

    test('a head username that is already used', async () => {
      // "Ann" + "1" makes the username Ann1, which Acme's head already has
      const body = newCompany({
        company: { name: 'Ghost Username Ltd' },
        head: { name: 'Ann Other', employeeId: '1' },
      });
      const res = await agents.owner.post(platform()).send(body);

      expect(res.status).toBe(409);
      expect(await Company.exists({ name: 'Ghost Username Ltd' })).toBeNull(); // rolled back
      expect(await User.countDocuments({ email: body.head.email })).toBe(0);
    });
  });
});

// ----------------------------------------------------------------------------------
describe('changing a company', () => {
  test('renames it and changes its domain (kept in lower case)', async () => {
    const { company } = await makeCompany();
    const res = await agents.owner
      .put(platform(`/${company._id}`))
      .send({ name: 'Renamed Ltd', domain: 'RENAMED.COM' });

    expect(res.status).toBe(200);
    expect(res.body.company.name).toBe('Renamed Ltd');
    expect(res.body.company.domain).toBe('renamed.com');
  });

  test('a name that another company already has is refused with 409', async () => {
    const { company } = await makeCompany();
    const res = await agents.owner.put(platform(`/${company._id}`)).send({ name: 'Acme' });
    expect(res.status).toBe(409);
  });

  test.each([
    ['a status that does not exist', { status: 'PAUSED' }],
    ['an empty name', { name: '' }],
    ['a name that is not text', { name: 123 }],
    ['a domain that is not text', { domain: 123 }],
  ])('%s is refused with 400', async (label, body) => {
    const res = await agents.owner.put(platform(`/${w.zenith._id}`)).send(body);
    expect(res.status).toBe(400);
  });

  test('a malformed ID is refused with 400, and an unknown one is not found', async () => {
    expect((await agents.owner.put(platform('/not-an-id')).send({ name: 'x' })).status).toBe(400);
    expect((await agents.owner.put(platform(`/${UNKNOWN_ID}`)).send({ name: 'x' })).status).toBe(404);
  });

  test('deactivating a company locks out everyone in it, and activating restores them', async () => {
    const off = await agents.owner.put(platform(`/${w.zenith._id}`)).send({ status: 'INACTIVE' });
    expect(off.status).toBe(200);
    expect(off.body.company.status).toBe('INACTIVE');

    // someone who is already logged in is locked out on their next request
    const open = await agents.ceoZ.get('/api/auth/me');
    expect(open.status).toBe(403);
    expect(open.body.message).toBe('This company is inactive');

    // new logins fail too, for everyone in that company
    expect((await loginWith(w.ceoZ.email, PASSWORD)).res.status).toBe(403);
    expect((await loginWith(w.zackEmp.email, PASSWORD)).res.status).toBe(403);

    // other companies, and the Platform Owner, are not affected
    expect((await agents.ceoA.get('/api/auth/me')).status).toBe(200);
    expect((await agents.owner.get(platform())).status).toBe(200);

    const on = await agents.owner.put(platform(`/${w.zenith._id}`)).send({ status: 'ACTIVE' });
    expect(on.status).toBe(200);
    expect((await agents.ceoZ.get('/api/auth/me')).status).toBe(200);
    expect((await loginWith(w.zackEmp.email, PASSWORD)).res.status).toBe(200);
  });
});

// ----------------------------------------------------------------------------------
describe("resetting a Company Head's password", () => {
  test('gives a new temporary password, and the old one stops working', async () => {
    const { company } = await makeCompany({ head: { name: 'Rita Cole', email: 'rita@reset.test' } });
    expect((await loginWith('rita@reset.test', TEMP)).res.status).toBe(200);

    const res = await agents.owner.post(platform(`/${company._id}/reset-head-password`));
    expect(res.status).toBe(200);
    expect(res.body.temporaryPassword).toHaveLength(12);
    expect(res.body.user.email).toBe('rita@reset.test');
    expect(res.body.user.password).toBeUndefined();

    expect((await loginWith('rita@reset.test', TEMP)).res.status).toBe(401);

    const fresh = await loginWith('rita@reset.test', res.body.temporaryPassword);
    expect(fresh.res.status).toBe(200);
    expect(fresh.res.body.user.mustChangePassword).toBe(true);
  });

  test("it affects only that company's head", async () => {
    const { company } = await makeCompany();
    await agents.owner.post(platform(`/${company._id}/reset-head-password`));

    expect((await loginWith(w.ceoZ.email, PASSWORD)).res.status).toBe(200);
    expect((await loginWith(w.zackEmp.email, PASSWORD)).res.status).toBe(200);
  });

  test('a reset ends any older session of that Company Head', async () => {
    const { company, head } = await makeCompany({ head: { name: 'Sam Reed', email: 'sam@sessions.test' } });
    const oldToken = tokenFor(await User.findById(head._id));
    const asSam = () => request(app).get('/api/auth/me').set('Cookie', cookieFor(oldToken));
    expect((await asSam()).status).toBe(200);

    await sleep(2100); // so the clocks clearly differ (login times are whole seconds)
    expect((await agents.owner.post(platform(`/${company._id}/reset-head-password`))).status).toBe(200);

    const after = await asSam();
    expect(after.status).toBe(401);
    expect(after.body.message).toBe('Your password was changed. Please log in again.');
  });

  test('a company without a Company Head is not found', async () => {
    const orphan = await Company.create({ name: 'Headless Ltd' });
    const res = await agents.owner.post(platform(`/${orphan._id}/reset-head-password`));
    expect(res.status).toBe(404);
  });

  test('a malformed ID is refused with 400, and an unknown one is not found', async () => {
    expect((await agents.owner.post(platform('/not-an-id/reset-head-password'))).status).toBe(400);
    expect((await agents.owner.post(platform(`/${UNKNOWN_ID}/reset-head-password`))).status).toBe(404);
  });
});

// ----------------------------------------------------------------------------------
describe('after everything above', () => {
  test('the original companies and their heads are exactly as they were', async () => {
    const acme = await Company.findById(w.acme._id);
    const zenith = await Company.findById(w.zenith._id);
    expect(acme.name).toBe('Acme');
    expect(acme.status).toBe('ACTIVE');
    expect(zenith.status).toBe('ACTIVE');

    expect((await loginWith(w.ceoA.email, PASSWORD)).res.status).toBe(200);
    expect((await loginWith(w.dormantHead.email, PASSWORD)).res.status).toBe(403); // still switched off
  });
});