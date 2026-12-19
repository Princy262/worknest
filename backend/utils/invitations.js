import crypto from 'crypto';
import Company from '../models/Company.js';
import { sendInvitationEmail } from './sendEmail.js';

export const INVITE_HOURS = 48;

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

// A new invitation: the secret token (only ever emailed), its hash (the only thing stored), and the expiry.
export const newInvitation = () => {
  const token = crypto.randomBytes(32).toString('hex');
  return {
    token,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + INVITE_HOURS * 60 * 60 * 1000),
  };
};

// The fields that mark a person as invited. The secret shares the reset-token fields, so the same
// 'set a new password' route accepts both an invitation and a reset link.
export const invitationFields = ({ tokenHash, expiresAt }) => ({
  passwordResetTokenHash: tokenHash,
  passwordResetExpires: expiresAt,
  inviteSentAt: new Date(),
  inviteExpiresAt: expiresAt,
});

// Emails the invitation. Returns true if it was sent and false if not (the problem is logged).
export const sendInvitation = async ({ user, token, inviter }) => {
  try {
    const company = await Company.findById(user.company).select('name').lean();
    await sendInvitationEmail({
      to: user.email,
      name: user.name,
      inviterName: inviter.name,
      companyName: company?.name || 'your company',
      link: `${process.env.CLIENT_URL}/reset-password?token=${token}&invite=1`,
      hours: INVITE_HOURS,
    });
    return true;
  } catch (error) {
    console.error('Invitation email failed:', error.message);
    return false;
  }
};