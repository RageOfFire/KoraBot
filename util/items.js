/**
 * ITEM DEFINITIONS
 * item_id phải khớp với cột item_id trong bảng inventory (Firestore)
 */
const ITEMS = {
  potion: {
    id: 'potion',
    name: '🧪 Potion',
    description: 'Hồi phục 40 HP',
    price: 30,
    usable_in_combat: true,
    use: (player) => {
      const healed = Math.min(40, player.max_hp - player.hp);
      return {
        newHp: player.hp + healed,
        message: `🧪 Bạn dùng **Potion**, hồi phục **${healed} HP**! (${player.hp + healed}/${player.max_hp})`,
        buffKey: null,
      };
    },
  },

  attack_brew: {
    id: 'attack_brew',
    name: '⚗️ Attack Brew',
    description: 'Tăng 50% sát thương trong 3 lượt',
    price: 50,
    usable_in_combat: true,
    use: (player) => ({
      newHp: player.hp,
      message: `⚗️ Bạn uống **Attack Brew**! Sát thương tăng **50%** trong 3 lượt!`,
      buffKey: 'attack_buff',
      buffValue: { multiplier: 1.5, turnsLeft: 3 },
    }),
  },

  smoke_bomb: {
    id: 'smoke_bomb',
    name: '💨 Smoke Bomb',
    description: 'Tăng tỷ lệ chạy thoát lên 95%',
    price: 40,
    usable_in_combat: true,
    use: (player) => ({
      newHp: player.hp,
      message: `💨 Bạn ném **Smoke Bomb**! Tỷ lệ chạy thoát tăng lên **95%** lượt này!`,
      buffKey: 'smoke_active',
      buffValue: true,
    }),
  },
};

/** Trả về display text inventory để show trong combat */
function formatInventoryForCombat(inventory) {
  const combatItems = inventory.filter(
    (slot) => ITEMS[slot.item_id]?.usable_in_combat && slot.quantity > 0
  );

  if (combatItems.length === 0) return '_Không có item nào_';

  return combatItems
    .map((slot) => `${ITEMS[slot.item_id].name} x${slot.quantity}`)
    .join('\n');
}

module.exports = { ITEMS, formatInventoryForCombat };
