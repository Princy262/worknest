import User from '../models/User.js';
import Company from '../models/Company.js';
import generateToken, { cookieOptions } from '../utils/generateToken.js';
import crypto from 'crypto';
import { sendPasswordResetEmail } from '../utils/sendEmail.js';
import { COMPANY_STATUS, EMPLOYMENT_STATUS } from '../utils/constants.js';

// ---------- LOGIN ----------
export const login = async (req, res) => {
  const { identifier, password } = req.body || {};

  // Must be plain text (blocks tricks like sending an object instead of a string)
  if (typeof identifier !== 'string' || typeof password !== 'string' || !identifier || !password) {
    return res.status(400).json({ message: 'Email/username and password are required' });
  }

  // Match by email OR username, ignoring upper/lower case
  const user = await User.findOne({
    $or: [{ email: identifier.trim() }, { username: identifier.trim() }],
  })
    .collation({ locale: 'en', strength: 2 })
    .select('+password'); // password is hidden by default

  // Same vague message for "no such user" and "wrong password"
  if (!user || !(await user.matchPassword(password))) {
    return res.status(401).json({ message: 'Invalid email/username or password' });
  }

  if (user.employmentStatus === EMPLOYMENT_STATUS.INACTIVE) {
    return res.status(403).json({ message: 'This account is inactive' });
  }

  if (user.company) {
    const company = await Company.findById(user.company).select('status isDemo');
    if (!company || company.status !== COMPANY_STATUS.ACTIVE) {
      return res.status(403).json({ message: 'This company is inactive' });
    }
    if (company.isDemo) {
      return res
        .status(403)
        .json({ message: 'Demo accounts are opened with the demo buttons on the login page.' });
    }
  }
  generateToken(res, user._id);

  // toJSON in User.js removes the password from this response
  res.json({ user });
};

// ---------- LOGOUT ----------
export const logout = async (req, res) => {
  res.clearCookie('token', cookieOptions);
  res.json({ message: 'Logged out' });
};

// ---------- GET ME ----------
export const getMe = async (req, res) => {
  const user = await User.findById(req.user._id)
    .populate('company', 'name status domain createdAt isDemo')
    .populate('department', 'name')
    .populate('team', 'name');

  res.json({ user });
};

// ---------- CHANGE PASSWORD ----------
export const changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};

  if (typeof currentPassword !== 'string' || typeof newPassword !== 'string') {
    return res.status(400).json({ message: 'Current and new password are required' });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ message: 'New password must be at least 8 characters' });
  }
  if (newPassword === currentPassword) {
    return res.status(400).json({ message: 'New password must be different from the current one' });
  }

  const user = await User.findById(req.user._id).select('+password');

  if (!(await user.matchPassword(currentPassword))) {
    return res.status(401).json({ message: 'Current password is incorrect' });
  }

  user.password = newPassword; // the pre-save hook hashes it
  user.mustChangePassword = false;
  await user.save();

  generateToken(res, user._id);
  res.json({ message: 'Password changed successfully' });
};

// ------------------------------------------------------------------
// FORGOT PASSWORD   POST /api/auth/forgot-password   (public)
// ------------------------------------------------------------------
const RESET_LINK_MINUTES = 15;
const MAX_RESET_EMAILS_PER_HOUR = 3;
const GENERIC_MESSAGE =
  "If an account exists for that email or username, we've sent a password reset link. It works for 15 minutes. Check your spam folder too.";

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

export const forgotPassword = async (req, res) => {
  const { identifier } = req.body || {};

  if (typeof identifier !== 'string' || !identifier.trim()) {
    return res.status(400).json({ message: 'Enter your email or username.' });
  }

  const user = await User.findOne({
    $or: [{ email: identifier.trim() }, { username: identifier.trim() }],
  }).collation({ locale: 'en', strength: 2 });

  // Whatever happens below, the answer is always the same, so nobody can find out which accounts exist.
  if (user && user.employmentStatus !== EMPLOYMENT_STATUS.INACTIVE) {
    let companyActive = true;
    if (user.company) {
      const company = await Company.findById(user.company).select('status isDemo');
      companyActive = Boolean(company) && company.status === COMPANY_STATUS.ACTIVE && !company.isDemo;
    }

    if (companyActive) {
      // At most 3 emails per account per hour
      const now = Date.now();
      const windowStart = user.resetRequestWindowStart ? user.resetRequestWindowStart.getTime() : 0;
      if (now - windowStart > 60 * 60 * 1000) {
        user.resetRequestWindowStart = new Date(now);
        user.resetRequestCount = 0;
      }

      if ((user.resetRequestCount || 0) < MAX_RESET_EMAILS_PER_HOUR) {
        user.resetRequestCount = (user.resetRequestCount || 0) + 1;

        // Only the hash goes into the database. The real token exists only in the email.
        const token = crypto.randomBytes(32).toString('hex');
        user.passwordResetTokenHash = hashToken(token);
        user.passwordResetExpires = new Date(now + RESET_LINK_MINUTES * 60 * 1000);
        user.passwordResetAttempts = 0;
        await user.save();

        const link = `${process.env.CLIENT_URL}/reset-password?token=${token}`;
        sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          link,
          minutes: RESET_LINK_MINUTES,
        }).catch((error) => console.error('Reset email failed:', error.message));
      }
    }
  }

  res.json({ message: GENERIC_MESSAGE });
};

// ------------------------------------------------------------------
// RESET PASSWORD   POST /api/auth/reset-password   (public, needs the emailed token)
// ------------------------------------------------------------------
const MAX_SAME_PASSWORD_ATTEMPTS = 5;

export const resetPassword = async (req, res) => {
  const { token, newPassword } = req.body || {};
  const INVALID = 'This reset link is invalid or has expired. Please request a new one.';

  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token) || typeof newPassword !== 'string') {
    return res.status(400).json({ message: INVALID });
  }
  if (newPassword.length < 8) {
    return res.status(400).json({ message: 'New password must be at least 8 characters.' });
  }

  // "+password" loads the stored hash, which is hidden by default
  const user = await User.findOne({
    passwordResetTokenHash: hashToken(token),
    passwordResetExpires: { $gt: new Date() },
    employmentStatus: { $ne: EMPLOYMENT_STATUS.INACTIVE },
  }).select('+password');

  if (!user) return res.status(400).json({ message: INVALID });

  // The new password must be different from the current one
  if (await user.matchPassword(newPassword)) {
    user.passwordResetAttempts = (user.passwordResetAttempts || 0) + 1;

    if (user.passwordResetAttempts >= MAX_SAME_PASSWORD_ATTEMPTS) {
      // Too many tries: the link is burned and a new one must be requested
      user.passwordResetTokenHash = undefined;
      user.passwordResetExpires = undefined;
      user.passwordResetAttempts = 0;
      await user.save();
      return res
        .status(400)
        .json({ message: 'Too many attempts, so this link has expired. Please request a new one.' });
    }

    await user.save();
    return res
      .status(400)
      .json({ message: 'Your new password must be different from your current password.' });
  }

  user.password = newPassword; // the pre-save hook hashes it and records passwordChangedAt
  user.mustChangePassword = false;
  user.passwordResetTokenHash = undefined; // the link works only once
  user.passwordResetExpires = undefined;
  user.passwordResetAttempts = 0;
  user.resetRequestCount = 0;
  user.resetRequestWindowStart = undefined;
  user.inviteSentAt = undefined;
  user.inviteExpiresAt = undefined;
  await user.save();

  res.json({ message: 'Your password has been updated. You can log in now.' });
};