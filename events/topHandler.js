/**
 * TOP BUTTON HANDLER
 * Xử lý các button pagination và switch sort của /top
 * customId format: top_<action>_<sort>_<page>
 *   action: prev | next | switch
 *   sort:   level | gold
 *   page:   số trang hiện tại (trước khi chuyển)
 */

const { safeDefer } = require('../util/safeDefer');

module.exports = {
  name: 'interactionCreate',
  async execute(interaction) {
    if (!interaction.isButton()) return;
    if (!interaction.customId.startsWith('top_')) return;

    const ok = await safeDefer(interaction, { update: true }); if (!ok) return;

    const parts  = interaction.customId.split('_'); // ['top','prev/next/switch','level/gold','0']
    const action = parts[1];
    const sort   = parts[2];
    const page   = parseInt(parts[3], 10);

    let newPage = page;
    let newSort = sort;

    if (action === 'prev')   newPage = Math.max(0, page - 1);
    if (action === 'next')   newPage = page + 1;
    if (action === 'switch') { newSort = sort; newPage = 0; } // sort đã được swap ở top.js

    // Re-use hàm build embed từ top.js
    const { sendLeaderboard } = require('../slashcommands/rpg/top');
    await sendLeaderboard(interaction, newSort, newPage);
  },
};
