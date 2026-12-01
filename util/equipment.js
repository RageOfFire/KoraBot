/**
 * EQUIPMENT DEFINITIONS
 * 3 loại: weapon (ATK), armor (DEF), accessory (HP max)
 * 6 tier theo level: 1 / 20 / 40 / 60 / 80 / 100
 *
 * stat_bonus: cộng trực tiếp vào player khi equip
 */

const EQUIPMENT = {
  // ── WEAPONS (tăng ATK) ────────────────────────────────────────────────────
  wooden_sword: {
    id:        'wooden_sword',
    name:      '🪵 Kiếm Gỗ',
    type:      'weapon',
    tier:      1,
    level_req: 1,
    price:     150,
    stat_bonus: { attack: 5 },
    description: 'Vũ khí khởi đầu. Yếu nhưng tốt hơn tay không.',
  },
  iron_sword: {
    id:        'iron_sword',
    name:      '⚔️ Kiếm Sắt',
    type:      'weapon',
    tier:      2,
    level_req: 20,
    price:     800,
    stat_bonus: { attack: 15 },
    description: 'Kiếm sắt chắc chắn, được rèn bởi thợ lành nghề.',
  },
  steel_blade: {
    id:        'steel_blade',
    name:      '🗡️ Lưỡi Thép',
    type:      'weapon',
    tier:      3,
    level_req: 40,
    price:     2500,
    stat_bonus: { attack: 30 },
    description: 'Lưỡi thép sắc bén, cắt xuyên giáp trụ.',
  },
  shadow_dagger: {
    id:        'shadow_dagger',
    name:      '🌑 Dao Bóng Tối',
    type:      'weapon',
    tier:      4,
    level_req: 60,
    price:     6000,
    stat_bonus: { attack: 50 },
    description: 'Được tôi luyện trong bóng tối, gây thêm sát thương chí mạng.',
  },
  dragon_fang: {
    id:        'dragon_fang',
    name:      '🐉 Nanh Rồng',
    type:      'weapon',
    tier:      5,
    level_req: 80,
    price:     15000,
    stat_bonus: { attack: 75 },
    description: 'Làm từ nanh của Dragon Cổ Đại. Sức mạnh hủy diệt.',
  },
  excalibur: {
    id:        'excalibur',
    name:      '✨ Excalibur',
    type:      'weapon',
    tier:      6,
    level_req: 100,
    price:     50000,
    stat_bonus: { attack: 120 },
    description: 'Thanh kiếm huyền thoại. Chỉ kẻ mạnh nhất mới xứng đáng.',
  },

  // ── ARMOR (tăng DEF) ──────────────────────────────────────────────────────
  leather_armor: {
    id:        'leather_armor',
    name:      '🥋 Giáp Da',
    type:      'armor',
    tier:      1,
    level_req: 1,
    price:     150,
    stat_bonus: { defense: 5 },
    description: 'Giáp da mềm, linh hoạt và nhẹ.',
  },
  chainmail: {
    id:        'chainmail',
    name:      '🔗 Giáp Xích',
    type:      'armor',
    tier:      2,
    level_req: 20,
    price:     800,
    stat_bonus: { defense: 15 },
    description: 'Lưới xích sắt bảo vệ khỏi đòn chém.',
  },
  plate_armor: {
    id:        'plate_armor',
    name:      '🛡️ Giáp Tấm',
    type:      'armor',
    tier:      3,
    level_req: 40,
    price:     2500,
    stat_bonus: { defense: 30 },
    description: 'Giáp thép toàn thân, phòng thủ vượt trội.',
  },
  shadow_cloak: {
    id:        'shadow_cloak',
    name:      '🌑 Áo Choàng Bóng Tối',
    type:      'armor',
    tier:      4,
    level_req: 60,
    price:     6000,
    stat_bonus: { defense: 50 },
    description: 'Hấp thụ bóng tối, né tránh một phần đòn tấn công.',
  },
  dragon_scale: {
    id:        'dragon_scale',
    name:      '🐉 Giáp Vảy Rồng',
    type:      'armor',
    tier:      5,
    level_req: 80,
    price:     15000,
    stat_bonus: { defense: 75 },
    description: 'Vảy rồng chịu nhiệt và chịu lực tuyệt vời.',
  },
  aegis: {
    id:        'aegis',
    name:      '✨ Aegis Thần Thánh',
    type:      'armor',
    tier:      6,
    level_req: 100,
    price:     50000,
    stat_bonus: { defense: 120 },
    description: 'Khiên thần thánh bất khả xâm phạm.',
  },

  // ── ACCESSORIES (tăng HP max) ─────────────────────────────────────────────
  cloth_band: {
    id:        'cloth_band',
    name:      '🪢 Băng Vải',
    type:      'accessory',
    tier:      1,
    level_req: 1,
    price:     150,
    stat_bonus: { max_hp: 30 },
    description: 'Băng vải đơn giản, tăng chút sức bền.',
  },
  silver_ring: {
    id:        'silver_ring',
    name:      '💍 Nhẫn Bạc',
    type:      'accessory',
    tier:      2,
    level_req: 20,
    price:     800,
    stat_bonus: { max_hp: 80 },
    description: 'Nhẫn bạc khắc rune hồi phục.',
  },
  golden_amulet: {
    id:        'golden_amulet',
    name:      '📿 Bùa Vàng',
    type:      'accessory',
    tier:      3,
    level_req: 40,
    price:     2500,
    stat_bonus: { max_hp: 150 },
    description: 'Bùa hộ mệnh làm từ vàng nguyên chất.',
  },
  soul_gem: {
    id:        'soul_gem',
    name:      '💎 Đá Linh Hồn',
    type:      'accessory',
    tier:      4,
    level_req: 60,
    price:     6000,
    stat_bonus: { max_hp: 250 },
    description: 'Viên đá chứa đựng linh hồn của chiến binh cổ đại.',
  },
  dragon_heart: {
    id:        'dragon_heart',
    name:      '🐉 Trái Tim Rồng',
    type:      'accessory',
    tier:      5,
    level_req: 80,
    price:     15000,
    stat_bonus: { max_hp: 400 },
    description: 'Trái tim rồng đập mãnh liệt, tăng sức sống vô biên.',
  },
  philosophers_stone: {
    id:        'philosophers_stone',
    name:      '✨ Đá Hiền Triết',
    type:      'accessory',
    tier:      6,
    level_req: 100,
    price:     50000,
    stat_bonus: { max_hp: 700 },
    description: 'Bí ẩn của vũ trụ được đúc vào viên đá.',
  },
};

// Group theo type để dễ render shop
const BY_TYPE = {
  weapon:    Object.values(EQUIPMENT).filter((e) => e.type === 'weapon'),
  armor:     Object.values(EQUIPMENT).filter((e) => e.type === 'armor'),
  accessory: Object.values(EQUIPMENT).filter((e) => e.type === 'accessory'),
};

const SLOT_FIELD = {
  weapon:    'equip_weapon',
  armor:     'equip_armor',
  accessory: 'equip_accessory',
};

const TYPE_LABEL = {
  weapon:    '⚔️ Vũ Khí',
  armor:     '🛡️ Áo Giáp',
  accessory: '📿 Phụ Kiện',
};

const TIER_LABEL = ['', '★', '★★', '★★★', '★★★★', '★★★★★', '★★★★★★'];

module.exports = { EQUIPMENT, BY_TYPE, SLOT_FIELD, TYPE_LABEL, TIER_LABEL };
