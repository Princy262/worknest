// The free model service Nesto uses: Google's Gemini API, through its OpenAI-style endpoint.
export const llmSettings = () => ({
  apiKey: process.env.NESTO_API_KEY || '',
  model: process.env.NESTO_MODEL || 'gemini-3-flash-preview',
});

export const isLlmConfigured = () => Boolean(llmSettings().apiKey);