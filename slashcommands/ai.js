const {
  SlashCommandBuilder, EmbedBuilder, PermissionFlagsBits,
  ActionRowBuilder, StringSelectMenuBuilder,
  ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle,
} = require('discord.js');
const {
  getAIConfig, setAIConfig,
  GEMINI_MODELS, OR_MODELS,
} = require('../util/chatbot');

// Gemini model suggestions (hiện trong placeholder)
const GEMINI_SUGGESTIONS = GEMINI_MODELS.map((m) => m.id).join(' · ');
const OR_SUGGESTIONS     = OR_MODELS.map((m) => m.id).join(' · ');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('ai')
    .setDescription('⚙️ [Admin] Cài đặt AI cho Kora chatbot')
    .addSubcommand((s) =>
      s.setName('settings').setDescription('⚙️ Xem và thay đổi cài đặt AI')
    ),

  async execute(interaction) {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: '❌ Chỉ Admin mới dùng được lệnh này!', ephemeral: true });
    }

    // Defer NGAY trước mọi async call
    await interaction.deferReply({ ephemeral: true });

    const cfg = await getAIConfig();
    await interaction.editReply({
      embeds:     [buildStatusEmbed(cfg)],
      components: buildSettingsComponents(cfg),
    });

    const msg       = await interaction.fetchReply();
    const collector = msg.createMessageComponentCollector({ time: 180_000 });

    collector.on('collect', async (i) => {
      if (i.user.id !== interaction.user.id) {
        return i.reply({ content: '❌ Chỉ người mở settings mới tương tác được!', ephemeral: true });
      }

      const freshCfg = await getAIConfig();

      // ── Dropdown chọn provider ───────────────────────────────────────────
      if (i.customId === 'ai_provider') {
        await i.deferUpdate();
        await setAIConfig({ ai_provider: i.values[0] });
        const updated = await getAIConfig();
        return interaction.editReply({
          embeds:     [buildStatusEmbed(updated)],
          components: buildSettingsComponents(updated),
        });
      }

      // ── Nút nhập Gemini model → mở Modal ────────────────────────────────
      if (i.customId === 'ai_set_gemini_model') {
        const modal = new ModalBuilder()
          .setCustomId('modal_gemini_model')
          .setTitle('🧠 Nhập Gemini Model');

        const input = new TextInputBuilder()
          .setCustomId('gemini_model_input')
          .setLabel('Tên model (xem gợi ý bên dưới)')
          .setStyle(TextInputStyle.Short)
          .setValue(freshCfg.geminiModel)          // tự điền model hiện tại
          .setPlaceholder('VD: gemini-2.0-flash')
          .setRequired(true)
          .setMinLength(3)
          .setMaxLength(80);

        const hintInput = new TextInputBuilder()
          .setCustomId('gemini_hint')
          .setLabel('Gợi ý model (không cần sửa dòng này)')
          .setStyle(TextInputStyle.Paragraph)
          .setValue(GEMINI_SUGGESTIONS)
          .setRequired(false);

        modal.addComponents(
          new ActionRowBuilder().addComponents(input),
          new ActionRowBuilder().addComponents(hintInput),
        );

        return i.showModal(modal);
      }

      // ── Nút nhập OpenRouter model → mở Modal ────────────────────────────
      if (i.customId === 'ai_set_or_model') {
        const modal = new ModalBuilder()
          .setCustomId('modal_or_model')
          .setTitle('🌐 Nhập OpenRouter Model');

        const input = new TextInputBuilder()
          .setCustomId('or_model_input')
          .setLabel('Tên model (xem gợi ý bên dưới)')
          .setStyle(TextInputStyle.Short)
          .setValue(freshCfg.orModel)              // tự điền model hiện tại
          .setPlaceholder('VD: google/gemini-2.0-flash-001')
          .setRequired(true)
          .setMinLength(3)
          .setMaxLength(100);

        const hintInput = new TextInputBuilder()
          .setCustomId('or_hint')
          .setLabel('Gợi ý model (không cần sửa dòng này)')
          .setStyle(TextInputStyle.Paragraph)
          .setValue(OR_SUGGESTIONS)
          .setRequired(false);

        modal.addComponents(
          new ActionRowBuilder().addComponents(input),
          new ActionRowBuilder().addComponents(hintInput),
        );

        return i.showModal(modal);
      }

      // ── Toggle fallback ──────────────────────────────────────────────────
      if (i.customId === 'ai_toggle_fallback') {
        await i.deferUpdate();
        await setAIConfig({ ai_fallback: freshCfg.fallback ? 'false' : 'true' });
        const updated = await getAIConfig();
        return interaction.editReply({
          embeds:     [buildStatusEmbed(updated)],
          components: buildSettingsComponents(updated),
        });
      }

      // ── Test kết nối ─────────────────────────────────────────────────────
      if (i.customId === 'ai_test') {
        await i.deferUpdate();
        const testingEmbed = buildStatusEmbed(freshCfg)
          .setFooter({ text: '⏳ Đang test kết nối...' });
        await interaction.editReply({ embeds: [testingEmbed], components: [] });

        try {
          const { chat, clearHistory } = require('../util/chatbot');
          const testKey = `test_${Date.now()}`;
          const reply   = await chat(testKey, 'Xin chào! Trả lời 1 câu ngắn thôi nhé.');
          await clearHistory(testKey);

          const ok = buildStatusEmbed(freshCfg)
            .setColor(0x2ecc71)
            .addFields({ name: '✅ Test thành công!', value: `> ${reply.slice(0, 300)}` });
          await interaction.editReply({ embeds: [ok], components: buildSettingsComponents(freshCfg) });
        } catch (err) {
          const fail = buildStatusEmbed(freshCfg)
            .setColor(0xe74c3c)
            .addFields({ name: '❌ Test thất bại!', value: `\`${err.message.slice(0, 300)}\`` });
          await interaction.editReply({ embeds: [fail], components: buildSettingsComponents(freshCfg) });
        }
      }
    });

    // ── Xử lý Modal submit — awaitModalSubmit tránh leak listener ─────────────
    // Chạy song song với collector (không block)
    (async () => {
      try {
        const modalSubmit = await interaction.awaitModalSubmit({
          filter: (i) =>
            i.user.id === interaction.user.id &&
            (i.customId === 'modal_gemini_model' || i.customId === 'modal_or_model'),
          time: 180_000,
        }).catch(() => null);

        if (!modalSubmit) return;

        await modalSubmit.deferUpdate().catch(() => {});

        if (modalSubmit.customId === 'modal_gemini_model') {
          const model = modalSubmit.fields.getTextInputValue('gemini_model_input').trim();
          await setAIConfig({ ai_gemini_model: model });
        } else if (modalSubmit.customId === 'modal_or_model') {
          const model = modalSubmit.fields.getTextInputValue('or_model_input').trim();
          await setAIConfig({ ai_or_model: model });
        }

        const updated = await getAIConfig();
        await interaction.editReply({
          embeds:     [buildStatusEmbed(updated)],
          components: buildSettingsComponents(updated),
        }).catch(() => {});
      } catch {
        // Silent — expired hoặc collector đã end
      }
    })();

    collector.on('end', () => {
      interaction.editReply({ components: [] }).catch(() => {});
    });
  },
};

// ── Status embed ──────────────────────────────────────────────────────────────

function buildStatusEmbed(cfg) {
  const providerIcon   = cfg.provider === 'gemini' ? '🔵' : '🟣';
  const fallbackTarget = cfg.provider === 'gemini' ? '🟣 OpenRouter' : '🔵 Gemini';

  return new EmbedBuilder()
    .setTitle('🤖 Cài Đặt AI — Kora Chatbot')
    .setColor(cfg.provider === 'gemini' ? 0x4285f4 : 0x7c3aed)
    .addFields(
      { name: '⚡ Provider chính', value: `${providerIcon} **${cfg.provider === 'gemini' ? 'Gemini (Google)' : 'OpenRouter'}**`, inline: true },
      { name: '🔄 Fallback',      value: cfg.fallback ? `✅ Bật → ${fallbackTarget}` : '❌ Tắt', inline: true },
      { name: '\u200b',           value: '\u200b', inline: true },
      { name: '🧠 Gemini Model',  value: `\`${cfg.geminiModel}\``, inline: true },
      { name: '🌐 OpenRouter Model', value: `\`${cfg.orModel}\``, inline: true },
    )
    .setFooter({ text: 'Thay đổi áp dụng ngay · Model nhập tay để dùng bất kỳ model nào' });
}

// ── Settings components ───────────────────────────────────────────────────────

function buildSettingsComponents(cfg) {
  // Row 1: Provider dropdown
  const providerRow = new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('ai_provider')
      .setPlaceholder('⚡ Chọn Provider chính...')
      .addOptions([
        {
          label:       '🔵 Gemini (Google AI Studio)',
          description: 'Dùng GEMINI_API_KEY',
          value:       'gemini',
          default:     cfg.provider === 'gemini',
        },
        {
          label:       '🟣 OpenRouter',
          description: 'Dùng OPENROUTER_API_KEY — nhiều model',
          value:       'openrouter',
          default:     cfg.provider === 'openrouter',
        },
      ])
  );

  // Row 2: Buttons nhập model tay
  const modelRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ai_set_gemini_model')
      .setLabel(`🧠 Gemini: ${cfg.geminiModel}`)
      .setStyle(cfg.provider === 'gemini' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ai_set_or_model')
      .setLabel(`🌐 OpenRouter: ${cfg.orModel.slice(0, 25)}${cfg.orModel.length > 25 ? '…' : ''}`)
      .setStyle(cfg.provider === 'openrouter' ? ButtonStyle.Primary : ButtonStyle.Secondary),
  );

  // Row 3: Toggle fallback + Test
  const actionRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('ai_toggle_fallback')
      .setLabel(cfg.fallback ? '🔄 Fallback: BẬT' : '🔄 Fallback: TẮT')
      .setStyle(cfg.fallback ? ButtonStyle.Success : ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('ai_test')
      .setLabel('🧪 Test kết nối')
      .setStyle(ButtonStyle.Primary),
  );

  return [providerRow, modelRow, actionRow];
}
