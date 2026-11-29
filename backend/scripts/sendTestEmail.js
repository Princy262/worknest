import 'dotenv/config';

const { BREVO_API_KEY, MAIL_FROM_EMAIL, MAIL_FROM_NAME } = process.env;
const to = process.argv[2]; // the address to send the test email to

if (!BREVO_API_KEY || !MAIL_FROM_EMAIL || !to) {
  console.error('Missing BREVO_API_KEY or MAIL_FROM_EMAIL in .env, or no recipient given.');
  console.error('Usage: node scripts/sendTestEmail.js someone@example.com');
  process.exit(1);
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
    subject: 'WorkNest test email',
    htmlContent: '<p>If you can read this, WorkNest can send email.</p>',
  }),
});

console.log(response.status, await response.text());
if (!response.ok) process.exitCode = 1;