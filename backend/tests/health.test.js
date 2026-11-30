import request from 'supertest';
import { describe, expect, test } from 'vitest';
import app from '../app.js';

describe('basic server behavior', () => {
  test('the health check answers', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('WorkNest API is running');
  });

  test('an unknown /api address answers with JSON and 404', async () => {
    const res = await request(app).get('/api/nothing-here');
    expect(res.status).toBe(404);
    expect(res.body.message).toContain('Route not found');
  });

  test.each(['/api/auth/me', '/api/users', '/api/departments', '/api/teams', '/api/platform/companies'])(
    'GET %s without logging in is refused',
    async (path) => {
      const res = await request(app).get(path);
      expect(res.status).toBe(401);
    }
  );
});