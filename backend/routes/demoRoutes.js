import express from 'express';
import { getDemoStatus, demoLogin } from '../controllers/demoController.js';
import { demoLoginLimiter } from '../middleware/rateLimiter.js';

const router = express.Router();

router.get('/status', getDemoStatus);
router.post('/login', demoLoginLimiter, demoLogin);

export default router;