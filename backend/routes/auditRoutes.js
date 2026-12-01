import express from 'express';
import { getAuditLogs } from '../controllers/auditController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/roleMiddleware.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

// Logged in, and only a Company Head. Nothing here can change the log: it only has a GET.
router.use(protect, authorizeRoles(ROLES.COMPANY_HEAD));

router.get('/', getAuditLogs);

export default router;