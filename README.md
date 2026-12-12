# KoraBot

* Simple chatting DiscordBot using API support OpenAI (ChatGPT) API.

![GitHub language count](https://img.shields.io/github/languages/count/RageOfFire/KoraBot)
![Discord](https://img.shields.io/discord/752171524919918672)
![GitHub commit activity](https://img.shields.io/github/commit-activity/m/RageOfFire/KoraBot)
![GitHub last commit](https://img.shields.io/github/last-commit/RageOfFire/KoraBot)
![GitHub code size in bytes](https://img.shields.io/github/languages/code-size/RageOfFire/KoraBot)
![GitHub repo size](https://img.shields.io/github/repo-size/RageOfFire/KoraBot)
![GitHub followers](https://img.shields.io/github/followers/RageOfFire)
![GitHub Repo stars](https://img.shields.io/github/stars/RageOfFire/KoraBot)
![GitHub package.json version (subfolder of monorepo)](https://img.shields.io/github/package-json/v/RageOfFire/KoraBot)

---

### 💼 Work With Me

Enjoying this project or need something custom?

I'm available for freelance work, whether it's **building something new, fixing issues, or improving existing projects**.

[![Hire Me on Fiverr](https://img.shields.io/badge/Hire_Me_on-Fiverr-1DBF73?style=for-the-badge)](https://www.fiverr.com/s/vbby43Z)

---

## Description

* a discord bot talking with other user help your server never get bored again.
* Invite bots to the server: [Invite](https://discord.com/api/oauth2/authorize?client_id=951682890297659412&permissions=277025508416&scope=applications.commands%20bot).

## ⚔️ KoraBot RPG

RPG, minigame và chatbot Kora cho Discord. Dữ liệu lưu trên **Firebase Firestore**.

## 🎮 Lệnh

| Nhóm | Lệnh |
|---|---|
| Nhân vật | `/profile` `/stats` `/inventory` `/heal` `/daily` `/top` |
| Phiêu lưu | `/fight` `/explore` (offline 2 giờ, bot DM kết quả) |
| Cửa hàng | `/shop` (vật phẩm + vũ khí/giáp/phụ kiện, mở khoá theo level 1→100) |
| PvP & co-op | `/duel @user` `/boss` `/dungeon` (party 4 người) |
| Guild | `/guild create/info/invite/deposit/buff/leave/kick` |
| Minigame | `/gamble` `/trivia` (câu hỏi do AI sinh) |
| Chatbot | DM với bot, hoặc `/chat start` (thread tự xoá sau 3 ngày không dùng), `/chat clear` |
| Admin | `/ai settings` (chọn Gemini/OpenRouter, nhập model tay) · `/boss setchannel` · `/boss spawn` |

## 🚀 Cài đặt

### 1. Tạo Firebase project + Firestore
1. [console.firebase.google.com](https://console.firebase.google.com) → **Add project**.
2. **Build → Firestore Database → Create database**. Chọn **Standard edition / Native mode**, location gần bạn
   (vd `asia-southeast1`) — **không đổi được location sau này**. Giữ tên database là `(default)` để được free tier.
3. Tab **Rules** → dán nội dung `database/firestore.rules` → **Publish** (khoá truy cập từ client; bot dùng Admin SDK nên không bị ảnh hưởng).
4. ⚙️ **Project settings → Service accounts → Generate new private key** → tải file JSON về, đổi tên thành
   `serviceAccountKey.json` và đặt **cạnh `index.js`**.
   File này đã nằm trong `.gitignore` — **đừng commit, đừng gửi cho ai.**

### 2. Cấu hình `.env`
```env
DISCORD_TOKEN=...
CLIENT_ID=...
FIREBASE_SERVICE_ACCOUNT=./serviceAccountKey.json   # hoặc dán nguyên JSON / base64
GEMINI_API_KEY=...
OPENROUTER_API_KEY=...
```

Discord Developer Portal → Bot → bật **Message Content Intent**.

### 3. Chạy
```bash
npm install
npm run setup        # deploy slash commands + start
```
Log đúng sẽ có:
```
[DB] Firebase đã khởi tạo (project: ten-project)
[DB] ✅ Firestore sẵn sàng
```

Nếu thấy `❌ Không kết nối được Firestore` → thường là chưa tạo Firestore Database (bước 1.2) hoặc sai project.

## 💎 Đổi Gold lấy Crystal Minecraft
`/shop` → tab **💎 Crystal**: bán Crystal của server TownyRPG (100 Gold) và CrystalSMP (10 Gold). Người chơi liên kết
 tài khoản qua DiscordSRV; plugin **KoraBridge** ([repo riêng](https://github.com/RageOfFire/KoraBridge)) nhận đơn từ bot và phát Crystal trong game.

Hạn mức mua chọn được theo **ngày / tuần / tháng** cho từng server (`EXCHANGE_PERIOD_*` trong `.env`).

Cài đặt, giao thức và các đảm bảo an toàn: [`docs/MINECRAFT_BRIDGE.md`](docs/MINECRAFT_BRIDGE.md).

## 🧪 Test
```bash
npm test
```
Chạy trên Firestore giả, không cần Firebase thật — kiểm tra lớp lưu trữ, các hàm cốt lõi của game và nghiệp vụ đổi Crystal.

## 🚚 Chuyển dữ liệu cũ từ Supabase
Chỉ cần nếu bot đã có người chơi trên Supabase. Thêm tạm `SUPABASE_URL` + `SUPABASE_KEY` (service_role) vào `.env`:
```bash
node scripts/migrate-supabase-to-firestore.js --dry-run   # xem sẽ chuyển bao nhiêu dòng
node scripts/migrate-supabase-to-firestore.js             # chuyển thật (chạy lại nhiều lần vẫn an toàn)
```

Chuyển: người chơi, túi đồ, trang bị, guild, chuyến explore, cài đặt AI, lịch sử chat.
Không chuyển các thứ tạm thời (trận đang đánh, duel, dungeon, boss đang diễn ra).

## 💸 Hạn mức miễn phí của Firestore
Standard edition, mỗi ngày: **50.000 lượt đọc · 20.000 lượt ghi · 20.000 lượt xoá**, 1 GiB lưu trữ, reset lúc nửa đêm giờ Pacific.
Vượt hạn mức thì cần bật billing cho project (trả theo mức dùng thêm). Xem số liệu dùng ở Firebase Console → Firestore → Usage.
Bảng xếp hạng `/top` được cache 60 giây để tránh đọc cả collection `players` mỗi lần bấm trang.

## 📁 Cấu trúc
```
index.js                  entry point (load lệnh + event)
slashcommands/rpg/        các lệnh RPG & minigame
slashcommands/ai.js chat.js
events/                   xử lý nút bấm (combat, duel, boss, guild, dungeon, top) + chatbot
util/firestore.js         lớp lưu trữ Firestore (query builder)
util/db.js                helper dữ liệu người chơi, EXP, leaderboard
database/                 mô tả collection, firestore.rules, SQL Supabase cũ (legacy)
scripts/                  migrate Supabase → Firestore
docs/                     tài liệu cầu nối Minecraft (plugin KoraBridge ở repo riêng)
tests/                    test tự động
```
(`commands/`, `handlers/` và các lệnh slash cũ trong `slashcommands/fun|info|talk` là code gốc của bot, được giữ lại nhưng không còn được nạp.)

## Getting started

### Required

* [Discord.js](https://discord.js.org/#/).
* [DotENV](https://www.npmjs.com/package/dotenv).
* [Axios](https://www.npmjs.com/package/axios).
* [OpenAI](https://platform.openai.com/docs/introduction) (Optional)

### Installed

```sh
npm i
```

### Setup

* Get your bot TOKEN in [here](https://discord.com/developers/applications)!
* Get API Key [here](https://rapidapi.com/waifuai/api/waifu/)!
* If using the OpenAI API you will need to get the API in [here](https://platform.openai.com/account/api-keys)
* Copy **.env.example** and rename it to **.env** right in the place have file name **index.js**!
* In **.env** edit:

```sh
TOKEN=your-discord-bot-token
RAPIAPI=your-api-key
PREFIX=a-prefix-to-use-command
OPENAI_API_KEY=your-openai-api-key
```

### Run

```sh
npm start
```

### Run [Docker](https://www.docker.com/)

* Build project:
```sh
npm run build
```
* Start project:
```sh
npm run docker
```

## Support

![GitHub issues](https://img.shields.io/github/issues/RageOfFire/KoraBot)
![GitHub pull requests](https://img.shields.io/github/issues-pr/RageOfFire/KoraBot)

## Author

* [RageOfFire](https://github.com/RageOfFire)
