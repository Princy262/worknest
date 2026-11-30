import request from 'supertest';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import app from '../app.js';
import User from '../models/User.js';
import { startDb, stopDb } from './helpers/db.js';
import { PASSWORD, buildWorld, login } from './helpers/fixtures.js';
import { loginWith } from './helpers/auth.js';

let w;

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
});

afterAll(stopDb);

const WRONG = 'Invalid email/username or password';


describe('logging in', () => {
  test('works with an email and sets an HTTP-only cookie', async () => {
    const { res } = await loginWith(w.ceoA.email, PASSWORD);

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(w.ceoA.email);
    expect(res.body.user.password).toBeUndefined();

    const cookie = (res.headers['set-cookie'] || []).join(';');
    expect(cookie).toContain('token=');
    expect(cookie).toContain('HttpOnly');
  });

  test.each([
    ['a username', 'Ann1'],
    ['a username in lower case', 'ann1'],
    ['a username in capitals', 'ANN1'],
    ['an email in capitals', 'ANN@ACME.TEST'],
    ['an email with spaces around it', '  ann@acme.test  '],
  ])('works with %s', async (label, identifier) => {
    const { res } = await loginWith(identifier, PASSWORD);
    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe(w.ceoA.email);
  });

  test('the Platform Owner can log in, and belongs to no company', async () => {
    const { res } = await loginWith(w.owner.email, PASSWORD);
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('PLATFORM_OWNER');
    expect(res.body.user.company).toBeUndefined();
  });

  test('a wrong password and an unknown account get the identical answer', async () => {
    const wrong = await loginWith(w.ceoA.email, 'not-the-password');
    const unknown = await loginWith('nobody@nowhere.test', PASSWORD);

    expect(wrong.res.status).toBe(401);
    expect(unknown.res.status).toBe(401);
    expect(wrong.res.body).toEqual(unknown.res.body);
    expect(wrong.res.body.message).toBe(WRONG);
  });

  test.each([
    ['nothing at all', {}],
    ['an object instead of an email', { identifier: { $ne: '' }, password: PASSWORD }],
    ['an object instead of a password', { identifier: 'ann@acme.test', password: { $ne: '' } }],
    ['a list instead of an email', { identifier: ['ann@acme.test'], password: PASSWORD }],
    ['a number instead of a password', { identifier: 'ann@acme.test', password: 12345678 }],
    ['an empty email', { identifier: '', password: PASSWORD }],
  ])('%s is refused with 400 (no database tricks)', async (label, body) => {
    const res = await request(app).post('/api/auth/login').send(body);
    expect(res.status).toBe(400);
  });

  test('an inactive account cannot log in, and a wrong password still looks like any wrong password', async () => {
    await User.updateOne({ _id: w.hrEmp._id }, { employmentStatus: 'INACTIVE' });

    const right = await loginWith(w.hrEmp.email, PASSWORD);
    expect(right.res.status).toBe(403);

    const wrong = await loginWith(w.hrEmp.email, 'not-the-password');
    expect(wrong.res.status).toBe(401);
  });

  test('nobody in a switched-off company can log in', async () => {
    const { res } = await loginWith(w.dormantHead.email, PASSWORD);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('This company is inactive');
  });
});


describe('who am I (GET /api/auth/me) and logging out', () => {
  test('returns the person with their company, department and team named', async () => {
    const tom = await login(w.techHead);
    const res = await tom.get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.user.company.name).toBe('Acme');
    expect(res.body.user.department.name).toBe('Technology');
    expect(res.body.user.password).toBeUndefined();

    const fay = await login(w.feManager);
    const fayRes = await fay.get('/api/auth/me');
    expect(fayRes.body.user.team.name).toBe('Frontend');
  });

  test('the Platform Owner has no company', async () => {
    const pat = await login(w.owner);
    const res = await pat.get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.user.company).toBeUndefined();
  });

  test('logging out ends the session', async () => {
    const agent = await login(w.beE);
    expect((await agent.get('/api/auth/me')).status).toBe(200);

    expect((await agent.post('/api/auth/logout')).status).toBe(200);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });
});


describe('the forced password change', () => {
  let agent;
  let loginRes;

  beforeAll(async () => {
    await User.updateOne({ _id: w.beD._id }, { mustChangePassword: true });
    ({ agent, res: loginRes } = await loginWith(w.beD.email, PASSWORD));
  });

  test('login succeeds, and tells the app that a change is required', () => {
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.mustChangePassword).toBe(true);
  });

  test.each([
    ['viewing a profile', (a) => a.get(`/api/users/${w.beD._id}`)],
    ['editing contact details', (a) => a.put('/api/users/me').send({ contact: { phone: '123' } })],
    ['listing people', (a) => a.get('/api/users')],
    ['listing departments', (a) => a.get('/api/departments')],
  ])('%s is blocked until the password is changed', async (label, send) => {
    const res = await send(agent);
    expect(res.status).toBe(403);
    expect(res.body.mustChangePassword).toBe(true);
  });

  test('only "who am I" and logging out are allowed meanwhile', async () => {
    expect((await agent.get('/api/auth/me')).status).toBe(200);
  });

  test('after the change, everything works again', async () => {
    const changed = await agent
      .put('/api/auth/change-password')
      .send({ currentPassword: PASSWORD, newPassword: 'Brand#New99' });
    expect(changed.status).toBe(200);

    expect((await agent.get(`/api/users/${w.beD._id}`)).status).toBe(200);
  });
});


describe('changing your own password', () => {
  test('is refused when not logged in', async () => {
    const res = await request(app)
      .put('/api/auth/change-password')
      .send({ currentPassword: PASSWORD, newPassword: 'Brand#New99' });
    expect(res.status).toBe(401);
  });

  test.each([
    ['nothing', {}],
    ['values that are not text', { currentPassword: { $ne: '' }, newPassword: { $ne: '' } }],
    ['a new password shorter than 8 characters', { currentPassword: PASSWORD, newPassword: 'Ab1!' }],
    ['the same password again', { currentPassword: PASSWORD, newPassword: PASSWORD }],
  ])('%s is refused with 400', async (label, body) => {
    const agent = await login(w.hrHead);
    const res = await agent.put('/api/auth/change-password').send(body);
    expect(res.status).toBe(400);
  });

  test('a wrong current password is refused with 401', async () => {
    const agent = await login(w.hrHead);
    const res = await agent
      .put('/api/auth/change-password')
      .send({ currentPassword: 'not-the-password', newPassword: 'Brand#New99' });
    expect(res.status).toBe(401);
  });

  test('a correct change replaces the password', async () => {
    const agent = await login(w.techHead);
    const res = await agent
      .put('/api/auth/change-password')
      .send({ currentPassword: PASSWORD, newPassword: 'Brand#New99' });
    expect(res.status).toBe(200);

    expect((await loginWith(w.techHead.email, PASSWORD)).res.status).toBe(401);
    expect((await loginWith(w.techHead.email, 'Brand#New99')).res.status).toBe(200);
  });
});