/**
 * TRIVIA GENERATOR
 * Gọi Gemini sinh câu hỏi trắc nghiệm tiếng Việt dạng JSON
 * Fallback sang OpenRouter nếu Gemini lỗi (dùng lại config từ chatbot)
 */

const { getAIConfig } = require('./chatbot');

const TOPICS = [
  'lịch sử Việt Nam',
  'địa lý thế giới',
  'khoa học tự nhiên',
  'toán học',
  'văn học',
  'thể thao',
  'âm nhạc',
  'điện ảnh',
  'công nghệ & IT',
  'động vật học',
  'ẩm thực thế giới',
  'thành ngữ tiếng Việt',
];

function randomTopic() {
  return TOPICS[Math.floor(Math.random() * TOPICS.length)];
}

const PROMPT = (topic) => `Tạo 1 câu hỏi trắc nghiệm tiếng Việt về chủ đề: "${topic}".

Yêu cầu:
- Câu hỏi thú vị, không quá dễ nhưng cũng không quá khó
- 4 đáp án A B C D, chỉ 1 đáp án đúng
- Đáp án đúng đặt ở vị trí random (không luôn là A)
- Trả về JSON thuần, không có markdown hay backtick

Format JSON chính xác:
{
  "question": "Câu hỏi ở đây?",
  "options": ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"],
  "correct": 0,
  "explanation": "Giải thích ngắn tại sao đáp án đúng"
}

correct là index của đáp án đúng trong mảng options (0-3).`;

// ── Gọi Gemini HTTP thuần ─────────────────────────────────────────────────────
async function callGeminiTrivia(topic, model) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY not set');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const res = await fetch(url, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: PROMPT(topic) }] }],
      generationConfig: {
        maxOutputTokens: 512,
        temperature:     0.9,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!res.ok) throw new Error(`Gemini ${res.status}: ${await res.text()}`);

  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Gemini empty response');
  return text;
}

// ── Gọi OpenRouter ────────────────────────────────────────────────────────────
async function callOpenRouterTrivia(topic, model) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY not set');

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'HTTP-Referer':  'https://github.com/RageOfFire/KoraBot',
      'X-Title':       'KoraBot Trivia',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: PROMPT(topic) }],
      max_tokens:  512,
      temperature: 0.9,
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${await res.text()}`);

  const data = await res.json();
  const text = data.choices?.[0]?.message?.content;
  if (!text) throw new Error('OpenRouter empty response');
  return text;
}

// ── Parse + validate JSON ─────────────────────────────────────────────────────
function parseQuestion(raw) {
  // Strip markdown backticks nếu có
  const cleaned = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  const obj     = JSON.parse(cleaned);

  if (
    typeof obj.question !== 'string' ||
    !Array.isArray(obj.options) ||
    obj.options.length !== 4 ||
    typeof obj.correct !== 'number' ||
    obj.correct < 0 || obj.correct > 3
  ) {
    throw new Error('Invalid question format');
  }

  return {
    question:    obj.question.trim(),
    options:     obj.options.map((o) => String(o).trim()),
    correct:     obj.correct,
    explanation: obj.explanation?.trim() ?? '',
  };
}

// ── Main export ───────────────────────────────────────────────────────────────
async function generateQuestion(customTopic = null) {
  const cfg   = await getAIConfig();
  const topic = customTopic ?? randomTopic();

  let raw;
  try {
    if (cfg.provider === 'openrouter') {
      raw = await callOpenRouterTrivia(topic, cfg.orModel);
    } else {
      raw = await callGeminiTrivia(topic, cfg.geminiModel);
    }
  } catch (primaryErr) {
    console.warn(`[Trivia] Primary failed: ${primaryErr.message}, trying fallback...`);
    if (!cfg.fallback) throw primaryErr;
    try {
      if (cfg.provider === 'openrouter') {
        raw = await callGeminiTrivia(topic, cfg.geminiModel);
      } else {
        raw = await callOpenRouterTrivia(topic, cfg.orModel);
      }
    } catch (fallbackErr) {
      throw new Error('Cả 2 AI provider đều lỗi khi sinh câu hỏi');
    }
  }

  const question = parseQuestion(raw);
  return { ...question, topic };
}

module.exports = { generateQuestion, TOPICS, randomTopic };
