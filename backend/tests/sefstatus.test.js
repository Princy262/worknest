import request from 'supertest';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import app from '../app.js';
import AuditLog from '../models/AuditLog.js';
import User from '../models/User.js';
import { startDb, stopDb } from './helpers/db.js';
import { buildWorld, loginAll } from './helpers/fixtures.js';
import { loginWith } from './helpers/auth.js';

let w; // the world: every company, department, team and person
let agents; // one logged-in 'browser' per person

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  agents = await loginAll(w, ['owner', 'ceoA', 'techHead', 'feManager', 'feA', 'feB', 'beManager', 'hrEmp']);
});

afterAll(stopDb);

const id = (doc) => String(doc._id);
const statusOf = async (key) => (await User.findById(w[key]._id)).employmentStatus;
const setStatus = (agent, employmentStatus, extra = {}) => agent.put('/api/users/me').send({ employmentStatus, ...extra });
const statusLogs = (key) => AuditLog.find({ action: 'USER_UPDATED', target: w[key]._id, 'details.changed': 'employmentStatus' }).lean();

// ----------------------------------------------------------------------------------
describe('everyone with a profile can change their own status', () => {
  test.each(['ceoA', 'techHead', 'feManager', 'feA'])('%s goes on leave and comes back', async (key) => {
    const away = await setStatus(agents[key], 'ON_LEAVE');
    expect(away.status).toBe(200);
    expect(away.body.user.employmentStatus).toBe('ON_LEAVE');
    expect(await statusOf(key)).toBe('ON_LEAVE');

    const back = await setStatus(agents[key], 'ACTIVE');
    expect(back.status).toBe(200);
    expect(back.body.user.employmentStatus).toBe('ACTIVE');
    expect(await statusOf(key)).toBe('ACTIVE');
  });

  test('the manager sees it straight away, in the profile and in the filter', async () => {
    expect((await setStatus(agents.feB, 'ON_LEAVE')).status).toBe(200);

    const profile = await agents.feManager.get(`/api/users/${w.feB._id}`);
    expect(profile.body.user.employmentStatus).toBe('ON_LEAVE');

    const onLeave = await agents.feManager.get('/api/users?employmentStatus=ON_LEAVE');
    expect(onLeave.body.users.map((user) => user.email)).toContain(w.feB.email);

    expect((await setStatus(agents.feB, 'ACTIVE')).status).toBe(200);
    const after = await agents.feManager.get('/api/users?employmentStatus=ON_LEAVE');
    expect(after.body.users.map((user) => user.email)).not.toContain(w.feB.email);
  });

  test('someone on leave can still log in and use the app', async () => {
    expect((await setStatus(agents.beManager, 'ON_LEAVE')).status).toBe(200);

    expect((await agents.beManager.get('/api/auth/me')).status).toBe(200);
    expect((await agents.beManager.get('/api/users')).status).toBe(200);
    expect((await loginWith(w.beManager.email, 'Test@12345')).res.status).toBe(200);

    expect((await setStatus(agents.beManager, 'ACTIVE')).status).toBe(200);
  });

  test('status and contact details can be saved in one request', async () => {
    const res = await setStatus(agents.feB, 'ON_LEAVE', { contact: { phone: '5551234' } });
    expect(res.status).toBe(200);

    const stored = await User.findById(w.feB._id);
    expect(stored.employmentStatus).toBe('ON_LEAVE');
    expect(stored.contact.phone).toBe('5551234');

    await setStatus(agents.feB, 'ACTIVE');
  });

  test('sending the status someone already has is fine and changes nothing', async () => {
    const res = await setStatus(agents.feB, 'ACTIVE');
    expect(res.status).toBe(200);
    expect(await statusOf('feB')).toBe('ACTIVE');
  });
});

// ----------------------------------------------------------------------------------
describe('what is refused', () => {
  test('nobody can deactivate themselves, and they keep using the app', async () => {
    const res = await setStatus(agents.feA, 'INACTIVE');
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('cannot deactivate yourself');
    expect(await statusOf('feA')).toBe('ACTIVE');
    expect((await agents.feA.get('/api/auth/me')).status).toBe(200);
  });

  test.each([
    ['a status that does not exist', 'FIRED'],
    ['an empty text', ''],
    ['text in lower case', 'on_leave'],
    ['a number', 1],
    ['null', null],
    ['a list', ['ON_LEAVE']],
    ['an object', { $ne: 'ACTIVE' }],
  ])('%s is refused with 400', async (label, value) => {
    const res = await setStatus(agents.feA, value);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('Choose ACTIVE or ON_LEAVE');
    expect(await statusOf('feA')).toBe('ACTIVE');
  });

  test('an empty request is still refused', async () => {
    expect((await agents.feA.put('/api/users/me').send({})).status).toBe(400);
  });

  test('an employee cannot change the status of someone else', async () => {
    const res = await agents.feA.put(`/api/users/${w.feB._id}`).send({ employmentStatus: 'ON_LEAVE' });
    expect(res.status).toBe(403);
    expect(await statusOf('feB')).toBe('ACTIVE');
  });

  test('the Platform Owner has no profile of this kind', async () => {
    expect((await setStatus(agents.owner, 'ON_LEAVE')).status).toBe(403);
  });

  test('nobody who is not logged in can', async () => {
    expect((await request(app).put('/api/users/me').send({ employmentStatus: 'ON_LEAVE' })).status).toBe(401);
  });
});

// ----------------------------------------------------------------------------------
describe('nothing else slips in', () => {
  test('a role, a company or another person in the request are ignored', async () => {
    const res = await setStatus(agents.feB, 'ON_LEAVE', {
      role: 'COMPANY_HEAD',
      company: id(w.zenith),
      _id: id(w.feManager),
      id: id(w.feManager),
      designation: 'CEO',
    });
    expect(res.status).toBe(200);

    const feB = await User.findById(w.feB._id);
    expect(feB.employmentStatus).toBe('ON_LEAVE');
    expect(feB.role).toBe('EMPLOYEE');
    expect(String(feB.company)).toBe(id(w.acme));
    expect(feB.designation).not.toBe('CEO');
    expect(await statusOf('feManager')).toBe('ACTIVE'); // the other person was not touched

    await setStatus(agents.feB, 'ACTIVE');
  });
});

// ----------------------------------------------------------------------------------
describe('the audit log', () => {
  test('a change is recorded once, with who did it, and no repeat for the same status', async () => {
    expect(await statusLogs('hrEmp')).toHaveLength(0);

    await setStatus(agents.hrEmp, 'ON_LEAVE');
    await setStatus(agents.hrEmp, 'ON_LEAVE'); // no change, so no new entry

    const logs = await statusLogs('hrEmp');
    expect(logs).toHaveLength(1);
    expect(logs[0].actorName).toBe('Hugo Hr');
    expect(logs[0].actorRole).toBe('EMPLOYEE');
    expect(logs[0].targetName).toBe('Hugo Hr');
    expect(logs[0].details).toEqual({ changed: ['employmentStatus'], status: 'ON_LEAVE' });

    await setStatus(agents.hrEmp, 'ACTIVE');
    expect(await statusLogs('hrEmp')).toHaveLength(2);
  });

  test('the Company Head can find it, and a contact-only edit leaves no entry', async () => {
    const found = await agents.ceoA.get(`/api/audit?action=USER_UPDATED&target=${w.hrEmp._id}`);
    expect(found.status).toBe(200);
    expect(found.body.total).toBe(2);

    const before = await AuditLog.countDocuments({ target: w.hrEmp._id });
    const contactOnly = await agents.hrEmp.put('/api/users/me').send({ contact: { phone: '5559999' } });
    expect(contactOnly.status).toBe(200);
    expect(await AuditLog.countDocuments({ target: w.hrEmp._id })).toBe(before);
  });

  test('a refused request leaves no entry', async () => {
    const before = await AuditLog.countDocuments();
    await setStatus(agents.hrEmp, 'INACTIVE');
    await setStatus(agents.hrEmp, 'FIRED');
    expect(await AuditLog.countDocuments()).toBe(before);
  });
});

// ----------------------------------------------------------------------------------
describe('the demo', () => {
  test('status changes are switched off, and contact edits still work', async () => {
    process.env.DEMO_ENABLED = 'true';
    try {
      const visitor = request.agent(app);
      expect((await visitor.post('/api/demo/login').send({ role: 'EMPLOYEE' })).status).toBe(200);

      const refused = await visitor.put('/api/users/me').send({ employmentStatus: 'ON_LEAVE' });
      expect(refused.status).toBe(403);
      expect(refused.body.message).toContain('switched off');

      const anchor = await User.findOne({ demoAnchor: 'EMPLOYEE' });
      expect(anchor.employmentStatus).toBe('ACTIVE');

      const contact = await visitor.put('/api/users/me').send({ contact: { phone: '5550000' } });
      expect(contact.status).toBe(200);
    } finally {
      delete process.env.DEMO_ENABLED;
    }
  });
});