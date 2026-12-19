import rateLimit from 'express-rate-limit';

// The automated tests send hundreds of requests, so the limits are switched off while testing.
const skip = () => process.env.NODE_ENV === 'test';

// Strict limit for anything where someone could guess a password.
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // the time window: 15 minutes
  limit: 10, // allowed attempts per IP in that window
  skipSuccessfulRequests: true, // successful logins don't count, only failures
  skip,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many login attempts. Please try again in 15 minutes.' },
});

// "Forgot password" sends an email, so keep it low: 5 requests per hour per IP.
export const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  skip,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many reset requests. Please try again later.' },
});

// Setting a new password: only failed attempts count.
export const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  skip,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please try again in 15 minutes.' },
});

// Generous limit for the whole API, to stop floods of requests.
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  skip,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many requests. Please slow down and try again later.' },
});

// The demo buttons: 30 per hour per visitor address.
export const demoLoginLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  skip,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many demo logins from this address. Please try again later.' },
});

// Nesto: at most 10 questions a minute from one address.
export const assistantLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  skip,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'You are asking too fast. Please wait a moment.' },
});
// Invitations send email, so cap them: 30 an hour per address.
// Only requests that really send an invitation count.
export const inviteLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 30,
  skip: (req) => skip() || !(req.body?.invite === true || req.originalUrl.includes('/resend-invite')),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many invitations. Please try again later.' },
});