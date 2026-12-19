import crypto from 'crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import app from '../app.js';
import User from '../models/User.js';
import { sendPasswordResetEmail } from '../utils/sendEmail.js';
import { startDb, stopDb } from './helpers/db.js';
import { PASSWORD, buildWorld } from './helpers/fixtures.js';
import { cookieFor, loginWith, tokenFor } from './helpers/auth.js';

// Emails are never really sent in tests. This replaces the sender with a spy.
vi.mock('../utils/sendEmail.js', () => ({
  sendEmail: vi.fn(async () => {}),
  sendPasswordResetEmail: vi.fn(async () => {}),
  sendInvitationEmail: vi.fn(async () => {}),
}));

let w;

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
});

afterAll(stopDb);

beforeEach(() => {
  sendPasswordResetEmail.mockClear();
});

const NEW_PASSWORD = 'Brand#New99';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ask = (identifier) => request(app).post('/api/auth/forgot-password').send({ identifier });
const reset = (token, newPassword) =>
  request(app).post('/api/auth/reset-password').send({ token, newPassword });

// The token inside the link of the most recent reset email
const tokenFromLastEmail = () => {
  const calls = sendPasswordResetEmail.mock.calls;
  const { link } = calls[calls.length - 1][0];
  return new URL(link).searchParams.get('token');
};

const hashOf = (token) => crypto.createHash('sha256').update(token).digest('hex');

// ----------------------------------------------------------------------------------
describe('asking for a reset link', () => {
  test('an unknown account gets the same answer as a real one, and no email', async () => {
    const real = await ask(w.feA.email);
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    sendPasswordResetEmail.mockClear();

    const unknown = await ask('nobody@nowhere.test');
    expect(unknown.status).toBe(200);
    expect(real.status).toBe(200);
    expect(unknown.body).toEqual(real.body);
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  test('a real account gets one email, sent to its own address, with a 15-minute link', async () => {
    const res = await ask(w.feB.email.toUpperCase());
    expect(res.status).toBe(200);

    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    const mail = sendPasswordResetEmail.mock.calls[0][0];
    expect(mail.to).toBe(w.feB.email);
    expect(mail.minutes).toBe(15);
    expect(mail.link).toMatch(/^http:\/\/localhost:5173\/reset-password\?token=[a-f0-9]{64}$/);

    const stored = await User.findById(w.feB._id).select('+passwordResetExpires');
    const minutesLeft = (stored.passwordResetExpires.getTime() - Date.now()) / 60000;
    expect(minutesLeft).toBeGreaterThan(14);
    expect(minutesLeft).toBeLessThanOrEqual(15);
  });

  test('a username works as well as an email', async () => {
    const res = await ask(w.hrEmp.username);
    expect(res.status).toBe(200);
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    expect(sendPasswordResetEmail.mock.calls[0][0].to).toBe(w.hrEmp.email);
  });

  test('an inactive account gets the same answer and no email', async () => {
    await User.updateOne({ _id: w.beD._id }, { employmentStatus: 'INACTIVE' });
    const res = await ask(w.beD.email);
    expect(res.status).toBe(200);
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  test('a person in a switched-off company gets the same answer and no email', async () => {
    const res = await ask(w.dormantHead.email);
    expect(res.status).toBe(200);
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  test.each([['owner'], ['ceoA'], ['ceoZ']])('%s can use it too (everyone has the same flow)', async (key) => {
    const res = await ask(w[key].email);
    expect(res.status).toBe(200);
    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(1);
    expect(sendPasswordResetEmail.mock.calls[0][0].to).toBe(w[key].email);
  });

  test('only 3 emails per account per hour, and the answer never changes', async () => {
    const answers = [];
    for (let i = 0; i < 4; i++) answers.push(await ask(w.beE.email));

    expect(sendPasswordResetEmail).toHaveBeenCalledTimes(3);
    for (const answer of answers) {
      expect(answer.status).toBe(200);
      expect(answer.body).toEqual(answers[0].body);
    }
  });

  test('a new request replaces the older link', async () => {
    await ask(w.zackEmp.email);
    const firstToken = tokenFromLastEmail();
    await ask(w.zackEmp.email);
    const secondToken = tokenFromLastEmail();

    expect(secondToken).not.toBe(firstToken);
    expect((await reset(firstToken, NEW_PASSWORD)).status).toBe(400);
    expect((await reset(secondToken, NEW_PASSWORD)).status).toBe(200);
  });

  test('the database keeps only a hash of the token, never the token itself', async () => {
    await ask(w.zoeHead.email);
    const token = tokenFromLastEmail();

    const stored = await User.findById(w.zoeHead._id).select('+passwordResetTokenHash');
    expect(stored.passwordResetTokenHash).toBe(hashOf(token));
    expect(stored.passwordResetTokenHash).not.toBe(token);
    expect(JSON.stringify(stored.toObject())).not.toContain(token);
  });

  test.each([
    ['an empty email', ''],
    ['only spaces', '   '],
    ['a number', 123],
    ['nothing (null)', null],
    ['an object', { $ne: '' }],
    ['a list', ['a@b.c']],
  ])('%s is refused with 400 and sends no email', async (label, identifier) => {
    const res = await ask(identifier);
    expect(res.status).toBe(400);
    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
  });

  test('a request with no body is refused with 400', async () => {
    const res = await request(app).post('/api/auth/forgot-password').send({});
    expect(res.status).toBe(400);
  });
});

// ----------------------------------------------------------------------------------
describe('setting a new password with the link', () => {
  test('a good link sets the password, clears the forced-change flag, and works only once', async () => {
    await User.updateOne({ _id: w.feManager._id }, { mustChangePassword: true });

    await ask(w.feManager.email);
    const token = tokenFromLastEmail();

    const res = await reset(token, NEW_PASSWORD);
    expect(res.status).toBe(200);

    expect((await loginWith(w.feManager.email, NEW_PASSWORD)).res.status).toBe(200);
    expect((await loginWith(w.feManager.email, PASSWORD)).res.status).toBe(401);

    const stored = await User.findById(w.feManager._id).select('+passwordResetTokenHash');
    expect(stored.mustChangePassword).toBe(false);
    expect(stored.passwordResetTokenHash).toBeUndefined();

    expect((await reset(token, 'Another#Pass77')).status).toBe(400); // the link is used up
  });

  test('the old password keeps working until the new one is set', async () => {
    await ask(w.beManager.email);
    expect((await loginWith(w.beManager.email, PASSWORD)).res.status).toBe(200);
  });

  test('a new password equal to the current one is refused, and the link still works', async () => {
    await ask(w.hrHead.email);
    const token = tokenFromLastEmail();

    const same = await reset(token, PASSWORD);
    expect(same.status).toBe(400);
    expect(same.body.message).toContain('different');

    expect((await reset(token, NEW_PASSWORD)).status).toBe(200);
  });

  test('five such tries burn the link, and the password stays unchanged', async () => {
    await ask(w.ceoA.email);
    const token = tokenFromLastEmail();

    let last;
    for (let i = 0; i < 5; i++) last = await reset(token, PASSWORD);
    expect(last.status).toBe(400);
    expect(last.body.message).toContain('expired');

    expect((await reset(token, NEW_PASSWORD)).status).toBe(400); // even a good password is too late
    expect((await loginWith(w.ceoA.email, PASSWORD)).res.status).toBe(200);
  });

  test('an expired link is refused, and a fresh request works again', async () => {
    await ask(w.hrEmp.email);
    const oldToken = tokenFromLastEmail();
    await User.updateOne({ _id: w.hrEmp._id }, { passwordResetExpires: new Date(Date.now() - 1000) });

    const expired = await reset(oldToken, NEW_PASSWORD);
    expect(expired.status).toBe(400);
    expect(expired.body.message).toContain('invalid or has expired');

    await ask(w.hrEmp.email);
    expect((await reset(tokenFromLastEmail(), NEW_PASSWORD)).status).toBe(200);
  });

  test.each([
    ['too short', 'abc'],
    ['in capital letters', 'A'.repeat(64)],
    ['well formed but unknown', '0'.repeat(64)],
    ['an empty text', ''],
    ['an object', { $ne: null }],
    ['missing', undefined],
  ])('a token that is %s is refused with 400', async (label, token) => {
    const res = await reset(token, NEW_PASSWORD);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('invalid or has expired');
  });

  test('a password that is too short, or not text, is refused', async () => {
    await ask(w.ceoZ.email);
    const token = tokenFromLastEmail();

    const short = await reset(token, 'short');
    expect(short.status).toBe(400);
    expect(short.body.message).toContain('at least 8');

    expect((await reset(token, { $ne: '' })).status).toBe(400);
    expect((await reset(token, NEW_PASSWORD)).status).toBe(200); // the link survived those tries
  });

  test('a reset logs the person out of any older session', async () => {
    const oldToken = tokenFor(w.techHead);
    const asTom = () => request(app).get('/api/users').set('Cookie', cookieFor(oldToken));
    expect((await asTom()).status).toBe(200);

    await ask(w.techHead.email);
    const token = tokenFromLastEmail();
    await sleep(2100); // so the clocks clearly differ (login times are whole seconds)
    expect((await reset(token, NEW_PASSWORD)).status).toBe(200);

    const after = await asTom();
    expect(after.status).toBe(401);
    expect(after.body.message).toBe('Your password was changed. Please log in again.');
  });
});