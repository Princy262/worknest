import express from 'express';
import {
  createUser,
  getUsers,
  getUserById,
  updateUser,
  updateMyProfile,
  deactivateUser,
  resetUserPassword,
  resendInvite,
} from '../controllers/userController.js';
import { changePosition, getPositionHistory } from '../controllers/positionController.js';
import { protect } from '../middleware/authMiddleware.js';
import { authorizeRoles } from '../middleware/roleMiddleware.js';
import { forbidInDemo, demoCap, guardDemoAnchors } from '../middleware/demoMiddleware.js';
import { inviteLimiter } from '../middleware/rateLimiter.js';
import { DEMO_LIMITS } from '../utils/demoService.js';
import User from '../models/User.js';
import { ROLES } from '../utils/constants.js';

const router = express.Router();

const { COMPANY_HEAD, DEPT_HEAD, TEAM_MANAGER, EMPLOYEE } = ROLES;
const managers = authorizeRoles(COMPANY_HEAD, DEPT_HEAD, TEAM_MANAGER);
const heads = authorizeRoles(COMPANY_HEAD, DEPT_HEAD);

// Everything here needs login, and the Platform Owner is kept out of employee data.
router.use(protect, authorizeRoles(COMPANY_HEAD, DEPT_HEAD, TEAM_MANAGER, EMPLOYEE));

// In the demo, the four accounts that the demo buttons open cannot be changed
router.param('id', guardDemoAnchors);

router
  .route('/')
  .get(managers, getUsers)
  .post(managers, inviteLimiter, demoCap(User, DEMO_LIMITS.users, 'people'), createUser);

// '/me' MUST come before '/:id', or Express would treat 'me' as an id
router.put('/me', updateMyProfile);

router.post('/:id/reset-password', managers, forbidInDemo, resetUserPassword);
router.post('/:id/resend-invite', managers, forbidInDemo, inviteLimiter, resendInvite);
router.put('/:id/position', heads, changePosition);
router.get('/:id/history', getPositionHistory);

router
  .route('/:id')
  .get(getUserById)
  .put(managers, updateUser)
  .delete(managers, deactivateUser);

export default router;