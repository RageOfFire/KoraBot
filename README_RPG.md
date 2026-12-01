# ⚔️ KoraBot RPG System

Hệ thống RPG cho KoraBot — khám phá, chiến đấu, lên level!

## 📁 Cấu trúc thêm vào

```
korabot-rpg/
├── database/
│   └── schema.sql              ← Chạy cái này trong Supabase
├── events/
│   └── combatHandler.js        ← Xử lý button combat
├── slashcommands/
│   └── rpg/
│       ├── fight.js            ← /fight — khám phá & chiến đấu
│       ├── profile.js          ← /profile — xem nhân vật
│       ├── shop.js             ← /shop — mua item
│       └── heal.js             ← /heal — hồi HP
└── util/
    ├── supabase.js             ← Supabase client & DB helpers
    ├── items.js                ← Item definitions
    ├── enemies.js              ← Enemy & treasure definitions
    ├── combatManager.js        ← In-memory combat state
    └── combatEmbed.js          ← Discord embed builders
```

---

## 🚀 Setup

### 1. Cài dependencies

```bash
npm install @supabase/supabase-js discord.js dotenv
```

### 2. Tạo Supabase project

1. Vào [supabase.com](https://supabase.com) → **New Project**
2. Vào **SQL Editor** → paste toàn bộ nội dung `database/schema.sql` → **Run**
3. Vào **Project Settings → API**:
   - Copy **Project URL** → `SUPABASE_URL`
   - Copy **service_role** key → `SUPABASE_KEY` ⚠️ Dùng service_role, không dùng anon

### 3. Cấu hình .env

```bash
cp .env.example .env
```

Điền vào `.env`:
```env
DISCORD_TOKEN=your_bot_token
CLIENT_ID=your_application_id
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_KEY=your_service_role_key
```

### 4. Deploy slash commands

```bash
node deploy-commands.js
```

### 5. Chạy bot

```bash
node index.js
# hoặc dev mode:
npm run dev
```

---

## 🎮 Cách chơi

| Lệnh | Mô tả |
|------|-------|
| `/fight` | Khám phá — 80% gặp quái, 20% tìm kho báu |
| `/profile` | Xem HP, level, EXP, gold, inventory |
| `/shop` | Mua Potion / Attack Brew / Smoke Bomb |
| `/heal [amount]` | Hồi HP tại quán trọ (2 gold/HP) |

### ⚔️ Combat Actions

| Nút | Effect |
|-----|--------|
| ⚔️ Tấn công | Gây sát thương, enemy phản công |
| 🛡️ Phòng thủ | Giảm 50% damage nhận trong lượt đó |
| 👟 Chạy trốn | 45% thoát, thất bại thì bị đánh |
| 🎒 Dùng Item | Mở menu chọn item, sau đó enemy phản công |

### 🧪 Items

| Item | Effect | Giá |
|------|--------|-----|
| 🧪 Potion | Hồi 40 HP | 30 Gold |
| ⚗️ Attack Brew | +50% sát thương trong 3 lượt | 50 Gold |
| 💨 Smoke Bomb | Tỷ lệ chạy thoát lên 95% | 40 Gold |

### 👾 Enemies

| Enemy | HP | ATK | Level range |
|-------|-----|-----|-------------|
| 🟢 Slime | 40 | 8 | 1–5 |
| 👺 Goblin | 60 | 13 | 1–8 |
| 💀 Skeleton | 75 | 16 | 3–12 |
| 🐺 Sói Hoang | 90 | 20 | 5–15 |
| 👹 Orc Chiến Binh | 130 | 26 | 8+ |

---

## 🔧 Tích hợp vào KoraBot cũ

Copy các file sau vào project KoraBot của bạn:

```bash
# Tạo thư mục
mkdir -p slashcommands/rpg util database

# Copy files
cp korabot-rpg/database/schema.sql        ./database/
cp korabot-rpg/util/*.js                  ./util/
cp korabot-rpg/slashcommands/rpg/*.js     ./slashcommands/rpg/
cp korabot-rpg/events/combatHandler.js    ./events/
```

Sau đó thêm vào `package.json`:
```json
"@supabase/supabase-js": "^2.45.4"
```

Và thêm biến môi trường `SUPABASE_URL` + `SUPABASE_KEY` vào `.env`.

> ⚠️ Đảm bảo `index.js` của bạn load events từ thư mục `events/` — nếu KoraBot cũ chưa có, copy luôn phần load events từ `index.js` trong package này.
