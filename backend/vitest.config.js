import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    // Fake settings for the tests only. backend/.env is never read while testing.
    env: {
      NODE_ENV: 'test',
      JWT_SECRET: 'test-secret-only-for-automated-tests',
      JWT_EXPIRES_IN: '1d',
      CLIENT_URL: 'http://localhost:5173',
    },
    fileParallelism: false, // one test file at a time
    testTimeout: 30000,
    hookTimeout: 180000, // the first run downloads MongoDB, so be patient
  },
});