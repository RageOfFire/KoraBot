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

  percent_heal: {
    id: 'percent_heal',
    name: '🩹 % Heal',
    description: 'Hồi **50%** HP tối đa',
    price: 55,
    usable_in_combat: true,
    use: (player) => {
      const healed = Math.floor(player.max_hp * 0.5);
      const newHp = Math.min(player.hp + healed, player.max_hp);
      const realHealed = newHp - player.hp;
      return {
        newHp,
        message: `🩹 Bạn dùng **% Heal**, hồi **${realHealed} HP**! (${newHp}/${player.max_hp})`,
        buffKey: null,
      };
    },
  },

  full_heal: {
    id: 'full_heal',
    name: '✨ Full Restore',
    description: 'Hồi **100%** HP',
    price: 120,
    usable_in_combat: true,
    use: (player) => {
      const newHp = player.max_hp;
      const healed = newHp - player.hp;
      return {
        newHp,
        message: `✨ Bạn dùng **Full Restore**, hồi phục **${healed} HP**! (${newHp}/${player.max_hp})`,
        buffKey: null,
      };
    },
  },

  poison_vial: {
    id: 'poison_vial',
    name: '☠️ Poison Vial',
    description: 'Gây nhiễm độc: mỗi lượt -10 HP trong 3 lượt',
    price: 75,
    usable_in_combat: true,
    use: (player) => ({
      newHp: player.hp,
      message: `☠️ Bạn dùng **Poison Vial**! Kẻ địch sẽ bị nhiễm độc trong 3 lượt!`,
      buffKey: 'poison_enemy',
      buffValue: { damagePerTurn: 10, turnsLeft: 3 },
    }),
  },

  stun_turn: {
    id: 'stun_turn',
    name: '⛔ Stun Charm',
    description: 'Cấm hành động **1 lượt**',
    price: 85,
    usable_in_combat: true,
    use: (player) => ({
      newHp: player.hp,
      message: `⛔ Bạn dùng **Stun Charm**! Kẻ địch bị cấm hành động 1 lượt!`,
      buffKey: 'stun_enemy',
      buffValue: { turnsLeft: 1 },
    }),
  },

  small_potion: {
    id: 'small_potion',
    name: '🧴 Small Potion',
    description: 'Hồi phục 20 HP',
    price: 15,
    usable_in_combat: true,
    use: (player) => {
      const healed = Math.min(20, player.max_hp - player.hp);
      return {
        newHp: player.hp + healed,
        message: `🧴 Bạn dùng **Small Potion**, hồi phục **${healed} HP**! (${player.hp + healed}/${player.max_hp})`,
        buffKey: null,
      };
    },
  },

  big_potion: {
    id: 'big_potion',
    name: '🧰 Big Potion',
    description: 'Hồi phục 80 HP',
    price: 90,
    usable_in_combat: true,
    use: (player) => {
      const healed = Math.min(80, player.max_hp - player.hp);
      return {
        newHp: player.hp + healed,
        message: `🧰 Bạn dùng **Big Potion**, hồi phục **${healed} HP**! (${player.hp + healed}/${player.max_hp})`,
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

  berserk_serum: {
    id: 'berserk_serum',
    name: '🧪 Berserk Serum',
    description: 'Tăng 25% sát thương trong 2 lượt',
    price: 60,
    usable_in_combat: true,
    use: (player) => ({
      newHp: player.hp,
      message: `🧪 Bạn dùng **Berserk Serum**! Sát thương tăng **25%** trong 2 lượt!`,
      buffKey: 'attack_buff',
      buffValue: { multiplier: 1.25, turnsLeft: 2 },
    }),
  },

  defense_tonic: {
    id: 'defense_tonic',
    name: '🛡️ Defense Tonic',
    description: 'Tăng DEF +4 trong 3 lượt',
    price: 70,
    usable_in_combat: true,
    use: (player) => ({
      newHp: player.hp,
      message: `🛡️ Bạn uống **Defense Tonic**! DEF tăng **+4** trong 3 lượt!`,
      buffKey: 'def_buff',
      buffValue: { addDefense: 4, turnsLeft: 3 },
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
