# Cầu nối KoraBot ↔ Minecraft

Người chơi cày Gold bằng bot Discord (kể cả lúc offline với `/explore`), rồi vào **/shop → 💎 Crystal** để đổi
sang Crystal của server Minecraft:

| Server | Giá | Hạn mức mặc định |
|---|---|---|
| 🏰 TownyRPG | 100 Gold = 1 Crystal | 10 Crystal / người / **ngày**, tối đa 10 mỗi lần |
| 💎 CrystalSMP | 10 Gold = 1 Crystal | 100 Crystal / người / **ngày**, tối đa 100 mỗi lần |

**Chu kỳ hạn mức chọn được cho từng server** — ngày, tuần hoặc tháng — bằng `.env`:

```env
EXCHANGE_PERIOD_TOWNYRPG=week      # day | week | month   (mặc định: day)
EXCHANGE_LIMIT_TOWNYRPG=40         # số Crystal tối đa mỗi người mỗi chu kỳ (hoặc "unlimited")
```

| Chu kỳ | Làm mới lúc (giờ Việt Nam) |
|---|---|
| `day` | 00:00 mỗi ngày |
| `week` | 00:00 thứ Hai (tuần ISO: thứ Hai → Chủ nhật) |
| `month` | 00:00 ngày 1 mỗi tháng |

Mỗi server chọn chu kỳ riêng (vd TownyRPG theo tuần, CrystalSMP theo ngày). Trên `/shop` người chơi thấy hạn mức đã dùng,
còn lại và **thời điểm làm mới**. `EXCHANGE_LIMIT_*` là số của chu kỳ bạn chọn, nên đổi từ `day` sang `week`/`month` thì nên
tăng số này cho hợp lý. Đổi chu kỳ giữa chừng an toàn: bộ đếm của chu kỳ mới bắt đầu từ 0, còn đơn cũ khi bị hoàn tiền vẫn trả
hạn mức về đúng chu kỳ lúc mua. Giá và `maxPerOrder` đổi trong `OFFERS` ở `util/exchange.js`.

## Luồng một đơn

```
Người chơi: /shop → 💎 Crystal → chọn server → nhập số lượng
   │
   ▼ bot (1 transaction): kiểm tra đã liên kết · đủ Gold · còn hạn mức → trừ Gold + tạo phiếu (pending)
   │
   ▼ plugin KoraBridge hỏi bot mỗi ~15s → nhận phiếu (processing, "thuê" 2 phút)
   │   • kiểm tra DiscordSRV vẫn liên kết đúng người   • chạy lệnh console phát Crystal
   ▼ plugin báo done  → bot DM "💎 Đơn #… hoàn tất"
     plugin báo failed hoặc quá 24h → bot hoàn Gold + hoàn hạn mức, DM người chơi
```

Nhận biết người chơi qua **DiscordSRV**: plugin đẩy danh sách liên kết của DiscordSRV sang bot (khi khởi động, mỗi khi có
người link/unlink, và định kỳ 10 phút). Bot chỉ cho mua khi người đó đã liên kết **trên đúng server** họ chọn.

## Cài đặt phía bot

1. Tạo secret riêng cho **mỗi** server Minecraft:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. `.env` của bot:
   ```env
   MC_SECRET_TOWNYRPG=<secret 1>
   MC_SECRET_CRYSTALSMP=<secret 2>
   MC_BRIDGE_PORT=3030
   ```
   Server nào chưa đặt secret thì nút mua trong `/shop` bị khoá (hiện "🚧 Chưa kết nối").
3. Chạy lại bot. Log đúng: `[MC] Cầu nối Minecraft lắng nghe 0.0.0.0:3030 — server: townyrpg, crystalsmp`.
4. Docker: `docker-compose.yml` đã mở cổng `3030`. Nếu server Minecraft cùng máy với bot, nên đổi thành
   `"127.0.0.1:3030:3030"`. Nếu khác máy / qua Internet → đặt reverse proxy HTTPS (Caddy/Nginx) phía trước, **không** để
   HTTP trần ra Internet.

## Cài đặt phía server Minecraft

Plugin **KoraBridge** nằm ở **repo riêng** ([RageOfFire/KoraBridge](https://github.com/RageOfFire/KoraBridge)) (build bằng Maven, đặt `config.yml`, mỗi server một secret) — xem README của repo đó.

## Người chơi liên kết tài khoản

Trong game gõ `/discord link` → nhận mã → nhắn mã đó cho bot DiscordSRV của server. Xong quay lại `/shop`.

## Giao thức API (plugin → bot)

Mọi request cần header `Authorization: Bearer <secret>`. **Server được xác định từ token**, không tin tham số client gửi:
server này không thể xem/ack/hoàn tiền phiếu của server kia. Body JSON, tối đa 1 MB.

| Method & đường dẫn | Mục đích |
|---|---|
| `GET /mc/health` | Kiểm tra secret. → `{ok, server, time, rate:{gold_per_crystal, limit, limit_period}}` (`limit` = `null` nếu không giới hạn; `limit_period` ∈ `day`/`week`/`month`) |
| `POST /mc/links` | Đồng bộ **toàn bộ** liên kết của server. Body: `{action:"sync", links:[{discord_id, uuid, name}], digest?, allow_empty?, force?}` → `{ok, upserted, removed, skipped}` hoặc `{unchanged:true}` / `{refused:true}` |
| `GET /mc/claims` | Lấy phiếu chờ giao (mỗi phiếu được "thuê" 2 phút). → `{claims:[{id, discord_id, uuid, mc_name, amount, created_at, expires_at, attempts}]}` |
| `POST /mc/claims/:id/ack` | Báo kết quả. Body: `{status:"done"\|"failed", error?, note?}` → `{ok, duplicate}` |

Mã lỗi: `401` sai/thiếu token · `403` phiếu/body thuộc server khác · `404` không có phiếu/route · `409` đã giao rồi mà báo failed
(`already_done`) hoặc đã hoàn tiền mà báo done (`already_refunded`) · `400` JSON/field sai · `413` body quá lớn.
Plugin chỉ nên retry khi mất mạng hoặc `5xx`/`429`.

Quy tắc đồng bộ liên kết:
- `digest` giống lần trước → bot bỏ qua (chỉ tốn 1 lượt đọc Firestore).
- Danh sách rỗng **không** xoá gì, trừ khi `allow_empty:true` (plugin chỉ gửi cờ này khi vừa thấy danh sách chuyển từ có → không).
- Mỗi server có bảng liên kết riêng; sync server này không đụng server kia.

## Trạng thái phiếu & các đảm bảo

`pending → processing → done` · `→ refunded` (plugin báo failed, hoặc quá 24h).

- **Không trừ Gold hai lần / không vượt hạn mức (ngày/tuần/tháng) khi bấm song song** — trừ Gold, tăng hạn mức và tạo phiếu nằm trong một transaction Firestore.
- **Không giao trùng** — plugin ghi `processed.json` *trước khi* chạy lệnh; plugin khởi động lại hay ack bị thất lạc vẫn không giao lần hai.
  Đổi lại, nếu server sập đúng lúc đang chạy lệnh, phiếu đó coi như đã giao (ghi chú `recovered-after-crash` trong log bot) — chọn thiếu hơn thừa để không lạm phát Crystal.
- **Hoàn tiền idempotent** — báo failed nhiều lần không hoàn nhiều lần; phiếu đã giao thì không hoàn được.
- **DiscordSRV chưa nạp xong ≠ chưa liên kết** — plugin chờ, không hoàn tiền oan.
- **Đổi liên kết giữa lúc mua và lúc giao** → không giao cho tài khoản khác, hoàn Gold.
- Cảnh báo cần admin xem: log bot `⚠️ Đơn #… plugin báo đã giao nhưng phiếu đã hoàn tiền` (chỉ xảy ra nếu plugin mất kết nối quá 24h giữa lúc giao và báo).

## Chi phí Firestore

Hỏi phiếu lúc không có gì: **0 lượt đọc** (bot nhớ có phiếu chờ hay không; sweeper 5 phút quét thật để làm mới).
Đồng bộ liên kết khi không đổi: 1 lượt đọc/lần. Một đơn mua tốn khoảng 5 đọc + 4 ghi; giao + báo thêm vài lượt.

## Khắc phục sự cố

| Triệu chứng | Nguyên nhân thường gặp |
|---|---|
| Nút mua bị khoá, hiện "🚧 Chưa kết nối" | Chưa đặt `MC_SECRET_<SERVER>` trong `.env` của bot |
| Plugin log `Bot từ chối secret (401)` | `bridge.secret` không khớp `MC_SECRET_…` của đúng server đó |
| Mua báo "chưa liên kết" dù đã `/discord link` | Plugin chưa đồng bộ — gõ `/korabridge sync` trong game; kiểm tra log `Đồng bộ liên kết` |
| Đơn mãi ở trạng thái chờ | Plugin offline / `require-online: true` mà người chơi chưa vào game / `url` sai. Quá 24h sẽ tự hoàn Gold |
| Đơn bị hoàn với lý do "server không giao được" | Lệnh trong `delivery.commands` không chạy được — xem log console của server |
