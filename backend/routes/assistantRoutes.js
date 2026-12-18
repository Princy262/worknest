import express from 'express';
import { chat, getAssistantStatus } from '../controllers/assistantController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/roleMiddleware.js';
import { assistantLimiter } from '../middleware/rateLimiter.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

// Logged in, and not the Platform Owner (who has no company data to ask about)
router.use(protect, authorizeRoles(ROLES.COMPANY_HEAD, ROLES.DEPT_HEAD, ROLES.TEAM_MANAGER, ROLES.EMPLOYEE));

router.get('/status', getAssistantStatus);
router.post('/chat', assistantLimiter, chat);

export default router;