/**
 * BOSS BUTTON HANDLER
 * boss_attack_<bossId>  — tấn công boss
 * boss_info_<bossId>    — xem damage cá nhân
 */

const { EmbedBuilder } = require('discord.js');
const { getPlayer }    = require('../util/db');
const { db }     = require('../util/db');
const { safeDefer }    = require('../util/safeDefer');
const {
  getActiveBoss, attackBoss, resolveBossDeath,
} = require('../util/bossManager');
const { buildBossEmbed, buildBossButtons, buildBossDeadEmbed } = require('../util/bossEmbed');

// Cooldown 10 giây / người để không spam
const attackCooldowns = new Map();
const ATTACK_CD_MS    = 10_000;

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    if (!interaction.isButton()) return;
    if (!interaction.customId.startsWith('boss_')) return;

    const parts   = interaction.customId.split('_');
    const action  = parts[1];   // attack | info
    const bossId  = parseInt(parts[2], 10);
    const userId  = interaction.user.id;

    // ── INFO ─────────────────────────────────────────────────────────────────
    if (action === 'info') {
      const ok = await safeDefer(interaction, { ephemeral: true }); if (!ok) return;

      const { data: myDmg } = await db
        .from('boss_participants')
        .select('damage')
        .eq('boss_id', bossId)
        .eq('user_id', userId)
        .maybeSingle();

      const boss = await getActiveBoss();
      if (!boss || boss.id !== bossId) {
        return interaction.editReply({ content: '❌ Boss này không còn active!' });
      }

      const { data: all } = await db
        .from('boss_participants')
        .select('*')
        .eq('boss_id', bossId)
        .order('damage', { ascending: false });

      const myRank = all?.findIndex((p) => p.user_id === userId) ?? -1;

      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setTitle('📊 Damage của bạn')
            .setColor(0x3498db)
            .addFields(
              { name: '⚔️ Tổng damage', value: `**${(myDmg?.damage ?? 0).toLocaleString()}**`, inline: true },
              { name: '🏆 Xếp hạng',    value: myRank >= 0 ? `**#${myRank + 1}**` : '_Chưa tấn công_', inline: true },
            ),
        ],
      });
    }

    // ── ATTACK ───────────────────────────────────────────────────────────────
    if (action === 'attack') {
      // Cooldown check
      const lastAttack = attackCooldowns.get(userId) ?? 0;
      const remaining  = ATTACK_CD_MS - (Date.now() - lastAttack);
      if (remaining > 0) {
        return interaction.reply({
          content: `⏳ Cooldown! Còn **${Math.ceil(remaining / 1000)}s** nữa mới tấn công được.`,
          ephemeral: true,
        });
      }

      const ok = await safeDefer(interaction, { ephemeral: true }); if (!ok) return;

      const player = await getPlayer(userId);
      if (!player) {
        return interaction.editReply({ content: '❌ Bạn chưa có nhân vật! Dùng `/fight` để tạo.' });
      }
      if (player.hp <= 0) {
        return interaction.editReply({
          embeds: [
            new EmbedBuilder()
              .setColor(0x95a5a6)
              .setTitle('💀 Bạn đã bị loại khỏi Raid!')
              .setDescription(
                `HP của bạn đã về **0** — không thể tiếp tục tấn công boss.\n\n` +
                `Dùng \`/heal\` để hồi phục rồi quay lại raid tiếp!`
              )
              .setFooter({ text: 'Boss vẫn đang chờ những chiến binh khác...' }),
          ],
        });
      }

      // Lấy guild buff nếu có
      let atkBonus = 0;
      if (player.guild_id) {
        const { data: guild } = await db
          .from('guilds')
          .select('buff_atk')
          .eq('id', player.guild_id)
          .maybeSingle();
        atkBonus = guild?.buff_atk ?? 0;
      }

      const result = await attackBoss(bossId, userId, player.attack + atkBonus, player.defense);
      if (result.error) {
        return interaction.editReply({ content: `❌ ${result.error}` });
      }

      attackCooldowns.set(userId, Date.now());

      // HP người chơi bị boss đánh — có thể về 0
      const newHp = Math.max(0, player.hp - result.bossDamage);
      await db
        .from('players')
        .update({ hp: newHp })
        .eq('user_id', userId);

      const playerDied = newHp <= 0;

      // ── Boss chết ──────────────────────────────────────────────────────
      if (result.isDead) {
        const boss = await db
          .from('boss_events')
          .select('*')
          .eq('id', bossId)
          .single()
          .then((r) => r.data);

        const rewards = await resolveBossDeath(boss);

        // Edit boss message
        try {
          const ch  = await interaction.client.channels.fetch(boss.channel_id);
          const msg = await ch.messages.fetch(boss.message_id);
          await msg.edit({
            content:    `💀 **${boss.emoji} ${boss.name}** đã bị tiêu diệt!`,
            embeds:     [buildBossDeadEmbed(boss, rewards)],
            components: [],
          });
          await msg.unpin().catch((e) => console.error('[Boss] Failed to unpin on death:', e?.message ?? e));
        } catch (e) {
          console.error('[Boss] Edit message error:', e.message);
        }

        return interaction.editReply({
          content: `💥 Cú đánh cuối của bạn gây **${result.damage}** damage!\n🏆 **${result.bossName}** đã bị tiêu diệt!`,
        });
      }

      // ── Boss còn sống — cập nhật embed ────────────────────────────────
      const { data: participants } = await db
        .from('boss_participants')
        .select('*')
        .eq('boss_id', bossId)
        .order('damage', { ascending: false });

      const updatedBoss = await getActiveBoss();
      if (updatedBoss?.message_id) {
        try {
          const ch  = await interaction.client.channels.fetch(updatedBoss.channel_id);
          const msg = await ch.messages.fetch(updatedBoss.message_id);
          await msg.edit({
            embeds:     [buildBossEmbed(updatedBoss, participants ?? [])],
            components: [buildBossButtons(bossId)],
          });
        } catch (e) {
          // Silent — message có thể bị xóa
        }
      }

      const hpLine = playerDied
        ? `💀 Bạn đã **ngã xuống**! Dùng \`/heal\` để hồi phục rồi mới raid tiếp được.`
        : `❤️ HP của bạn: **${newHp}/${player.max_hp}**`;

      return interaction.editReply({
        embeds: [
          new EmbedBuilder()
            .setColor(playerDied ? 0x95a5a6 : 0xe74c3c)
            .setDescription(
              `⚔️ Bạn gây **${result.damage}** damage cho **${result.bossEmoji} ${result.bossName}**!\n` +
              `${result.bossEmoji} Boss phản công gây **${result.bossDamage}** damage!\n` +
              `${hpLine}\n` +
              `💔 Boss còn: **${result.newBossHp.toLocaleString()}/${result.maxHp.toLocaleString()} HP**`
            ),
        ],
      });
    }
  },
};
