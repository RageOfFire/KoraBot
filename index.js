require('dotenv').config();

// Khởi tạo Firebase sớm để báo lỗi cấu hình rõ ràng thay vì lỗi khó hiểu về sau
try {
  const firestore = require('./util/firestore');
  firestore.init();
  console.log(`[DB] Firebase đã khởi tạo (project: ${firestore.projectId() ?? 'ADC'})`);
} catch (err) {
  console.error('[DB] ❌ Không khởi tạo được Firebase:', err.message);
  process.exit(1);
}

const { Client, GatewayIntentBits, Collection } = require('discord.js');
const fs   = require('fs');
const path = require('path');

// Tăng limit vì có nhiều event handlers (combat, duel, boss, guild, dungeon, chat...)
require('events').EventEmitter.defaultMaxListeners = 25;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,   // đọc nội dung message (cần bật Privileged Intent)
    GatewayIntentBits.DirectMessages,   // nhận DM
    GatewayIntentBits.DirectMessageTyping,
  ],
});

// ── Load Slash Commands ───────────────────────────────────────────────────────
client.commands = new Collection();

function loadCommandsFromDir(dir) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      loadCommandsFromDir(fullPath); // Recursive — load sub-folders (rpg/, etc.)
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      const command = require(fullPath);
      if (command?.data && command?.execute) {
        client.commands.set(command.data.name, command);
        console.log(`[CMD] Loaded: /${command.data.name}`);
      }
    }
  }
}

loadCommandsFromDir(path.join(__dirname, 'slashcommands'));

// ── Load Events ───────────────────────────────────────────────────────────────
const eventsPath = path.join(__dirname, 'events');
if (fs.existsSync(eventsPath)) {
  const eventFiles = fs.readdirSync(eventsPath).filter((f) => f.endsWith('.js'));
  for (const file of eventFiles) {
    const event = require(path.join(eventsPath, file));
    // Bỏ qua event kiểu cũ (run(bot, ...)) — chỉ load event có execute()
    if (typeof event.execute !== 'function') {
      console.log(`[EVENT] Skipped legacy event: ${file}`);
      continue;
    }
    if (event.once) {
      client.once(event.name, (...args) => event.execute(...args));
    } else {
      client.on(event.name, (...args) => event.execute(...args, client));
    }
    console.log(`[EVENT] Loaded: ${event.name} (${file})`);
  }
}

// ── interactionCreate — Slash Commands ───────────────────────────────────────
client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  const command = client.commands.get(interaction.commandName);
  if (!command) return;

  try {
    await command.execute(interaction);
  } catch (err) {
    // Suppress lỗi 10062 (Unknown interaction) — không log spam
    if (err.code === 10062) {
      console.warn(`[WARN] /${interaction.commandName} interaction expired mid-execution`);
      return;
    }
    console.error(`[ERROR] /${interaction.commandName}:`, err);
    const msg = { content: '❌ Có lỗi xảy ra khi chạy lệnh này!', ephemeral: true };
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(msg).catch(() => {});
    } else {
      await interaction.reply(msg).catch(() => {});
    }
  }
});

// ── Ready ─────────────────────────────────────────────────────────────────────
client.once('ready', async () => {
  console.log(`\n✅ KoraBot RPG online as ${client.user.tag}`);
  console.log(`   Loaded ${client.commands.size} commands\n`);
  client.user.setActivity('🗺️ /fight để phiêu lưu!', { type: 0 });

  // Chạy tất cả reschedule tasks async — KHÔNG await để không block event loop
  // Bot sẵn sàng nhận interactions ngay, tasks chạy nền
  setImmediate(async () => {
    try {
      const health = await require('./util/firestore').ping();
      if (health.ok) console.log('[DB] ✅ Firestore sẵn sàng');
      else console.error(`[DB] ❌ Không kết nối được Firestore: ${health.error}\n     → Đã tạo Firestore Database (Native mode) trong Firebase Console chưa?`);

      // Cầu nối Minecraft: DM người chơi khi đơn Crystal xong/hoàn tiền + mở API cho plugin
      const exchange = require('./util/exchange');
      exchange.setNotifier(async (userId, text) => { const u = await client.users.fetch(userId); await u.send(text); });
      exchange.startSweeper();
      require('./util/mcBridge').start();

      const { rescheduleAllJobs }       = require('./util/exploreManager');
      const { startAutoSpawn, rescheduleBossExpiry } = require('./util/bossManager');
      const { rescheduleGuildBuffs }    = require('./util/guildManager');
      const { rescheduleAllThreadTimers } = require('./events/chatHandler');

      await rescheduleAllJobs(client);
      await startAutoSpawn(client);
      await rescheduleBossExpiry(client);
      await rescheduleGuildBuffs();
      await rescheduleAllThreadTimers(client);

      console.log('[Ready] All background tasks rescheduled.');
    } catch (err) {
      console.error('[Ready] Background task error:', err.message);
    }
  });
});

client.login(process.env.DISCORD_TOKEN);
