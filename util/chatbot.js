/**
 * CHATBOT UTIL
 * Provider + model được lưu trong Supabase bot_config — admin đổi qua /ai settings
 * Gemini:     gọi HTTP thuần (không SDK)
 * OpenRouter: OpenAI-compatible, fallback tự động khi primary lỗi
 *
 * Config keys trong bot_config:
 *   ai_provider       = 'gemini' | 'openrouter'
 *   ai_gemini_model   = 'gemini-2.0-flash' | 'gemini-1.5-pro' | ...
 *   ai_or_model       = 'google/gemini-2.0-flash-001' | 'mistralai/mistral-7b-instruct' | ...
 *   ai_fallback       = 'true' | 'false'  (có dùng fallback không)
 */

const { supabase } = require('./supabase');

const MAX_HISTORY = 20;
const MAX_TOKENS  = 1024;

const KORA_SYSTEM = `Bạn là Kora — trợ lý AI thân thiện của KoraBot Discord.
Tính cách: vui vẻ, hài hước nhẹ nhàng, thân thiện, đôi khi dùng emoji cho sinh động.
Ngôn ngữ: trả lời bằng ngôn ngữ người dùng đang dùng (tiếng Việt hoặc tiếng Anh).
Bạn có thể trò chuyện về bất cứ điều gì, giúp đỡ, giải đáp thắc mắc.
Giữ câu trả lời ngắn gọn và tự nhiên như đang chat, không quá dài dòng.
Không đề cập rằng bạn là AI của Google hay bất kỳ công ty nào — bạn chỉ là Kora.`;

// Danh sách Gemini models hợp lệ (auto-select)
const GEMINI_MODELS = [
  { id: 'gemini-2.0-flash',         label: 'Gemini 2.0 Flash (mặc định, nhanh + rẻ)' },
  { id: 'gemini-2.0-flash-lite',    label: 'Gemini 2.0 Flash Lite (siêu nhanh, free)' },
  { id: 'gemini-1.5-pro',           label: 'Gemini 1.5 Pro (mạnh hơn, tốn quota)' },
  { id: 'gemini-1.5-flash',         label: 'Gemini 1.5 Flash (cân bằng)' },
];

// Danh sách OpenRouter models gợi ý
const OR_MODELS = [
  { id: 'google/gemini-2.0-flash-001',       label: 'Gemini 2.0 Flash (qua OR)' },
  { id: 'google/gemini-2.5-flash-preview',   label: 'Gemini 2.5 Flash Preview' },
  { id: 'mistralai/mistral-7b-instruct',     label: 'Mistral 7B (free)' },
  { id: 'meta-llama/llama-3.1-8b-instruct',  label: 'Llama 3.1 8B (free)' },
  { id: 'deepseek/deepseek-chat',            label: 'DeepSeek Chat' },
];

// ── Config helpers ────────────────────────────────────────────────────────────

// Cache config để không query DB mỗi tin nhắn
let _configCache = null;
let _cacheTime   = 0;
const CACHE_TTL  = 60_000; // 1 phút

async function getAIConfig() {
  if (_configCache && Date.now() - _cacheTime < CACHE_TTL) return _configCache;

  const { data: rows } = await supabase
    .from('bot_config')
    .select('key, value')
    .in('key', ['ai_provider', 'ai_gemini_model', 'ai_or_model', 'ai_fallback']);

  const cfg = Object.fromEntries((rows ?? []).map((r) => [r.key, r.value]));

  _configCache = {
    provider:     cfg.ai_provider     ?? 'gemini',
    geminiModel:  cfg.ai_gemini_model ?? 'gemini-2.0-flash',
    orModel:      cfg.ai_or_model     ?? 'google/gemini-2.0-flash-001',
    fallback:     cfg.ai_fallback     !== 'false', // default true
  };
  _cacheTime = Date.now();
  return _configCache;
}

async function setAIConfig(updates) {
  const entries = Object.entries(updates).map(([key, value]) => ({ key, value }));
  await supabase
    .from('bot_config')
    .upsert(entries, { onConflict: 'key' });
  _configCache = null; // invalidate cache
}

function invalidateCache() { _configCache = null; }

// ── History helpers ───────────────────────────────────────────────────────────

async function getHistory(key) {
  const { data } = await supabase
    .from('chat_history')
    .select('messages')
    .eq('conversation_key', key)
    .maybeSingle();
  return data?.messages ?? [];
}

async function saveHistory(key, messages) {
  await supabase
    .from('chat_history')
    .upsert(
      { conversation_key: key, messages: messages.slice(-MAX_HISTORY), updated_at: new Date().toISOString() },
      { onConflict: 'conversation_key' }
    );
}

async function clearHistory(key) {
  await supabase.from('chat_history').delete().eq('conversation_key', key);
}

// ── Gemini HTTP ───────────────────────────────────────────────────────────────

async function callGemini(history, userMessage, model) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY not set');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const geminiHistory = history.map((m) => ({
    role:  m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const res = await fetch(url, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      system_instruction: { parts: [{ text: KORA_SYSTEM }] },
      contents: [
        ...geminiHistory,
        { role: 'user', parts: [{ text: userMessage }] },
      ],
      generationConfig: { maxOutputTokens: MAX_TOKENS, temperature: 0.85 },
      safetySettings: [
        { category: 'HARM_CATEGORY_HARASSMENT',        threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_HATE_SPEECH',       threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_MEDIUM_AND_ABOVE' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
      ],
    }),
  });

  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);

  const data  = await res.json();
  const reply = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!reply) throw new Error('Gemini empty response');
  return reply;
}

// ── OpenRouter HTTP ───────────────────────────────────────────────────────────

async function callOpenRouter(history, userMessage, model) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY not set');

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer':  'https://github.com/RageOfFire/KoraBot',
      'X-Title':       'KoraBot',
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: KORA_SYSTEM },
        ...history,
        { role: 'user',   content: userMessage },
      ],
      max_tokens:  MAX_TOKENS,
      temperature: 0.85,
    }),
  });

  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${await res.text()}`);

  const data  = await res.json();
  const reply = data.choices?.[0]?.message?.content;
  if (!reply) throw new Error('OpenRouter empty response');
  return reply;
}

// ── Main chat ─────────────────────────────────────────────────────────────────

async function chat(key, userMessage) {
  const cfg     = await getAIConfig();
  const history = await getHistory(key);
  let reply, usedProvider;

  const primaryCall = cfg.provider === 'openrouter'
    ? () => callOpenRouter(history, userMessage, cfg.orModel)
    : () => callGemini(history, userMessage, cfg.geminiModel);

  const fallbackCall = cfg.provider === 'openrouter'
    ? () => callGemini(history, userMessage, cfg.geminiModel)
    : () => callOpenRouter(history, userMessage, cfg.orModel);

  try {
    reply         = await primaryCall();
    usedProvider  = cfg.provider;
  } catch (primaryErr) {
    console.warn(`[Chatbot] ${cfg.provider} failed: ${primaryErr.message}`);
    if (!cfg.fallback) throw primaryErr;

    const fallbackName = cfg.provider === 'openrouter' ? 'gemini' : 'openrouter';
    try {
      reply        = await fallbackCall();
      usedProvider = `${fallbackName}(fallback)`;
    } catch (fallbackErr) {
      console.error(`[Chatbot] Fallback also failed: ${fallbackErr.message}`);
      throw new Error('Cả hai AI provider đều lỗi!');
    }
  }

  console.log(`[Chatbot] [${usedProvider}] key=${key} len=${reply.length}`);

  await saveHistory(key, [
    ...history,
    { role: 'user',      content: userMessage },
    { role: 'assistant', content: reply },
  ]);

  return reply;
}

module.exports = {
  chat, getHistory, saveHistory, clearHistory,
  getAIConfig, setAIConfig, invalidateCache,
  GEMINI_MODELS, OR_MODELS,
};
