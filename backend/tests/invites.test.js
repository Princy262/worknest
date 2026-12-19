import crypto from 'crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import app from '../app.js';
import AuditLog from '../models/AuditLog.js';
import Company from '../models/Company.js';
import Team from '../models/Team.js';
import User from '../models/User.js';
import { sendInvitationEmail } from '../utils/sendEmail.js';
import { startDb, stopDb } from './helpers/db.js';
import { buildWorld, loginAll } from './helpers/fixtures.js';
import { loginWith } from './helpers/auth.js';

// Emails are never really sent in tests
vi.mock('../utils/sendEmail.js', () => ({
  sendEmail: vi.fn(async () => {}),
  sendPasswordResetEmail: vi.fn(async () => {}),
  sendInvitationEmail: vi.fn(async () => {}),
}));

let w; // the world: every company, department, team and person
let agents; // one logged-in 'browser' per person

const NEW_PASSWORD = 'Brand#New99';
const LINK = /^http:\/\/localhost:5173\/reset-password\?token=[a-f0-9]{64}&invite=1$/;
const id = (doc) => String(doc._id);
const hashOf = (token) => crypto.createHash('sha256').update(token).digest('hex');

beforeAll(async () => {
  await startDb();
  w = await buildWorld();
  agents = await loginAll(w, ['owner', 'ceoA', 'techHead', 'feManager', 'feA', 'beManager', 'ceoZ']);
});

afterAll(stopDb);

beforeEach(() => {
  sendInvitationEmail.mockClear();
});

const lastMail = () => sendInvitationEmail.mock.calls.at(-1)[0];
const tokenOf = (mail) => new URL(mail.link).searchParams.get('token');

let counter = 900;
const newPerson = (extra = {}) => {
  counter += 1;
  return {
    name: 'Iris Invited',
    email: `iris${counter}@acme.test`,
    employeeId: String(counter),
    role: 'EMPLOYEE',
    team: id(w.frontend),
    invite: true,
    ...extra,
  };
};

const invite = (agent = agents.ceoA, extra = {}) => agent.post('/api/users').send(newPerson(extra));
const accept = (token, password = NEW_PASSWORD) =>
  request(app).post('/api/auth/reset-password').send({ token, newPassword: password });
const found = async (email) => (await agents.ceoA.get(`/api/users?search=${encodeURIComponent(email)}`)).body.users[0];

// ----------------------------------------------------------------------------------
describe('adding someone with an invitation', () => {
  test('creates the account, emails the person at their own address, and shows no password', async () => {
    const res = await invite();

    expect(res.status).toBe(201);
    expect(res.body.invitation.sent).toBe(true);
    const hours = (new Date(res.body.invitation.expiresAt) - Date.now()) / 3600000;
    expect(hours).toBeGreaterThan(47.9);
    expect(hours).toBeLessThanOrEqual(48);

    const { user } = res.body;
    expect(user.role).toBe('EMPLOYEE');
    expect(user.mustChangePassword).toBe(true);
    expect(user.inviteStatus).toBe('PENDING');
    expect(user.password).toBeUndefined();
    expect(user.reportingManager).toBe(id(w.feManager));

    expect(sendInvitationEmail).toHaveBeenCalledTimes(1);
    const mail = lastMail();
    expect(mail.to).toBe(user.email);
    expect(mail.inviterName).toBe('Ann Head');
    expect(mail.companyName).toBe('Acme');
    expect(mail.hours).toBe(48);
    expect(mail.link).toMatch(LINK);

    expect(JSON.stringify(res.body)).not.toContain(tokenOf(mail)); // the link is only in the email
  });

  test('the database keeps only a hash of the token', async () => {
    const res = await invite();
    const token = tokenOf(lastMail());

    const stored = await User.findById(res.body.user._id).select('+passwordResetTokenHash');
    expect(stored.passwordResetTokenHash).toBe(hashOf(token));
    expect(stored.passwordResetTokenHash).not.toBe(token);
  });

  test('a password typed by the creator is ignored: the invited person cannot log in with it', async () => {
    const body = newPerson({ password: 'Temp@12345' });
    expect((await agents.ceoA.post('/api/users').send(body)).status).toBe(201);

    expect((await loginWith(body.email, 'Temp@12345')).res.status).toBe(401);
    expect((await loginWith(body.email, 'anything-else')).res.status).toBe(401);
  });

  test.each([
    ['the text true', 'true'],
    ['the number 1', 1],
    ['an object', { yes: true }],
  ])('invite must be exactly true, not %s, so a request without a password is refused', async (label, value) => {
    const res = await invite(agents.ceoA, { invite: value });
    expect(res.status).toBe(400);
    expect(sendInvitationEmail).not.toHaveBeenCalled();
  });

  test('without an invitation, nothing changes: the temporary password flow works as before', async () => {
    const body = newPerson({ invite: undefined, password: 'Temp@12345' });
    const res = await agents.ceoA.post('/api/users').send(body);

    expect(res.status).toBe(201);
    expect(res.body.invitation).toBeUndefined();
    expect(res.body.user.inviteStatus).toBeUndefined();
    expect(sendInvitationEmail).not.toHaveBeenCalled();

    const { res: login } = await loginWith(body.email, 'Temp@12345');
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
  });

  test('a Department Head and a Team Manager can invite within their own scope', async () => {
    const byHead = await invite(agents.techHead);
    expect(byHead.status).toBe(201);
    expect(lastMail().inviterName).toBe('Tom Tech');

    const byManager = await invite(agents.feManager, { team: id(w.backend) }); // the team asked for is ignored
    expect(byManager.status).toBe(201);
    expect(byManager.body.user.team).toBe(id(w.frontend));
    expect(lastMail().inviterName).toBe('Fay Front');
  });

  test('requests that are refused or invalid send no email and create no account', async () => {
    const before = await User.countDocuments();

    const attempts = [
      await invite(agents.feManager, { role: 'DEPT_HEAD', department: id(w.tech) }), // above their rank: 403
      await invite(agents.ceoA, { email: w.feA.email }), // an email that is already used: 409
      await invite(agents.ceoA, { email: 'not-an-email' }), // 400
      await invite(agents.ceoA, { name: '' }), // 400
      await invite(agents.ceoA, { team: id(w.zTeam) }), // a team of another company: 404
    ];

    expect(attempts.map((r) => r.status)).toEqual([403, 409, 400, 400, 404]);
    expect(sendInvitationEmail).not.toHaveBeenCalled();
    expect(await User.countDocuments()).toBe(before);
  });

  test('the audit log records who invited whom, and holds no token', async () => {
    const res = await invite();
    const token = tokenOf(lastMail());

    const log = await AuditLog.findOne({ action: 'USER_CREATED', target: res.body.user._id }).lean();
    expect(log.actorName).toBe('Ann Head');
    expect(log.details).toEqual({ role: 'EMPLOYEE', department: 'Technology', team: 'Frontend', invited: true });
    expect(JSON.stringify(log)).not.toContain(token);
  });

  test('the person shows as invited in the list, and ordinary people do not', async () => {
    const res = await invite();
    expect((await found(res.body.user.email)).inviteStatus).toBe('PENDING');
    expect((await found(w.feA.email)).inviteStatus).toBeUndefined();
  });
});

// ----------------------------------------------------------------------------------
describe('accepting an invitation', () => {
  test('the person chooses a password and can then log in; the link works only once', async () => {
    const res = await invite();
    const { email } = res.body.user;
    const token = tokenOf(lastMail());

    expect((await accept(token)).status).toBe(200);

    const { res: login } = await loginWith(email, NEW_PASSWORD);
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(false);
    expect((await found(email)).inviteStatus).toBeUndefined();

    expect((await accept(token, 'Another#Pass77')).status).toBe(400); // already used
  });

  test('a password that is too short is refused, and the link still works afterwards', async () => {
    await invite();
    const token = tokenOf(lastMail());

    const short = await accept(token, 'short');
    expect(short.status).toBe(400);
    expect(short.body.message).toContain('at least 8');
    expect((await accept(token)).status).toBe(200);
  });

  test('an expired link is refused, and the list shows the invitation as expired', async () => {
    const res = await invite();
    const { email, _id } = res.body.user;
    const token = tokenOf(lastMail());

    const past = new Date(Date.now() - 1000);
    await User.updateOne({ _id }, { passwordResetExpires: past, inviteExpiresAt: past });

    const refused = await accept(token);
    expect(refused.status).toBe(400);
    expect(refused.body.message).toContain('invalid or has expired');
    expect((await found(email)).inviteStatus).toBe('EXPIRED');
  });

  test('a person who is deactivated before accepting cannot accept', async () => {
    const res = await invite();
    const token = tokenOf(lastMail());
    await agents.ceoA.delete(`/api/users/${res.body.user._id}`);

    expect((await accept(token)).status).toBe(400);
  });
});

// ----------------------------------------------------------------------------------
describe('resending an invitation', () => {
  test('a manager resends: a new link replaces the old one, and the audit log says so', async () => {
    const res = await invite();
    const userId = res.body.user._id;
    const oldToken = tokenOf(lastMail());
    sendInvitationEmail.mockClear();

    const resend = await agents.feManager.post(`/api/users/${userId}/resend-invite`);
    expect(resend.status).toBe(200);
    expect(resend.body.invitation.sent).toBe(true);
    expect(resend.body.user.inviteStatus).toBe('PENDING');

    expect(sendInvitationEmail).toHaveBeenCalledTimes(1);
    const mail = lastMail();
    expect(mail.to).toBe(res.body.user.email);
    expect(mail.link).toMatch(LINK);
    const newToken = tokenOf(mail);
    expect(newToken).not.toBe(oldToken);

    expect((await accept(oldToken)).status).toBe(400);
    expect((await accept(newToken)).status).toBe(200);

    const log = await AuditLog.findOne({ action: 'USER_INVITED', target: userId }).lean();
    expect(log.actorName).toBe('Fay Front');
  });

  test('an expired invitation can be resent', async () => {
    const res = await invite();
    const past = new Date(Date.now() - 1000);
    await User.updateOne({ _id: res.body.user._id }, { passwordResetExpires: past, inviteExpiresAt: past });
    sendInvitationEmail.mockClear();

    const resend = await agents.ceoA.post(`/api/users/${res.body.user._id}/resend-invite`);
    expect(resend.status).toBe(200);
    expect(resend.body.user.inviteStatus).toBe('PENDING');
    expect((await accept(tokenOf(lastMail()))).status).toBe(200);
  });

  test.each([
    ['someone outside the view of the person resending', () => agents.beManager, 404],
    ['an employee', () => agents.feA, 403],
    ['the Platform Owner', () => agents.owner, 403],
    ['another company', () => agents.ceoZ, 404],
  ])('%s cannot resend', async (label, pick, status) => {
    const res = await invite();
    sendInvitationEmail.mockClear();

    const attempt = await pick().post(`/api/users/${res.body.user._id}/resend-invite`);
    expect(attempt.status).toBe(status);
    expect(sendInvitationEmail).not.toHaveBeenCalled();
  });

  test('nobody who is not logged in can resend', async () => {
    const res = await invite();
    expect((await request(app).post(`/api/users/${res.body.user._id}/resend-invite`)).status).toBe(401);
  });

  test('there must be a pending invitation: ordinary people and people who accepted are refused', async () => {
    const ordinary = await agents.ceoA.post(`/api/users/${w.feA._id}/resend-invite`);
    expect(ordinary.status).toBe(400);
    expect(ordinary.body.message).toContain('no pending invitation');

    const res = await invite();
    await accept(tokenOf(lastMail()));
    expect((await agents.ceoA.post(`/api/users/${res.body.user._id}/resend-invite`)).status).toBe(400);
  });

  test('a deactivated person, a malformed ID and an unknown ID are refused', async () => {
    const res = await invite();
    await agents.ceoA.delete(`/api/users/${res.body.user._id}`);

    const inactive = await agents.ceoA.post(`/api/users/${res.body.user._id}/resend-invite`);
    expect(inactive.status).toBe(400);
    expect(inactive.body.message).toContain('inactive');

    expect((await agents.ceoA.post('/api/users/not-an-id/resend-invite')).status).toBe(400);
    expect((await agents.ceoA.post(`/api/users/${'0'.repeat(24)}/resend-invite`)).status).toBe(404);
  });
});

// ----------------------------------------------------------------------------------
describe('a wrong email address', () => {
  test('changing it cancels the old link, and a resend goes to the new address', async () => {
    const res = await invite();
    const userId = res.body.user._id;
    const oldToken = tokenOf(lastMail());
    const newEmail = `corrected${counter}@acme.test`;

    const edit = await agents.ceoA.put(`/api/users/${userId}`).send({ email: newEmail });
    expect(edit.status).toBe(200);
    expect(edit.body.user.inviteStatus).toBe('EXPIRED');
    expect((await accept(oldToken)).status).toBe(400);

    sendInvitationEmail.mockClear();
    expect((await agents.ceoA.post(`/api/users/${userId}/resend-invite`)).status).toBe(200);
    expect(lastMail().to).toBe(newEmail);

    expect((await accept(oldToken)).status).toBe(400); // the first link stays dead
    expect((await accept(tokenOf(lastMail()))).status).toBe(200);
    expect((await loginWith(newEmail, NEW_PASSWORD)).res.status).toBe(200);
  });

  test('changing something else leaves the invitation alone', async () => {
    const res = await invite();
    const token = tokenOf(lastMail());

    const edit = await agents.ceoA.put(`/api/users/${res.body.user._id}`).send({ designation: 'Analyst' });
    expect(edit.status).toBe(200);
    expect(edit.body.user.inviteStatus).toBe('PENDING');
    expect((await accept(token)).status).toBe(200);
  });
});

// ----------------------------------------------------------------------------------
describe('a manager resetting the password of someone who is invited', () => {
  test('the invitation is cancelled and the temporary password takes over', async () => {
    const res = await invite();
    const token = tokenOf(lastMail());

    const reset = await agents.ceoA.post(`/api/users/${res.body.user._id}/reset-password`);
    expect(reset.status).toBe(200);
    expect(reset.body.user.inviteStatus).toBeUndefined();

    expect((await accept(token)).status).toBe(400);
    const { res: login } = await loginWith(res.body.user.email, reset.body.temporaryPassword);
    expect(login.status).toBe(200);
    expect(login.body.user.mustChangePassword).toBe(true);
  });
});

// ----------------------------------------------------------------------------------
describe('when the email cannot be sent', () => {
  test('the account is still created, the creator is told, and a resend works later', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    sendInvitationEmail.mockRejectedValueOnce(new Error('provider down'));

    const res = await invite();
    expect(res.status).toBe(201);
    expect(res.body.invitation.sent).toBe(false);
    expect(quiet).toHaveBeenCalledWith('Invitation email failed:', 'provider down');
    quiet.mockRestore();

    expect((await found(res.body.user.email)).inviteStatus).toBe('PENDING');

    const resend = await agents.ceoA.post(`/api/users/${res.body.user._id}/resend-invite`);
    expect(resend.status).toBe(200);
    expect(resend.body.invitation.sent).toBe(true);
  });
});

// ----------------------------------------------------------------------------------
describe('the demo', () => {
  test('invitations are switched off, and nothing is created or emailed', async () => {
    process.env.DEMO_ENABLED = 'true';
    try {
      const head = request.agent(app);
      expect((await head.post('/api/demo/login').send({ role: 'COMPANY_HEAD' })).status).toBe(200);

      const company = await Company.findOne({ isDemo: true });
      const team = await Team.findOne({ company: company._id, name: 'Frontend' });
      const before = await User.countDocuments({ company: company._id });

      const res = await head.post('/api/users').send(newPerson({ team: id(team) }));
      expect(res.status).toBe(403);
      expect(res.body.message).toContain('switched off');
      expect(await User.countDocuments({ company: company._id })).toBe(before);

      const someone = await User.findOne({ company: company._id, demoAnchor: { $exists: false } });
      expect((await head.post(`/api/users/${someone._id}/resend-invite`)).status).toBe(403);
      expect(sendInvitationEmail).not.toHaveBeenCalled();
    } finally {
      delete process.env.DEMO_ENABLED;
    }
  });
});