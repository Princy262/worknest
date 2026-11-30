import jwt from 'jsonwebtoken';
import request from 'supertest';
import app from '../../app.js';

// Logs in with any identifier and password. Returns the "browser" and the raw response.
export const loginWith = async (identifier, password) => {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ identifier, password });
  return { agent, res };
};

// Makes a login token as if it was created "secondsAgo" seconds ago.
export const tokenFor = (user, secondsAgo = 0) =>
  jwt.sign(
    { id: String(user._id), iat: Math.floor(Date.now() / 1000) - secondsAgo },
    process.env.JWT_SECRET,
    { expiresIn: '1d' }
  );

// How a token travels in a request: as the "token" cookie.
export const cookieFor = (token) => [`token=${token}`];