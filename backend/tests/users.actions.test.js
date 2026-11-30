import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import Department from '../models/Department.js';
import Team from '../models/Team.js';
import User from '../models/User.js';
import { startDb, stopDb } from './helpers/db.js';
import { PASSWORD, buildWorld, login, loginAll } from './helpers/fixtures.js';
import { cookieFor, loginWith, tokenFor } from './helpers/auth.js';

let w; // the world: every company, department, team and person
let agents; // one logged-in "browser" per person

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  agents = await loginAll(w, ['ceoA', 'techHead', 'hrHead', 'feManager', 'beManager', 'feA', 'owner', 'ceoZ']);
});

afterAll(stopDb);

const id = (doc) => String(doc._id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A fresh valid "add person" request each time (new email and employee ID, so nothing collides)
let counter = 700;
const newPerson = (extra = {}) => {
  counter += 1;
  return {
    name: 'Nina Newhire',
    email: `nina${counter}@acme.test`,
    employeeId: String(counter),
    password: 'Temp@12345',
    role: 'EMPLOYEE',
    ...extra,
  };
};

// ----------------------------------------------------------------------------------
describe('adding people (the allowed cases)', () => {
  test('a Company Head adds an employee to a team, and the server fills in the rest', async () => {
    const body = newPerson({ team: id(w.frontend) });
    const res = await agents.ceoA.post('/api/users').send(body);

    expect(res.status).toBe(201);
    const { user } = res.body;
    expect(user.role).toBe('EMPLOYEE');
    expect(user.company).toBe(id(w.acme));
    expect(user.department).toBe(id(w.tech));
    expect(user.team).toBe(id(w.frontend));
    expect(user.reportingManager).toBe(id(w.feManager));
    expect(user.username).toBe(`Nina${body.employeeId}`);
    expect(user.mustChangePassword).toBe(true);
    expect(user.password).toBeUndefined();
  });

  test('the company in the request body is ignored', async () => {
    const res = await agents.ceoA
      .post('/api/users')
      .send(newPerson({ team: id(w.frontend), company: id(w.zenith) }));
    expect(res.status).toBe(201);
    expect(res.body.user.company).toBe(id(w.acme));
  });

  test('a Department Head adds a Team Manager to a team that has none', async () => {
    const mobile = await Team.create({ name: 'Mobile', company: w.acme._id, department: w.tech._id });
    const res = await agents.techHead
      .post('/api/users')
      .send(newPerson({ role: 'TEAM_MANAGER', team: id(mobile) }));

    expect(res.status).toBe(201);
    expect(res.body.user.reportingManager).toBe(id(w.techHead));
    expect(String((await Team.findById(mobile._id)).manager)).toBe(res.body.user._id);
  });

  test('a Company Head adds a Department Head to a department that has none', async () => {
    const legal = await Department.create({ name: 'Legal', company: w.acme._id });
    const res = await agents.ceoA
      .post('/api/users')
      .send(newPerson({ role: 'DEPT_HEAD', department: id(legal) }));

    expect(res.status).toBe(201);
    expect(res.body.user.reportingManager).toBe(id(w.ceoA));
    expect(String((await Department.findById(legal._id)).head)).toBe(res.body.user._id);
  });

  test('a Department Head adds an employee to their own department', async () => {
    const res = await agents.techHead.post('/api/users').send(newPerson({ department: id(w.tech) }));

    expect(res.status).toBe(201);
    expect(res.body.user.department).toBe(id(w.tech));
    expect(res.body.user.team).toBeUndefined();
    expect(res.body.user.reportingManager).toBe(id(w.techHead));
  });

  test('a Team Manager always adds people to their own team, whatever the request says', async () => {
    const res = await agents.feManager
      .post('/api/users')
      .send(newPerson({ team: id(w.backend), department: id(w.hr) }));

    expect(res.status).toBe(201);
    expect(res.body.user.team).toBe(id(w.frontend));
    expect(res.body.user.department).toBe(id(w.tech));
    expect(res.body.user.reportingManager).toBe(id(w.feManager));
  });

  test('another company can reuse an employee ID that Acme already uses', async () => {
    const res = await agents.ceoZ.post('/api/users').send(newPerson({ employeeId: '102', team: id(w.zTeam) }));
    expect(res.status).toBe(201);
  });
});

// ----------------------------------------------------------------------------------
describe('adding people (the refused cases)', () => {
  test.each([
    ['a missing name', { name: '' }],
    ['a name that is not text', { name: { $ne: '' } }],
    ['an invalid email', { email: 'not-an-email' }],
    ['an employee ID with symbols', { employeeId: 'ab-12' }],
    ['a password shorter than 8 characters', { password: 'Ab1!' }],
    ['a missing role', { role: '' }],
  ])('%s is refused with 400', async (label, change) => {
    const res = await agents.ceoA.post('/api/users').send(newPerson({ team: id(w.frontend), ...change }));
    expect(res.status).toBe(400);
  });

  test('a Department Head needs a department, and a Team Manager needs a team', async () => {
    const noDepartment = await agents.ceoA.post('/api/users').send(newPerson({ role: 'DEPT_HEAD' }));
    expect(noDepartment.status).toBe(400);

    const noTeam = await agents.ceoA.post('/api/users').send(newPerson({ role: 'TEAM_MANAGER' }));
    expect(noTeam.status).toBe(400);
  });

  test('an employee needs a team or a department', async () => {
    const res = await agents.techHead.post('/api/users').send(newPerson());
    expect(res.status).toBe(400);
  });

  test('a Department Head cannot add someone to a team of another department', async () => {
    const payroll = await Team.create({ name: 'Payroll', company: w.acme._id, department: w.hr._id });
    const res = await agents.techHead.post('/api/users').send(newPerson({ team: id(payroll) }));
    expect(res.status).toBe(403);
  });

  test('an email that is already used is refused with 409', async () => {
    const res = await agents.ceoA
      .post('/api/users')
      .send(newPerson({ team: id(w.frontend), email: w.feA.email }));
    expect(res.status).toBe(409);
  });

  test('an employee ID that is already used in the same company is refused with 409', async () => {
    const res = await agents.ceoA
      .post('/api/users')
      .send(newPerson({ team: id(w.frontend), employeeId: '101' }));
    expect(res.status).toBe(409);
  });
});

// ----------------------------------------------------------------------------------
describe('a new person must change the temporary password first', () => {
  test('from the first login to the first working request', async () => {
    const body = newPerson({ team: id(w.frontend) });
    const created = await agents.ceoA.post('/api/users').send(body);
    const newId = created.body.user._id;

    const { agent, res } = await loginWith(body.email, body.password);
    expect(res.status).toBe(200);
    expect(res.body.user.mustChangePassword).toBe(true);

    const blocked = await agent.get(`/api/users/${newId}`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.mustChangePassword).toBe(true);

    expect((await agent.get('/api/auth/me')).status).toBe(200);

    const changed = await agent
      .put('/api/auth/change-password')
      .send({ currentPassword: body.password, newPassword: 'Brand#New99' });
    expect(changed.status).toBe(200);

    expect((await agent.get(`/api/users/${newId}`)).status).toBe(200);
    expect((await loginWith(body.email, body.password)).res.status).toBe(401);
    expect((await loginWith(body.email, 'Brand#New99')).res.status).toBe(200);
  });
});

// ----------------------------------------------------------------------------------
describe('updating people (the allowed cases)', () => {
  test.each([
    ['ceoA', 'hrHead'],
    ['ceoA', 'feA'],
    ['techHead', 'feManager'],
    ['techHead', 'beD'],
    ['hrHead', 'hrEmp'],
    ['feManager', 'feA'],
    ['beManager', 'beE'],
  ])('%s updates %s', async (actor, target) => {
    const designation = `Updated by ${actor}`;
    const res = await agents[actor].put(`/api/users/${w[target]._id}`).send({ designation });
    expect(res.status).toBe(200);
    expect(res.body.user.designation).toBe(designation);
  });

  test('changing the name keeps the username in step (first name + employee ID)', async () => {
    const res = await agents.ceoA.put(`/api/users/${w.feB._id}`).send({ name: 'Robert Beta' });
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe('Robert102');
  });

  test('fields that must never be changed here are ignored', async () => {
    const res = await agents.ceoA.put(`/api/users/${w.beE._id}`).send({
      designation: 'Analyst',
      role: 'COMPANY_HEAD',
      company: id(w.zenith),
      department: id(w.hr),
      team: id(w.frontend),
      password: 'hacked12345',
    });
    expect(res.status).toBe(200);

    const after = await User.findById(w.beE._id);
    expect(after.designation).toBe('Analyst');
    expect(after.role).toBe('EMPLOYEE');
    expect(String(after.company)).toBe(id(w.acme));
    expect(String(after.department)).toBe(id(w.tech));
    expect(String(after.team)).toBe(id(w.backend));
    expect((await loginWith(w.beE.email, PASSWORD)).res.status).toBe(200); // the password did not change
  });

  test('only phone, address and emergency contact are saved as contact details', async () => {
    const res = await agents.ceoA.put(`/api/users/${w.feB._id}`).send({
      contact: { phone: '9876543210', address: 'Lucknow', emergencyContact: 'Mum 123', isAdmin: true },
    });
    expect(res.status).toBe(200);
    expect(res.body.user.contact.phone).toBe('9876543210');
    expect(res.body.user.contact.address).toBe('Lucknow');
    expect(res.body.user.contact.emergencyContact).toBe('Mum 123');
    expect(res.body.user.contact.isAdmin).toBeUndefined();
  });

  test('status can be changed to ON_LEAVE and back, but INACTIVE needs the deactivate route', async () => {
    const onLeave = await agents.ceoA.put(`/api/users/${w.feB._id}`).send({ employmentStatus: 'ON_LEAVE' });
    expect(onLeave.status).toBe(200);
    expect(onLeave.body.user.employmentStatus).toBe('ON_LEAVE');

    expect((await agents.ceoA.put(`/api/users/${w.feB._id}`).send({ employmentStatus: 'INACTIVE' })).status).toBe(400);
    expect((await agents.ceoA.put(`/api/users/${w.feB._id}`).send({ employmentStatus: 'FIRED' })).status).toBe(400);

    const back = await agents.ceoA.put(`/api/users/${w.feB._id}`).send({ employmentStatus: 'ACTIVE' });
    expect(back.status).toBe(200);
  });

  test.each([
    ['an invalid email', { email: 'nope' }],
    ['an employee ID with a space', { employeeId: 'a b' }],
    ['an empty name', { name: '  ' }],
  ])('%s is refused with 400', async (label, change) => {
    const res = await agents.ceoA.put(`/api/users/${w.feA._id}`).send(change);
    expect(res.status).toBe(400);
  });

  test('an email that belongs to someone else is refused with 409', async () => {
    const res = await agents.ceoA.put(`/api/users/${w.feB._id}`).send({ email: w.feA.email });
    expect(res.status).toBe(409);
  });

  test('a malformed ID is refused with 400', async () => {
    const res = await agents.ceoA.put('/api/users/not-an-id').send({ designation: 'x' });
    expect(res.status).toBe(400);
  });
});

// ----------------------------------------------------------------------------------
describe('people editing their own contact details (PUT /api/users/me)', () => {
  test('an employee can change their own contact details, and nothing else', async () => {
    const res = await agents.feA.put('/api/users/me').send({
      contact: { phone: '5551234' },
      role: 'COMPANY_HEAD',
      designation: 'CEO',
    });
    expect(res.status).toBe(200);

    const after = await User.findById(w.feA._id);
    expect(after.contact.phone).toBe('5551234');
    expect(after.role).toBe('EMPLOYEE');
    expect(after.designation).not.toBe('CEO');
  });

  test('it only ever changes the logged-in person, even if another ID is sent', async () => {
    const res = await agents.feA.put('/api/users/me').send({
      _id: id(w.hrHead),
      id: id(w.hrHead),
      contact: { address: 'Somewhere' },
    });
    expect(res.status).toBe(200);

    const other = await User.findById(w.hrHead._id);
    expect(other.contact?.address).toBeUndefined();
  });

  test.each([
    ['no contact fields', {}],
    ['contact fields that are not text', { contact: { phone: 12345 } }],
  ])('%s is refused with 400', async (label, body) => {
    const res = await agents.feA.put('/api/users/me').send(body);
    expect(res.status).toBe(400);
  });

  test('the Platform Owner has no profile of this kind', async () => {
    const res = await agents.owner.put('/api/users/me').send({ contact: { phone: '1' } });
    expect(res.status).toBe(403);
  });
});

// ----------------------------------------------------------------------------------
describe('deactivating people', () => {
  test('a Department Head deactivates a Team Manager: locked out, and the team has no manager', async () => {
    const ben = await login(w.beManager);
    expect((await ben.get('/api/auth/me')).status).toBe(200);

    const res = await agents.techHead.delete(`/api/users/${w.beManager._id}`);
    expect(res.status).toBe(200);

    expect((await User.findById(w.beManager._id)).employmentStatus).toBe('INACTIVE');
    expect((await Team.findById(w.backend._id)).manager).toBeFalsy();

    expect((await ben.get('/api/auth/me')).status).toBe(401); // the open session stops working
    expect((await loginWith(w.beManager.email, PASSWORD)).res.status).toBe(403); // and so does logging in
  });

  test('a Company Head deactivates a Department Head: the department has no head, others are untouched', async () => {
    const res = await agents.ceoA.delete(`/api/users/${w.hrHead._id}`);
    expect(res.status).toBe(200);

    expect((await Department.findById(w.hr._id)).head).toBeFalsy();
    expect((await User.findById(w.hrEmp._id)).employmentStatus).toBe('ACTIVE');
  });

  test('a Team Manager deactivates an employee in their own team', async () => {
    const res = await agents.feManager.delete(`/api/users/${w.feB._id}`);
    expect(res.status).toBe(200);
    expect((await User.findById(w.feB._id)).employmentStatus).toBe('INACTIVE');
  });

  test('deactivating keeps the record (it is not deleted), and the Company Head can still find it', async () => {
    const res = await agents.ceoA.get('/api/users?employmentStatus=INACTIVE');
    const emails = res.body.users.map((u) => u.email);
    expect(emails).toContain(w.beManager.email);
    expect(emails).toContain(w.hrHead.email);
    expect(emails).toContain(w.feB.email);
  });

  test('a malformed ID is refused with 400', async () => {
    const res = await agents.ceoA.delete('/api/users/not-an-id');
    expect(res.status).toBe(400);
  });
});

// ----------------------------------------------------------------------------------
describe('resetting passwords', () => {
  test('a Company Head resets an employee: a new temporary password, the old one stops working', async () => {
    const res = await agents.ceoA.post(`/api/users/${w.hrEmp._id}/reset-password`);
    expect(res.status).toBe(200);

    const { temporaryPassword, user } = res.body;
    expect(temporaryPassword).toHaveLength(12);
    expect(temporaryPassword).toMatch(/[A-Z]/);
    expect(temporaryPassword).toMatch(/[a-z]/);
    expect(temporaryPassword).toMatch(/[0-9]/);
    expect(temporaryPassword).toMatch(/[^A-Za-z0-9]/);
    expect(user.password).toBeUndefined();

    expect((await loginWith(w.hrEmp.email, PASSWORD)).res.status).toBe(401);

    const { agent, res: loginRes } = await loginWith(w.hrEmp.email, temporaryPassword);
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.mustChangePassword).toBe(true);
    expect((await agent.get(`/api/users/${w.hrEmp._id}`)).status).toBe(403); // must change it first
  });

  test('every reset makes a different password', async () => {
    const first = await agents.ceoA.post(`/api/users/${w.hrEmp._id}/reset-password`);
    const second = await agents.ceoA.post(`/api/users/${w.hrEmp._id}/reset-password`);
    expect(first.body.temporaryPassword).not.toBe(second.body.temporaryPassword);
  });

  test('a reset also logs the person out of any older session', async () => {
    const oldToken = tokenFor(w.feA);
    const before = await request_get(`/api/users/${w.feA._id}`, oldToken);
    expect(before.status).toBe(200);

    await sleep(2100); // so the clocks clearly differ (login times are whole seconds)
    const reset = await agents.feManager.post(`/api/users/${w.feA._id}/reset-password`);
    expect(reset.status).toBe(200);

    const after = await request_get(`/api/users/${w.feA._id}`, oldToken);
    expect(after.status).toBe(401);
    expect(after.body.message).toBe('Your password was changed. Please log in again.');
  });

  test('an inactive account cannot be reset', async () => {
    const res = await agents.techHead.post(`/api/users/${w.beManager._id}/reset-password`);
    expect(res.status).toBe(400);
  });

  test('a malformed ID is refused with 400', async () => {
    const res = await agents.ceoA.post('/api/users/not-an-id/reset-password');
    expect(res.status).toBe(400);
  });
});

// Sends a GET carrying a hand-made login token
import request from 'supertest';
import app from '../app.js';
const request_get = (path, token) => request(app).get(path).set('Cookie', cookieFor(token));