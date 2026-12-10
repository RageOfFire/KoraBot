# Dữ liệu KoraBot trên Firestore

Mỗi bảng SQL cũ = một collection. Bot tự tạo collection/document khi ghi lần đầu —
**không cần chạy script tạo bảng**, chỉ cần tạo Firestore Database trong Firebase Console.

| Collection | Document ID | Nội dung |
|---|---|---|
| `players` | `<userId>` | HP/ATK/DEF, level, EXP, gold, trang bị đang mặc, thống kê |
| `inventory` | `<userId>:<itemId>` | số lượng vật phẩm tiêu hao |
| `equipment_inventory` | `<userId>:<itemId>` | trang bị đã mua |
| `explore_jobs` | `<userId>` | chuyến /explore (mỗi người 1 job, ghi đè khi bắt đầu chuyến mới) |
| `guilds` | `<id>` | tên, tag, ngân quỹ, buff, cấp |
| `guild_members` | `<userId>` | thành viên guild (mỗi người tối đa 1 guild) |
| `guild_invites` | `<guildId>:<userId>` | lời mời đang chờ |
| `boss_events` / `boss_participants` | `<id>` / `<bossId>:<userId>` | boss raid + damage từng người |
| `duel_sessions` | `<id>` | trận /duel |
| `dungeon_sessions` / `dungeon_members` | `<id>` / `<sessionId>:<userId>` | party dungeon |
| `combat_sessions` | `<userId>` | trận /fight đang đánh dở (restart bot vẫn tiếp tục được) |
| `chat_history` | `dm_<userId>` hoặc `thread_<threadId>` | lịch sử chat với Kora |
| `bot_config` | `<key>` | cài đặt AI, channel boss... |
| `_counters` | `<tên collection>` | bộ đếm id số tự tăng (nội bộ) |

`legacy-supabase/` giữ các file SQL cũ để tham khảo — không còn được dùng.
`firestore.rules`: dán vào Firebase Console → Firestore → Rules → Publish.
