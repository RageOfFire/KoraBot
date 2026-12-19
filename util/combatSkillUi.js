const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

function buildSkillButton(disabled = false) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('combat_skill')
      .setLabel('✨ Kỹ năng')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(disabled)
  );
}

function buildSkillInfoEmbed(skillName, equipped = true) {
  return new EmbedBuilder()
    .setTitle(`✨ Skill ${equipped ? '' : '(chưa trang bị)'}`.trim())
    .setColor(equipped ? 0xf1c40f : 0x95a5a6)
    .setDescription(skillName ? `Kỹ năng đang dùng: **${skillName}**` : 'Bạn chưa có kỹ năng được trang bị!')
    .setFooter({ text: 'Trong 1 trận chỉ dùng 1 skill' });
}

module.exports = { buildSkillButton, buildSkillInfoEmbed };
