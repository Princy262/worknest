import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { sendEmail, sendInvitationEmail, sendPasswordResetEmail } from '../utils/sendEmail.js';

const fetchMock = vi.fn();
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);
const NAMES = ['BREVO_API_KEY', 'MAIL_FROM_EMAIL', 'MAIL_FROM_NAME'];

beforeEach(() => {
  process.env.BREVO_API_KEY = 'brevo-key';
  process.env.MAIL_FROM_EMAIL = 'sender@worknest.test';
  process.env.MAIL_FROM_NAME = 'WorkNest';
  fetchMock.mockReset();
  fetchMock.mockResolvedValue({ ok: true, status: 201, text: async () => '' });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of NAMES) delete process.env[name];
});

// ----------------------------------------------------------------------------------
describe('sending an email', () => {
  test('posts to the email service with the key, the sender and the recipient', async () => {
    await sendEmail({ to: 'person@test.com', subject: 'Hello', html: '<p>Hi</p>', text: 'Hi' });

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(options.method).toBe('POST');
    expect(options.headers['api-key']).toBe('brevo-key');

    expect(sentBody()).toEqual({
      sender: { name: 'WorkNest', email: 'sender@worknest.test' },
      to: [{ email: 'person@test.com' }],
      subject: 'Hello',
      htmlContent: '<p>Hi</p>',
      textContent: 'Hi',
    });
  });

  test('without any email settings (outside production) nothing is sent, and it does not fail', async () => {
    for (const name of NAMES) delete process.env[name];
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await expect(sendEmail({ to: 'a@b.test', subject: 'S', html: 'h', text: 't' })).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  test('in production, missing email settings are an error', async () => {
    for (const name of NAMES) delete process.env[name];
    process.env.NODE_ENV = 'production';
    try {
      await expect(sendEmail({ to: 'a@b.test', subject: 'S', html: 'h', text: 't' })).rejects.toThrow('not configured');
    } finally {
      process.env.NODE_ENV = 'test';
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('an error from the email service is reported with its status', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401, text: async () => 'bad key' });
    await expect(sendEmail({ to: 'a@b.test', subject: 'S', html: 'h', text: 't' })).rejects.toThrow('answered 401');
  });
});

// ----------------------------------------------------------------------------------
describe('the invitation email', () => {
  const details = {
    to: 'new.person@acme.test',
    name: 'Iris Invited',
    inviterName: 'Ann Head',
    companyName: 'Acme',
    link: 'http://localhost:5173/reset-password?token=abc123&invite=1',
    hours: 48,
  };

  test('goes to the right address, names who invited them and where, and gives the link', async () => {
    await sendInvitationEmail(details);
    const body = sentBody();

    expect(body.to).toEqual([{ email: 'new.person@acme.test' }]);
    expect(body.subject).toBe('Ann Head invited you to Acme on WorkNest');
    for (const part of ['Hi Iris,', 'Ann Head', 'Acme', '48 hours']) expect(body.htmlContent).toContain(part);
    expect(body.htmlContent).toContain('token=abc123&amp;invite=1'); // escaped inside the HTML
    expect(body.textContent).toContain('token=abc123&invite=1'); // plain in the text version
    expect(body.textContent).toContain('Ann Head');
  });

  test('names are escaped, so nobody can inject markup into the email', async () => {
    await sendInvitationEmail({
      ...details,
      name: '<b>Hax</b> Person',
      inviterName: '<script>alert(1)</script>',
      companyName: 'A & B <i>Ltd</i>',
    });
    const { htmlContent } = sentBody();

    expect(htmlContent).not.toContain('<script>');
    expect(htmlContent).not.toContain('<b>Hax');
    expect(htmlContent).not.toContain('<i>Ltd');
    expect(htmlContent).toContain('&lt;script&gt;');
    expect(htmlContent).toContain('A &amp; B &lt;i&gt;Ltd&lt;/i&gt;');
  });

  test('the subject is always a single line', async () => {
    await sendInvitationEmail({ ...details, inviterName: 'Ann\r\nBcc: someone@else.test', companyName: 'Ac\nme' });
    expect(sentBody().subject).not.toMatch(/[\r\n]/);
  });
});

// ----------------------------------------------------------------------------------
describe('the password reset email', () => {
  test('goes to the right address, with the link and the time limit', async () => {
    const link = 'http://localhost:5173/reset-password?token=abc123';
    await sendPasswordResetEmail({ to: 'p@acme.test', name: 'Pat Person', link, minutes: 15 });
    const body = sentBody();

    expect(body.to).toEqual([{ email: 'p@acme.test' }]);
    expect(body.subject).toBe('Reset your WorkNest password');
    expect(body.htmlContent).toContain(link);
    expect(body.htmlContent).toContain('15 minutes');
    expect(body.textContent).toContain(link);
    expect(body.textContent).toContain('Hi Pat,');
  });
});