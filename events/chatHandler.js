/**
 * CHAT HANDLER
 * Xử lý chatbot Kora qua 2 kênh:
 *   1. DM trực tiếp với bot
 *   2. Thread được tạo bởi /chat — tự xóa sau 3 ngày không hoạt động
 */

const { ChannelType, EmbedBuilder } = require('discord.js');
const { chat, clearHistory }        = require('../util/chatbot');
const { supabase }                  = require('../util/supabase');

// Thread tự xóa sau 3 ngày không có tin nhắn mới
const THREAD_IDLE_DAYS = 3;
const THREAD_IDLE_MS   = THREAD_IDLE_DAYS * 24 * 60 * 60 * 1000;

// Map<threadId, timeoutId> để reschedule khi có tin nhắn mới
const threadTimers = new Map();

module.exports = {
  name: 'messageCreate',
  async execute(message, client) {
    // Bỏ qua bot
    if (message.author.bot) return;

    const isDM     = message.channel.type === ChannelType.DM;
    const isThread = message.channel.isThread?.();

    // ── Xử lý DM ─────────────────────────────────────────────────────────────
    if (isDM) {
      return handleChat(message, `dm_${message.author.id}`);
    }

    // ── Xử lý Thread do KoraBot tạo ──────────────────────────────────────────
    if (isThread) {
      // Chỉ xử lý thread do bot tạo (check topic)
      const thread = message.channel;
      if (thread.ownerId !== client.user.id) return;

      const key = `thread_${thread.id}`;

      // Reset idle timer
      rescheduleThreadDelete(client, thread, key);

      return handleChat(message, key);
    }
  },
};

// ─── Core chat handler ────────────────────────────────────────────────────────

async function handleChat(message, key) {
  // Typing indicator
  await message.channel.sendTyping().catch(() => {});

  try {
    const reply = await chat(key, message.content);

    // Discord message limit 2000 chars — split nếu dài
    if (reply.length <= 2000) {
      await message.reply(reply);
    } else {
      const chunks = splitMessage(reply, 2000);
      for (const chunk of chunks) {
        await message.channel.send(chunk);
      }
    }
  } catch (err) {
    console.error('[ChatHandler] Error:', err.message);
    await message.reply('❌ Kora đang bận, thử lại sau nhé! 😅').catch(() => {});
  }
}

// ─── Thread idle delete ───────────────────────────────────────────────────────

function rescheduleThreadDelete(client, thread, key) {
  // Clear timer cũ
  const existing = threadTimers.get(thread.id);
  if (existing) clearTimeout(existing);

  // Cập nhật last_activity trong DB
  supabase
    .from('chat_history')
    .update({ updated_at: new Date().toISOString() })
    .eq('conversation_key', key)
    .then(() => {})
    .catch(() => {});

  // Schedule xóa sau 3 ngày
  const timer = setTimeout(async () => {
    try {
      threadTimers.delete(thread.id);

      // Thông báo trước khi xóa
      await thread.send(
        '🗑️ Thread này sẽ bị xóa sau **3 ngày không hoạt động**. Tạm biệt! 👋'
      ).catch(() => {});

      await new Promise((r) => setTimeout(r, 3000));

      // Xóa history trong DB
      await clearHistory(key);

      // Xóa thread
      await thread.delete('Idle for 3 days').catch(() => {});
    } catch (e) {
      console.error('[ChatHandler] Thread delete error:', e.message);
    }
  }, THREAD_IDLE_MS);

  threadTimers.set(thread.id, timer);
}

// Reschedule tất cả thread còn sống khi bot restart
async function rescheduleAllThreadTimers(client) {
  const { data: rows } = await supabase
    .from('chat_history')
    .select('conversation_key, updated_at')
    .like('conversation_key', 'thread_%');

  if (!rows?.length) return;

  console.log(`[Chat] Rescheduling ${rows.length} thread timers...`);

  for (const row of rows) {
    const threadId   = row.conversation_key.replace('thread_', '');
    const lastActive = new Date(row.updated_at).getTime();
    const elapsed    = Date.now() - lastActive;
    const delay      = Math.max(0, THREAD_IDLE_MS - elapsed);

    // Fetch thread
    try {
      const thread = await client.channels.fetch(threadId).catch(() => null);
      if (!thread) {
        // Thread đã bị xóa ngoài bot
        await clearHistory(row.conversation_key);
        continue;
      }

      if (delay === 0) {
        // Đã idle quá 3 ngày → xóa ngay
        await clearHistory(row.conversation_key);
        await thread.delete('Idle for 3 days').catch(() => {});
      } else {
        rescheduleThreadDelete(client, thread, row.conversation_key);
        console.log(`[Chat] Thread ${threadId} idle delete in ${Math.round(delay/3600000)}h`);
      }
    } catch (e) {
      console.error('[Chat] Reschedule error:', e.message);
    }
  }
}

module.exports.rescheduleAllThreadTimers = rescheduleAllThreadTimers;

// ─── Helper ───────────────────────────────────────────────────────────────────

function splitMessage(text, maxLen) {
  const chunks = [];
  while (text.length > 0) {
    chunks.push(text.slice(0, maxLen));
    text = text.slice(maxLen);
  }
  return chunks;
}
