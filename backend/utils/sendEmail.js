// Escapes characters that mean something in HTML, so a name can never inject markup.
const escapeHtml = (text) =>
  String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// Sends one email through Brevo's HTTPS API (SMTP is blocked on free Render, the web API is not).
export const sendEmail = async ({ to, subject, html, text }) => {
  const { BREVO_API_KEY, MAIL_FROM_EMAIL, MAIL_FROM_NAME } = process.env;

  if (!BREVO_API_KEY || !MAIL_FROM_EMAIL) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Email is not configured (BREVO_API_KEY and MAIL_FROM_EMAIL are missing)');
    }
    console.log(`\n[Email not sent: no provider configured]\nTo: ${to}\nSubject: ${subject}\n${text}\n`);
    return;
  }

  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': BREVO_API_KEY,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { name: MAIL_FROM_NAME || 'WorkNest', email: MAIL_FROM_EMAIL },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
  });

  if (!response.ok) {
    throw new Error(`Email provider answered ${response.status}: ${await response.text()}`);
  }
};

// The password reset email: a button, the plain link as a backup, and a safety note.
export const sendPasswordResetEmail = ({ to, name, link, minutes }) => {
  const firstName = escapeHtml(String(name).trim().split(/\s+/)[0]);

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #263238;">
      <h2 style="color: #2D6F6B; margin-bottom: 8px;">WorkNest</h2>
      <p>Hi ${firstName},</p>
      <p>We received a request to reset your WorkNest password. This link works once and expires in ${minutes} minutes.</p>
      <p style="margin: 24px 0;">
        <a href="${link}" style="background: #2D6F6B; color: #ffffff; padding: 12px 22px; border-radius: 8px; text-decoration: none; font-weight: bold;">Set a new password</a>
      </p>
      <p style="font-size: 13px; color: #68777A;">If the button does not work, copy this address into your browser:<br>${link}</p>
      <p style="font-size: 13px; color: #68777A;">If you did not ask for this, you can ignore this email. Your password has not changed.</p>
    </div>`;

  const text = `Hi ${String(name).trim().split(/\s+/)[0]},

We received a request to reset your WorkNest password. This link works once and expires in ${minutes} minutes:

${link}

If you did not ask for this, you can ignore this email. Your password has not changed.`;

  return sendEmail({ to, subject: 'Reset your WorkNest password', html, text });
};

const oneLine = (text) => String(text).replace(/[\r\n]+/g, ' ').trim();

// The invitation email.
export const sendInvitationEmail = ({ to, name, inviterName, companyName, link, hours }) => {
  const firstName = escapeHtml(String(name).trim().split(/\s+/)[0]);
  const inviter = escapeHtml(oneLine(inviterName));
  const company = escapeHtml(oneLine(companyName));
  const safeLink = escapeHtml(link);

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; color: #263238;">
      <h2 style="color: #2D6F6B; margin-bottom: 8px;">WorkNest</h2>
      <p>Hi ${firstName},</p>
      <p>${inviter} has added you to ${company} on WorkNest. Choose your password to get started. This link works once and expires in ${hours} hours.</p>
      <p style="margin: 24px 0;">
        <a href="${safeLink}" style="background: #2D6F6B; color: #ffffff; padding: 12px 22px; border-radius: 8px; text-decoration: none; font-weight: bold;">Choose my password</a>
      </p>
      <p style="font-size: 13px; color: #68777A;">If the button does not work, copy this address into your browser:<br>${safeLink}</p>
      <p style="font-size: 13px; color: #68777A;">If you were not expecting this, you can ignore this email. Nothing happens until someone opens the link.</p>
    </div>`;

  const text = `Hi ${String(name).trim().split(/\s+/)[0]},

${oneLine(inviterName)} has added you to ${oneLine(companyName)} on WorkNest. Choose your password to get started. This link works once and expires in ${hours} hours:

${link}

If you were not expecting this, you can ignore this email. Nothing happens until someone opens the link.`;

  return sendEmail({
    to,
    subject: `${oneLine(inviterName)} invited you to ${oneLine(companyName)} on WorkNest`,
    html,
    text,
  });
};