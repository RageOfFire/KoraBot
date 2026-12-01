/**
 * DUNGEON DATA
 * 3 loại dungeon, mỗi loại có 3 phòng quái + 1 boss cuối
 */

const DUNGEONS = [
  {
    id:    'forest',
    name:  '🌲 Rừng Tối',
    desc:  'Khu rừng cổ xưa ẩn chứa nhiều hiểm nguy...',
    color: 0x27ae60,
    rooms: [
      { name: '🌿 Lối vào rừng',    enemy: { name: '🐺 Sói Đầu Đàn',   hp: 120, attack: 18, defense: 5  } },
      { name: '🍄 Bãi Nấm Độc',     enemy: { name: '🕷️ Nhện Khổng Lồ', hp: 160, attack: 22, defense: 8  } },
      { name: '🌑 Khu Rừng Sâu',    enemy: { name: '🐻 Gấu Bóng Tối',  hp: 200, attack: 28, defense: 12 } },
    ],
    boss: { name: '🌳 Cổ Thụ Quỷ',  hp: 500, attack: 40, defense: 20,
            expReward: 400, goldReward: [300, 600] },
  },
  {
    id:    'cave',
    name:  '⛏️ Hang Động Cổ',
    desc:  'Hang động bí ẩn với kho báu và quái vật hung tàn...',
    color: 0x8e44ad,
    rooms: [
      { name: '🪨 Cửa Hang',         enemy: { name: '💀 Skeleton Lính',  hp: 140, attack: 20, defense: 7  } },
      { name: '🔥 Phòng Dung Nham',  enemy: { name: '🔥 Golem Lửa',      hp: 180, attack: 26, defense: 15 } },
      { name: '💎 Phòng Pha Lê',     enemy: { name: '👁️ Beholder',       hp: 220, attack: 32, defense: 10 } },
    ],
    boss: { name: '🐲 Rồng Đá',      hp: 600, attack: 45, defense: 25,
            expReward: 500, goldReward: [400, 800] },
  },
  {
    id:    'castle',
    name:  '🏰 Lâu Đài Bóng Tối',
    desc:  'Lâu đài của Demon Lord — chỉ dành cho những chiến binh dũng cảm nhất...',
    color: 0xc0392b,
    rooms: [
      { name: '🚪 Cổng Lâu Đài',    enemy: { name: '🛡️ Hiệp Sĩ Tối',   hp: 160, attack: 24, defense: 18 } },
      { name: '🗝️ Phòng Tra Tấn',   enemy: { name: '🧟 Zombie Tướng',   hp: 200, attack: 30, defense: 12 } },
      { name: '🔮 Tháp Phù Thủy',   enemy: { name: '🧙 Pháp Sư Hắc Ám', hp: 240, attack: 38, defense: 8  } },
    ],
    boss: { name: '😈 Demon Lord',   hp: 800, attack: 55, defense: 30,
            expReward: 700, goldReward: [600, 1200] },
  },
];

// Scale enemy HP/ATK theo số người trong party
function scaleEnemy(enemy, memberCount) {
  const scale = 1 + (memberCount - 1) * 0.4; // +40% per thêm người
  return {
    ...enemy,
    hp:     Math.floor(enemy.hp * scale),
    maxHp:  Math.floor(enemy.hp * scale),
    attack: Math.floor(enemy.attack * scale),
  };
}

// Tính damage 1 member gây ra (có random factor)
function calcDamage(attack, defense) {
  const base   = Math.max(1, attack - defense);
  const factor = 0.8 + Math.random() * 0.4;
  return Math.max(1, Math.floor(base * factor));
}

// Lấy dungeon random hoặc theo id
function getDungeon(id = null) {
  if (id) return DUNGEONS.find((d) => d.id === id) ?? DUNGEONS[0];
  return DUNGEONS[Math.floor(Math.random() * DUNGEONS.length)];
}

module.exports = { DUNGEONS, getDungeon, scaleEnemy, calcDamage };
