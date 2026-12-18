import Company from '../models/Company.js';
import { runAssistant, sanitizeMessages } from '../utils/assistant.js';
import { remainingQuestions, takeQuestion } from '../utils/assistantLimits.js';
import { isLlmConfigured } from '../utils/llmConfig.js';

// Nesto is off unless it is switched on AND has an API key
export const isAssistantEnabled = () => process.env.NESTO_ENABLED === 'true' && isLlmConfigured();

const askerOf = (req) => ({ user: req.user, isDemo: Boolean(req.company?.isDemo), ip: req.ip });

// GET /api/assistant/status   tells the app whether to show Nesto, and how many questions are left
export const getAssistantStatus = async (req, res) => {
  if (!isAssistantEnabled()) return res.json({ enabled: false });
  res.json({ enabled: true, remaining: await remainingQuestions(askerOf(req)) });
};

// POST /api/assistant/chat   body: { messages: [{ role, content }, ...] }
export const chat = async (req, res) => {
  if (!isAssistantEnabled()) return res.status(404).json({ message: 'Nesto is not available.' });

  const { messages, error } = sanitizeMessages(req.body?.messages);
  if (error) return res.status(400).json({ message: error });

  const asker = askerOf(req);
  const taken = await takeQuestion(asker);
  if (!taken.ok) return res.status(429).json({ message: taken.message });

  let result;
  try {
    const company = await Company.findById(req.user.company).select('name').lean();
    result = await runAssistant({ user: req.user, companyName: company?.name || 'your company', messages });
  } catch (failure) {
    await taken.refund(); // the question did not get answered, so it does not count
    console.error('Nesto failed:', failure.message);

    if (failure.status === 429 || failure.status === 503) {
      return res.status(503).json({
        message: 'Nesto is busy right now (the free model service has reached a limit). Please try again in a minute.',
      });
    }
    return res.status(502).json({ message: 'Nesto could not answer right now. Please try again in a moment.' });
  }

  res.json({ answer: result.answer, remaining: await remainingQuestions(asker) });
};