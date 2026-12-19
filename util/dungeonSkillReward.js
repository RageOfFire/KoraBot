const { db, getPlayer, updatePlayer } = require('./db');
const { unlockSkillsFromChest } = require('./skillsChestManager');

function SKILL_CHEST_CHANCE() {
  return 0.15;
}

function shouldOpenSkillChestsAfterDungeonClear() {
  return Math.random() < 0.35;
}

async function grantSkillChestOnDungeonClear({ userIds, dungeonId, openCountRange = [0, 1] }) {
  const openCount = Math.floor(Math.random() * (openCountRange[1] - openCountRange[0] + 1) + openCountRange[0]);
  if (!openCount) return { opened: [] };

  const results = [];
  for (const userId of userIds) {
    const res = await unlockSkillsFromChest(userId, {
      chestType: 'skill_chest',
      openCount,
    });
    results.push({ userId, ...res });

    if (res.unlocked?.length) {
      const unlockedSkillId = res.unlocked[0];
      await updatePlayer(userId, { equipped_skill_id: unlockedSkillId });
    }
  }

  return { opened: results };
}

module.exports = { grantSkillChestOnDungeonClear, SKILL_CHEST_CHANCE, shouldOpenSkillChestsAfterDungeonClear };
