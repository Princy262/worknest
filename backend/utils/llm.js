import { llmSettings } from './llmConfig.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const RETRY_STATUSES = [429, 500, 502, 503, 504];

// Our tool definitions -> the OpenAI "function" format.
// additionalProperties is dropped (some services reject it, and the server checks unknown options anyway).
// A tool with no options gets no "parameters" at all.
export const toOpenAiTools = (tools) =>
  tools.map(({ name, description, input_schema: schema }) => {
    const definition = { name, description };
    if (schema?.properties && Object.keys(schema.properties).length > 0) {
      definition.parameters = {
        type: 'object',
        properties: schema.properties,
        ...(schema.required?.length ? { required: schema.required } : {}),
      };
    }
    return { type: 'function', function: definition };
  });

// Our conversation -> OpenAI-style messages.
export const toOpenAiMessages = (system, messages) => {
  const result = [{ role: 'system', content: system }];
  const toolNames = new Map(); // lookup id -> tool name, so each result can say which tool it answers

  for (const message of messages) {
    if (typeof message.content === 'string') {
      result.push({ role: message.role, content: message.content });
      continue;
    }

    if (message.role === 'assistant') {
      const text = message.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('\n');

      const calls = message.content
        .filter((block) => block.type === 'tool_use')
        .map((block) => {
          toolNames.set(block.id, block.name);
          return {
            id: block.id,
            type: 'function',
            function: { name: block.name, arguments: JSON.stringify(block.input ?? {}) },
            // Gemini 3 hands back a "thought signature" with each lookup and wants it returned
            ...(block.extra_content ? { extra_content: block.extra_content } : {}),
          };
        });

      const entry = { role: 'assistant', content: text || (calls.length > 0 ? null : '') };
      if (calls.length > 0) entry.tool_calls = calls;
      result.push(entry);
      continue;
    }

    // A user turn made of lookup results: one "tool" message per result.
    // The tool name is included because Gemini's endpoint wants it.
    for (const block of message.content) {
      if (block.type !== 'tool_result') continue;
      result.push({
        role: 'tool',
        tool_call_id: block.tool_use_id,
        name: toolNames.get(block.tool_use_id) ?? 'tool',
        content: String(block.content),
      });
    }
  }

  return result;
};

const textOf = (content) => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
  return '';
};

// An OpenAI-style answer -> the format the rest of Nesto uses.
export const fromOpenAiResponse = (data) => {
  const choice = data?.choices?.[0];
  const message = choice?.message;
  if (!message) throw new Error('The model service sent an answer in a format Nesto does not understand.');

  const content = [];
  const text = textOf(message.content).trim();
  if (text) content.push({ type: 'text', text });

  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  calls.forEach((call, index) => {
    let input;
    try {
      input = JSON.parse(call.function?.arguments || '{}');
    } catch {
      input = null;
    }
    // Arguments that are not a JSON object become a marker that the tool layer refuses
    if (input === null || typeof input !== 'object' || Array.isArray(input)) input = { __badArguments: true };

    content.push({
      type: 'tool_use',
      id: call.id || `call_${index}`,
      name: call.function?.name,
      input,
      ...(call.extra_content ? { extra_content: call.extra_content } : {}),
    });
  });

  let stopReason = 'end_turn';
  if (calls.length > 0) stopReason = 'tool_use';
  else if (choice.finish_reason === 'content_filter') stopReason = 'refusal';

  return { stop_reason: stopReason, content };
};

// Sends one request. No temperature or top_p is sent: newer models prefer their own defaults.
const sendOnce = async ({ system, tools, messages }) => {
  const { apiKey, model } = llmSettings();

  const body = { model, messages: toOpenAiMessages(system, messages), max_tokens: 4096 };
  if (tools.length > 0) {
    body.tools = toOpenAiTools(tools);
    body.tool_choice = 'auto';
  }

  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });

  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw Object.assign(new Error(`The model service answered ${response.status}: ${detail}`), {
      status: response.status,
    });
  }
  return fromOpenAiResponse(await response.json());
};

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const retryDelay = () => {
  const value = Number(process.env.NESTO_RETRY_DELAY_MS);
  return Number.isFinite(value) && value >= 0 ? value : 1500;
};

// The one function the rest of Nesto calls.
export const callModel = async (request) => {
  try {
    return await sendOnce(request);
  } catch (error) {
    if (!RETRY_STATUSES.includes(error.status)) throw error;
    await pause(retryDelay()); // free services are often busy for a moment: try once more
    return sendOnce(request);
  }
};