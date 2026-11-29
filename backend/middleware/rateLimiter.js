import rateLimit from 'express-rate-limit';

// Strict limit for anything where someone could guess a password.
export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // the time window: 15 minutes
  limit: 10, // allowed attempts per IP in that window
  skipSuccessfulRequests: true, // successful logins don't count, only failures
  standardHeaders: 'draft-7', // adds RateLimit-* headers so clients can see the limit
  legacyHeaders: false,
  message: { message: 'Too many login attempts. Please try again in 15 minutes.' },
});

// "Forgot password" sends an email, so keep it low: 5 requests per hour per IP.
export const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many reset requests. Please try again later.' },
});

// Setting a new password: only failed attempts count.
export const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many attempts. Please try again in 15 minutes.' },
});

// Generous limit for the whole API, to stop floods of requests.
export const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 1000,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many requests. Please slow down and try again later.' },
});