/**
 * ENEMY DEFINITIONS
 * minLevel / maxLevel: khoảng level người chơi mà quái này xuất hiện
 */
const ENEMIES = [
  {
    id: 'slime',
    name: '🟢 Slime',
    emoji: '🟢',
    hp: 40, attack: 8, defense: 2,
    expReward: 20, goldReward: [5, 15],
    minLevel: 1, maxLevel: 5,
    dropItems: [],               // item drop sau khi thắng
    flavorText: 'Một con Slime nhỏ xuất hiện từ bóng tối!',
  },
  {
    id: 'goblin',
    name: '👺 Goblin',
    emoji: '👺',
    hp: 60, attack: 13, defense: 4,
    expReward: 35, goldReward: [10, 25],
    minLevel: 1, maxLevel: 8,
    dropItems: [{ item_id: 'potion', chance: 0.15 }],
    flavorText: 'Một tên Goblin ranh mãnh lao ra tấn công!',
  },
  {
    id: 'skeleton',
    name: '💀 Skeleton',
    emoji: '💀',
    hp: 75, attack: 16, defense: 6,
    expReward: 50, goldReward: [15, 35],
    minLevel: 3, maxLevel: 12,
    dropItems: [{ item_id: 'attack_brew', chance: 0.10 }],
    flavorText: 'Một bộ xương khô lầm lũi bước ra từ bóng tối!',
  },
  {
    id: 'wolf',
    name: '🐺 Sói Hoang',
    emoji: '🐺',
    hp: 90, attack: 20, defense: 8,
    expReward: 65, goldReward: [20, 45],
    minLevel: 5, maxLevel: 15,
    dropItems: [{ item_id: 'smoke_bomb', chance: 0.12 }],
    flavorText: 'Một con sói hoang gầm lên và lao tới!',
  },
  {
    id: 'orc',
    name: '👹 Orc Chiến Binh',
    emoji: '👹',
    hp: 130, attack: 26, defense: 12,
    expReward: 90, goldReward: [30, 60],
    minLevel: 8, maxLevel: 99,
    dropItems: [
      { item_id: 'potion', chance: 0.20 },
      { item_id: 'attack_brew', chance: 0.15 },
    ],
    flavorText: 'Một Orc khổng lồ hét to và vung rìu về phía bạn!',
  },
];

/**
 * Chọn random enemy phù hợp với level người chơi
 * Ưu tiên enemy trong range level, nếu không có thì lấy enemy bất kỳ
 */
function getRandomEnemy(playerLevel) {
  const suitable = ENEMIES.filter(
    (e) => playerLevel >= e.minLevel && playerLevel <= e.maxLevel
  );
  const pool = suitable.length > 0 ? suitable : ENEMIES;
  return { ...pool[Math.floor(Math.random() * pool.length)] };
}

/**
 * TREASURE DEFINITIONS
 * Khi may mắn tìm thấy kho báu thay vì gặp quái
 */
const TREASURES = [
  {
    id: 'small_chest',
    name: '📦 Rương Nhỏ',
    gold: [20, 50],
    exp: [10, 30],
    items: [{ item_id: 'potion', chance: 0.40 }],
    flavor: 'Bạn tìm thấy một **rương nhỏ** ẩn sau bụi cây!',
  },
  {
    id: 'gold_pile',
    name: '💰 Đống Vàng',
    gold: [50, 120],
    exp: [0, 0],
    items: [],
    flavor: 'Bạn vấp phải một **đống vàng** bị ai đó chôn giấu!',
  },
  {
    id: 'ancient_chest',
    name: '🏺 Rương Cổ',
    gold: [80, 200],
    exp: [30, 60],
    items: [
      { item_id: 'potion', chance: 0.60 },
      { item_id: 'attack_brew', chance: 0.35 },
      { item_id: 'smoke_bomb', chance: 0.25 },
    ],
    flavor: 'Bạn khám phá ra một **rương cổ đại** phủ đầy bụi!',
  },
];

function getRandomTreasure() {
  return TREASURES[Math.floor(Math.random() * TREASURES.length)];
}

/**
 * Roll gold trong khoảng [min, max]
 */
function rollGold([min, max]) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

module.exports = { ENEMIES, getRandomEnemy, TREASURES, getRandomTreasure, rollGold };
