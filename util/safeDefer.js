/**
 * SAFE DEFER
 * Wrap deferReply / deferUpdate để tránh crash khi lỗi 10062 (Unknown interaction)
 * Trả về false nếu không defer được — caller nên return ngay
 *
 * KHÔNG check timestamp thủ công vì:
 * - Clock skew giữa server Discord và máy host gây false-positive
 * - Discord tự reject nếu thực sự expired → catch 10062 là đủ
 */

async function safeDefer(interaction, options = {}) {
  try {
    if (options.update) {
      await interaction.deferUpdate();
    } else {
      await interaction.deferReply({ ephemeral: options.ephemeral ?? false });
    }
    return true;
  } catch (err) {
    if (err.code === 10062) {
      // Interaction thực sự expired — im lặng bỏ qua
      return false;
    }
    if (err.code === 40060) {
      // Already acknowledged — cũng bỏ qua
      return false;
    }
    throw err; // lỗi khác thì vẫn throw
  }
}

module.exports = { safeDefer };
