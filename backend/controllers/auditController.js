import AuditLog from '../models/AuditLog.js';
import { AUDIT_ACTIONS, AUDIT_TARGET_TYPES } from '../utils/constants.js';
import { isId } from '../utils/validators.js';

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// "2026-11-14" -> the start or the end of that day (UTC). Anything else gives null.
const dayBoundary = (value, end) => {
  if (typeof value !== 'string' || !DAY.test(value)) return null;
  const date = new Date(`${value}T${end ? '23:59:59.999' : '00:00:00.000'}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
};

// GET /api/audit   (Company Head only)
export const getAuditLogs = async (req, res) => {
  const { action, targetType, actor, target, search, from, to } = req.query;
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 25, 1), 100);

  const filters = []; // every item here narrows the result further

  if (action !== undefined) {
    if (!Object.values(AUDIT_ACTIONS).includes(action)) return res.status(400).json({ message: 'Invalid action' });
    filters.push({ action });
  }
  if (targetType !== undefined) {
    if (!Object.values(AUDIT_TARGET_TYPES).includes(targetType)) {
      return res.status(400).json({ message: 'Invalid targetType' });
    }
    filters.push({ targetType });
  }
  if (actor !== undefined) {
    if (!isId(actor)) return res.status(400).json({ message: 'Invalid actor' });
    filters.push({ actor });
  }
  if (target !== undefined) {
    if (!isId(target)) return res.status(400).json({ message: 'Invalid target' });
    filters.push({ target });
  }
  if (search !== undefined) {
    if (typeof search !== 'string') return res.status(400).json({ message: 'Invalid search' });
    if (search.trim()) {
      const pattern = new RegExp(escapeRegex(search.trim()), 'i');
      filters.push({ $or: [{ actorName: pattern }, { targetName: pattern }] });
    }
  }
  if (from !== undefined) {
    const start = dayBoundary(from, false);
    if (!start) return res.status(400).json({ message: 'from must be a date like 2026-11-14' });
    filters.push({ createdAt: { $gte: start } });
  }
  if (to !== undefined) {
    const end = dayBoundary(to, true);
    if (!end) return res.status(400).json({ message: 'to must be a date like 2026-11-14' });
    filters.push({ createdAt: { $lte: end } });
  }

  // $and means the company condition ALWAYS applies, and the filters can only narrow it
  const query = { $and: [{ company: req.user.company }, ...filters] };

  const total = await AuditLog.countDocuments(query);
  const logs = await AuditLog.find(query)
    .sort({ createdAt: -1, _id: -1 })
    .skip((page - 1) * limit)
    .limit(limit)
    .lean();

  res.json({ logs, page, limit, total, totalPages: Math.ceil(total / limit) });
};