import AssistantUsage from '../models/AssistantUsage.js';

const numberFrom = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

const limits = () => ({
  user: numberFrom('NESTO_USER_DAILY_LIMIT', 30),
  demoIp: numberFrom('NESTO_DEMO_IP_DAILY_LIMIT', 6),
  demo: numberFrom('NESTO_DEMO_DAILY_LIMIT', 60),
  global: numberFrom('NESTO_GLOBAL_DAILY_LIMIT', 300),
});

const today = () => new Date().toISOString().slice(0, 10); // the day, in UTC
const expiry = () => new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);

// The counters that apply to one question, each with its limit and what to say when it is full
const countersFor = ({ user, isDemo, ip }) => {
  const day = today();
  const max = limits();
  const list = [
    {
      key: `global:${day}`,
      limit: max.global,
      message: 'Nesto has reached its daily limit for everyone. Please try again tomorrow.',
    },
  ];

  if (isDemo) {
    list.push({
      key: `demo:${day}`,
      limit: max.demo,
      message: 'The demo has used up its Nesto questions for today. Please try again tomorrow.',
    });
    list.push({
      key: `ip:${ip}:${day}`,
      limit: max.demoIp,
      message: `You have used your ${max.demoIp} demo questions for today. Please try again tomorrow.`,
    });
  } else {
    list.push({
      key: `user:${user._id}:${day}`,
      limit: max.user,
      message: `You have used your ${max.user} Nesto questions for today. Please try again tomorrow.`,
    });
  }
  return list;
};

// Adds to (or subtracts from) one counter, creating it on first use
const bump = async (key, by) => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await AssistantUsage.findOneAndUpdate(
        { key },
        { $inc: { count: by }, $setOnInsert: { expiresAt: expiry() } },
        { upsert: true, returnDocument: 'after' }
      );
    } catch (error) {
      // Two people created the same counter at the same moment: try once more
      if (error.code !== 11000 || attempt === 1) throw error;
    }
  }
};

// Counts one question. Returns { ok: true, refund } or { ok: false, message }.
export const takeQuestion = async (asker) => {
  const taken = [];

  for (const counter of countersFor(asker)) {
    const row = await bump(counter.key, 1);
    taken.push(counter.key);

    if (row.count > counter.limit) {
      await Promise.all(taken.map((key) => bump(key, -1))); // give back everything counted so far
      return { ok: false, message: counter.message };
    }
  }

  const refund = () => Promise.all(taken.map((key) => bump(key, -1))).catch(() => {});
  return { ok: true, refund };
};

// How many questions are left, counting the tightest limit that applies
export const remainingQuestions = async (asker) => {
  const counters = countersFor(asker);
  const rows = await AssistantUsage.find({ key: { $in: counters.map((counter) => counter.key) } }).lean();
  const used = new Map(rows.map((row) => [row.key, row.count]));

  return Math.max(0, Math.min(...counters.map((counter) => counter.limit - (used.get(counter.key) || 0))));
};