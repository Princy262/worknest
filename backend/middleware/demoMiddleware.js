import User from '../models/User.js';
import { isId } from '../utils/validators.js';

// For things that must never work in the demo (passwords).
export const forbidInDemo = (req, res, next) => {
  if (req.company?.isDemo) {
    return res.status(403).json({ message: 'This is switched off in the demo.' });
  }
  next();
};

// Stops the demo from growing without limit. Real companies are never capped.
export const demoCap = (Model, max, noun) => async (req, res, next) => {
  try {
    if (!req.company?.isDemo) return next();
    const count = await Model.countDocuments({ company: req.user.company });
    if (count >= max) {
      return res.status(403).json({ message: `The demo is full (${max} ${noun}). It resets every day.` });
    }
    next();
  } catch (error) {
    next(error);
  }
};

// Runs whenever a route has ":id" in it. Inside the demo, the four button accounts cannot be changed.
export const guardDemoAnchors = async (req, res, next, id) => {
  try {
    if (!req.company?.isDemo || req.method === 'GET' || !isId(id)) return next();

    const target = await User.findById(id).select('company demoAnchor');
    if (target?.demoAnchor && String(target.company) === String(req.user.company)) {
      return res.status(403).json({ message: 'The four demo accounts are locked. Try the other people.' });
    }
    next();
  } catch (error) {
    next(error);
  }
};