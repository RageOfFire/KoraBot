#!/usr/bin/env node
/**
 * Chuyển dữ liệu từ Supabase (Postgres) sang Firestore — chạy MỘT LẦN.
 *
 *   node scripts/migrate-supabase-to-firestore.js --dry-run   # chỉ đếm, không ghi
 *   node scripts/migrate-supabase-to-firestore.js             # ghi thật
 *
 * Cần trong .env:
 *   SUPABASE_URL, SUPABASE_KEY (service_role)   ← chỉ dùng cho script này
 *   + cấu hình Firebase như bot (FIREBASE_SERVICE_ACCOUNT hoặc serviceAccountKey.json)
 *
 * Không cần cài @supabase/supabase-js — đọc qua REST API (PostgREST).
 * An toàn khi chạy lại: ghi theo kiểu upsert nên không bị nhân đôi dữ liệu.
 *
 * Chỉ chuyển dữ liệu bền vững. Các bảng tạm thời (trận /fight đang đánh, duel, dungeon,
 * lời mời guild, boss đang diễn ra) không chuyển vì sẽ tự hết hạn.
 */

'use strict';

require('dotenv').config();

const TABLES = [
  { name: 'players',             order: 'user_id' },
  { name: 'inventory',           order: 'id' },
  { name: 'equipment_inventory', order: 'id' },
  { name: 'guilds',              order: 'id' },
  { name: 'guild_members',       order: 'id' },
  { name: 'explore_jobs',        order: 'id' },
  { name: 'bot_config',          order: 'key' },
  { name: 'chat_history',        order: 'conversation_key' },
];

async function readPage({ url, key, fetchImpl, table, order, offset, limit }) {
  const endpoint =
    `${url.replace(/\/+$/, '')}/rest/v1/${table}?select=*&order=${order}.asc&limit=${limit}&offset=${offset}`;
  const res = await fetchImpl(endpoint, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!res.ok) {
    throw new Error(`Supabase "${table}": HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  }
  return res.json();
}

async function migrate({
  url, key, dryRun = false, pageSize = 1000, fetchImpl = fetch, log = console.log,
} = {}) {
  if (!url || !key) throw new Error('Thiếu SUPABASE_URL / SUPABASE_KEY trong .env');
  const { db } = require('../util/firestore');

  const summary = {};
  for (const t of TABLES) {
    let offset = 0;
    let total = 0;
    for (;;) {
      const rows = await readPage({ url, key, fetchImpl, table: t.name, order: t.order, offset, limit: pageSize });
      if (!rows.length) break;

      if (!dryRun) {
        const { error } = await db.from(t.name).upsert(rows);
        if (error) throw new Error(`Ghi "${t.name}" vào Firestore lỗi: ${error.message}`);
      }
      total += rows.length;
      offset += rows.length;
      if (rows.length < pageSize) break;
    }
    summary[t.name] = total;
    log(`  ${t.name.padEnd(20)} ${String(total).padStart(6)} dòng ${dryRun ? '(dry-run, chưa ghi)' : '→ Firestore'}`);
  }
  return summary;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  console.log(dryRun ? '🔎 DRY-RUN — chỉ đếm dữ liệu, không ghi gì\n' : '🚚 Đang chuyển dữ liệu Supabase → Firestore\n');

  try {
    require('../util/firestore').init();
    await migrate({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_KEY, dryRun });
  } catch (err) {
    console.error('\n❌', err.message);
    process.exit(1);
  }
  console.log(dryRun
    ? '\nXong dry-run. Chạy lại không kèm --dry-run để ghi thật.'
    : '\n✅ Xong. Mở Firebase Console → Firestore để kiểm tra, rồi chạy bot như bình thường.');
  process.exit(0);
}

if (require.main === module) main();

module.exports = { migrate, TABLES };
