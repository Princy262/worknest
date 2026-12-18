import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { callModel, fromOpenAiResponse, toOpenAiMessages, toOpenAiTools } from '../utils/llm.js';
import { isLlmConfigured, llmSettings } from '../utils/llmConfig.js';
import { runTool } from '../utils/assistantTools.js';

const NAMES = ['NESTO_API_KEY', 'NESTO_MODEL', 'NESTO_RETRY_DELAY_MS'];
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';

const fetchMock = vi.fn();
const reply = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});
const answer = (message, finish = 'stop') => ({ choices: [{ message, finish_reason: finish }] });
const REQUEST = { system: 'You are Nesto.', tools: [], messages: [{ role: 'user', content: 'Hi' }] };
const sentBody = (call = 0) => JSON.parse(fetchMock.mock.calls[call][1].body);

beforeEach(() => {
  for (const name of NAMES) delete process.env[name];
  process.env.NESTO_API_KEY = 'secret-key';
  process.env.NESTO_RETRY_DELAY_MS = '0';
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of NAMES) delete process.env[name];
});

// ----------------------------------------------------------------------------------
describe('the settings', () => {
  test('nothing is configured without a key', () => {
    delete process.env.NESTO_API_KEY;
    expect(isLlmConfigured()).toBe(false);
  });

  test('a key switches it on, and the model has a default', () => {
    expect(isLlmConfigured()).toBe(true);
    expect(llmSettings()).toEqual({ apiKey: 'secret-key', model: 'gemini-3-flash-preview' });
  });

  test('the model can be chosen', () => {
    process.env.NESTO_MODEL = 'another-model';
    expect(llmSettings().model).toBe('another-model');
  });
});

// ----------------------------------------------------------------------------------
describe('turning tool definitions into the OpenAI format', () => {
  test('options, enums and required fields are kept, additionalProperties is dropped', () => {
    const tools = [
      { name: 'overview', description: 'Counts', input_schema: { type: 'object', properties: {}, additionalProperties: false } },
      {
        name: 'search_people',
        description: 'Find people',
        input_schema: {
          type: 'object',
          properties: { role: { type: 'string', enum: ['A', 'B'] }, limit: { type: 'integer', description: 'How many' } },
          additionalProperties: false,
          required: ['role'],
        },
      },
    ];

    expect(toOpenAiTools(tools)).toEqual([
      { type: 'function', function: { name: 'overview', description: 'Counts' } },
      {
        type: 'function',
        function: {
          name: 'search_people',
          description: 'Find people',
          parameters: {
            type: 'object',
            properties: { role: { type: 'string', enum: ['A', 'B'] }, limit: { type: 'integer', description: 'How many' } },
            required: ['role'],
          },
        },
      },
    ]);
  });
});

// ----------------------------------------------------------------------------------
describe('turning the conversation into OpenAI messages', () => {
  test('plain questions and answers', () => {
    expect(
      toOpenAiMessages('SYSTEM', [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello' },
        { role: 'user', content: 'Who is on my team?' },
      ])
    ).toEqual([
      { role: 'system', content: 'SYSTEM' },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello' },
      { role: 'user', content: 'Who is on my team?' },
    ]);
  });

  test('lookups and their results, with the signature kept', () => {
    const messages = [
      { role: 'user', content: 'Hi' },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Let me check.' },
          { type: 'tool_use', id: 't1', name: 'overview', input: {}, extra_content: { google: { thought_signature: 'abc' } } },
          { type: 'tool_use', id: 't2', name: 'list_teams', input: { a: 1 } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 't1', content: '{"ok":1}' },
          { type: 'tool_result', tool_use_id: 't2', content: '{"ok":2}' },
        ],
      },
    ];

    expect(toOpenAiMessages('SYSTEM', messages)).toEqual([
      { role: 'system', content: 'SYSTEM' },
      { role: 'user', content: 'Hi' },
      {
        role: 'assistant',
        content: 'Let me check.',
        tool_calls: [
          {
            id: 't1',
            type: 'function',
            function: { name: 'overview', arguments: '{}' },
            extra_content: { google: { thought_signature: 'abc' } },
          },
          { id: 't2', type: 'function', function: { name: 'list_teams', arguments: '{"a":1}' } },
        ],
      },
      { role: 'tool', tool_call_id: 't1', name: 'overview', content: '{"ok":1}' },
      { role: 'tool', tool_call_id: 't2', name: 'list_teams', content: '{"ok":2}' },
    ]);
  });

  test('a turn with only lookups has no text', () => {
    const messages = toOpenAiMessages('S', [
      { role: 'user', content: 'q' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: 'overview', input: {} }] },
    ]);
    const assistant = messages[2]; // [0] is the system message, [1] is the user's question
    expect(assistant.role).toBe('assistant');
    expect(assistant.content).toBeNull();
    expect(assistant.tool_calls).toHaveLength(1);
  });
});

// ----------------------------------------------------------------------------------
describe('turning an OpenAI answer into the format Nesto uses', () => {
  test('a plain answer', () => {
    expect(fromOpenAiResponse(answer({ content: '  Three people.  ' }))).toEqual({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'Three people.' }],
    });
  });

  test('an answer made of text parts', () => {
    const result = fromOpenAiResponse(answer({ content: [{ type: 'text', text: 'One ' }, { type: 'text', text: 'two' }] }));
    expect(result.content).toEqual([{ type: 'text', text: 'One two' }]);
  });

  test('lookups, with the signature kept and a made-up id when the service sends none', () => {
    const result = fromOpenAiResponse(
      answer(
        {
          content: null,
          tool_calls: [
            {
              id: 'abc',
              type: 'function',
              function: { name: 'search_people', arguments: '{"role":"EMPLOYEE"}' },
              extra_content: { google: { thought_signature: 'sig' } },
            },
            { id: '', type: 'function', function: { name: 'overview', arguments: '' } },
          ],
        },
        'tool_calls'
      )
    );

    expect(result.stop_reason).toBe('tool_use');
    expect(result.content).toEqual([
      {
        type: 'tool_use',
        id: 'abc',
        name: 'search_people',
        input: { role: 'EMPLOYEE' },
        extra_content: { google: { thought_signature: 'sig' } },
      },
      { type: 'tool_use', id: 'call_1', name: 'overview', input: {} },
    ]);
  });

  test.each([
    ['broken JSON', '{not json'],
    ['JSON that is not an object', '"everyone"'],
    ['a list', '[1,2]'],
    ['null', 'null'],
  ])('lookup arguments that are %s are marked, and the tool layer refuses them', async (label, args) => {
    const { content } = fromOpenAiResponse(
      answer({ tool_calls: [{ id: 'x', function: { name: 'search_people', arguments: args } }] })
    );
    expect(content[0].input).toEqual({ __badArguments: true });

    const result = await runTool('search_people', content[0].input, { role: 'COMPANY_HEAD' });
    expect(result.error).toContain('Unknown option');
  });

  test('a blocked answer counts as a refusal', () => {
    expect(fromOpenAiResponse(answer({ content: null }, 'content_filter')).stop_reason).toBe('refusal');
  });

  test.each([[undefined], [{}], [{ choices: [] }], [{ choices: [{}] }]])('an answer in a strange shape throws (%j)', (data) => {
    expect(() => fromOpenAiResponse(data)).toThrow('format');
  });
});

// ----------------------------------------------------------------------------------
describe('calling the model service', () => {
  test('sends the request to the right address, with the key and only the basic settings', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, answer({ content: 'Hi there' })));
    const tools = [{ name: 'overview', description: 'Counts', input_schema: { type: 'object', properties: {} } }];

    const result = await callModel({ ...REQUEST, tools });

    expect(result).toEqual({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Hi there' }] });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(ENDPOINT);
    expect(options.method).toBe('POST');
    expect(options.headers.authorization).toBe('Bearer secret-key');

    const body = sentBody();
    expect(body.model).toBe('gemini-3-flash-preview');
    expect(body.messages[0]).toEqual({ role: 'system', content: 'You are Nesto.' });
    expect(body.tools).toHaveLength(1);
    expect(body.tool_choice).toBe('auto');
    for (const setting of ['temperature', 'top_p', 'top_k']) expect(body).not.toHaveProperty(setting);
  });

  test('no tools means no tool settings', async () => {
    fetchMock.mockResolvedValueOnce(reply(200, answer({ content: 'ok' })));
    await callModel(REQUEST);
    expect(sentBody()).not.toHaveProperty('tools');
    expect(sentBody()).not.toHaveProperty('tool_choice');
  });

  test('one busy answer is retried, and the second try is used', async () => {
    fetchMock.mockResolvedValueOnce(reply(503, 'overloaded')).mockResolvedValueOnce(reply(200, answer({ content: 'ok' })));
    const result = await callModel(REQUEST);
    expect(result.content[0].text).toBe('ok');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('two busy answers in a row give up, and the error carries the status', async () => {
    fetchMock.mockResolvedValue(reply(429, 'slow down'));
    await expect(callModel(REQUEST)).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test.each([400, 401, 403, 404])('a %i answer is not retried', async (status) => {
    fetchMock.mockResolvedValue(reply(status, 'nope'));
    await expect(callModel(REQUEST)).rejects.toMatchObject({ status });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});