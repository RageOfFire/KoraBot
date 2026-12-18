/**
 * TRIVIA GENERATOR
 * Dùng chung provider/model + fallback như AI chat (util/chatbot.js)
 */

const { chat } = require('./chatbot');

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
- Chỉ trả về JSON (không thêm bất kỳ chữ nào khác)

Format JSON chính xác:
{
  "question": "Câu hỏi ở đây?",
  "options": ["Đáp án A", "Đáp án B", "Đáp án C", "Đáp án D"],
  "correct": 0,
  "explanation": "Giải thích ngắn tại sao đáp án đúng"
}

correct là index của đáp án đúng trong mảng options (0-3).`;

function parseQuestion(raw) {
  const cleaned = String(raw ?? '')
    .replace(/```json\n?/g, '')
    .replace(/```\n?/g, '')
    .trim();

  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Invalid question format (no JSON object)');
  }

  const jsonText = cleaned.slice(start, end + 1);
  const obj = JSON.parse(jsonText);

  if (
    typeof obj.question !== 'string' ||
    !Array.isArray(obj.options) ||
    obj.options.length !== 4 ||
    typeof obj.correct !== 'number' ||
    obj.correct < 0 ||
    obj.correct > 3
  ) {
    throw new Error('Invalid question format');
  }

  return {
    question: obj.question.trim(),
    options: obj.options.map((o) => String(o).trim()),
    correct: obj.correct,
    explanation: obj.explanation?.trim() ?? '',
  };
}

async function generateQuestion(customTopic = null) {
  const topic = customTopic ?? randomTopic();

  const key = `trivia:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  const raw = await chat(key, PROMPT(topic));

  const question = parseQuestion(raw);
  return { ...question, topic };
}

module.exports = { generateQuestion, TOPICS, randomTopic };
