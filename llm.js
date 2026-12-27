const KEY = process.env.GROQ_API_KEY;
const MODEL = process.env.LLM_MODEL || 'openai/gpt-oss-20b';

export let retryAt = 0; // set when Groq says to slow down

export async function llm(system, user, timeout = 4000, maxTokens = 600) {
  if (!KEY) return null;
  try {
    const res = await fetch(process.env.LLM_URL || 'https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST', signal: AbortSignal.timeout(timeout),
      headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_completion_tokens: maxTokens,
        ...(MODEL.includes('gpt-oss') && { reasoning_effort: 'low' }),
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }] })
    });
    if (!res.ok) {
      if (res.status === 429) retryAt = Date.now() + (Number(res.headers.get('retry-after')) || 30) * 1000;
      console.warn('LLM error', res.status, (await res.text()).slice(0, 300)); // says which limit was hit
      return null;
    }
    return (await res.json()).choices[0].message.content?.trim() || null;
  } catch (e) { console.warn('LLM failed', e.name); return null; }
}
