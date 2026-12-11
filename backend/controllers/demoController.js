import User from '../models/User.js';
import generateToken from '../utils/generateToken.js';
import { COMPANY_STATUS, EMPLOYMENT_STATUS } from '../utils/constants.js';
import { DEMO_ROLES, ensureDemo, isDemoEnabled } from '../utils/demoService.js';

// GET /api/demo/status   (public) tells the login page whether to show the demo buttons
export const getDemoStatus = (req, res) => {
  const enabled = isDemoEnabled();
  res.json({ enabled, roles: enabled ? DEMO_ROLES : [] });
};

// POST /api/demo/login   (public) opens one of the demo accounts, with no password
export const demoLogin = async (req, res) => {
  if (!isDemoEnabled()) return res.status(404).json({ message: 'The demo is not available.' });

  const { role } = req.body || {};
  if (typeof role !== 'string' || !DEMO_ROLES.includes(role)) {
    return res.status(400).json({ message: `Choose a demo role: ${DEMO_ROLES.join(', ')}` });
  }

  const company = await ensureDemo(); // creates, repairs or resets the demo first if needed
  if (company.status !== COMPANY_STATUS.ACTIVE) {
    return res.status(503).json({ message: 'The demo is switched off right now.' });
  }

  const user = await User.findOne({
    company: company._id,
    demoAnchor: role,
    employmentStatus: EMPLOYMENT_STATUS.ACTIVE,
  });
  if (!user) return res.status(503).json({ message: 'The demo is not ready. Please try again in a moment.' });

  generateToken(res, user._id);
  res.json({ user });
};