/**
 * EXCHANGE — bán Crystal của server Minecraft bằng Gold trong /shop.
 *
 * Nguyên tắc: bot là nguồn sự thật của Gold. Server Minecraft chỉ nhận "phiếu" (claim),
 * phát thưởng rồi báo lại. Luồng của một đơn:
 *
 *   mua (trừ Gold + tạo phiếu, 1 transaction)  →  pending
 *   plugin hỏi bot, nhận phiếu                 →  processing (có hạn "lease")
 *   plugin giao xong, ack "done"               →  done
 *   plugin ack "failed" / quá hạn              →  refunded (hoàn Gold + hoàn hạn mức ngày)
 *
 * Mọi bước đổi tiền đều chạy trong transaction Firestore để 2 lần bấm cùng lúc không thể
 * tiêu quá số Gold đang có hay vượt hạn mức ngày.
 */

'use strict';

const { db, getFirestore, docId } = require('./firestore');

const HOUR = 3_600_000;
const CLAIM_TTL_MS = 24 * HOUR;       // phiếu không giao được sau 24h → hoàn Gold
const LEASE_MS     = 2 * 60_000;      // plugin giữ phiếu 2 phút; quá hạn thì phát lại cho lần hỏi sau
const TZ_OFFSET_H  = 7;               // "hôm nay" tính theo giờ Việt Nam (UTC+7)

// ─── Cấu hình bán hàng ────────────────────────────────────────────────────────

function limitFromEnv(name, fallback) {
  const v = process.env[name];
  if (v === undefined || v === '') return fallback;
  if (String(v).toLowerCase() === 'unlimited') return Infinity;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/**
 * Chu kỳ tính hạn mức. Mốc làm mới theo giờ Việt Nam (UTC+7):
 *   day   = mỗi ngày lúc 00:00
 *   week  = mỗi tuần, bắt đầu thứ Hai 00:00
 *   month = mỗi tháng, ngày 1 lúc 00:00
 */
const PERIODS = {
  day:   { label: 'Hôm nay',   word: 'ngày' },
  week:  { label: 'Tuần này',  word: 'tuần' },
  month: { label: 'Tháng này', word: 'tháng' },
};
const PERIOD_ALIASES = {
  day: 'day', daily: 'day', ngay: 'day', 'ngày': 'day',
  week: 'week', weekly: 'week', tuan: 'week', 'tuần': 'week',
  month: 'month', monthly: 'month', thang: 'month', 'tháng': 'month',
};

function parsePeriod(value, fallback = 'day') {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const p = PERIOD_ALIASES[String(value).trim().toLowerCase()];
  if (!p) {
    console.warn(`[Exchange] Chu kỳ hạn mức "${value}" không hợp lệ (dùng day | week | month) — dùng mặc định "${fallback}".`);
    return fallback;
  }
  return p;
}

/**
 * goldPerCrystal : giá. maxPerOrder: tối đa mỗi lần mua.
 * limit + limitPeriod: tối đa Crystal / người / chu kỳ (ngày, tuần hoặc tháng).
 * Đổi bằng .env: EXCHANGE_LIMIT_TOWNYRPG=50 (hoặc "unlimited") và EXCHANGE_PERIOD_TOWNYRPG=week
 */
const OFFERS = {
  townyrpg: {
    id: 'townyrpg', name: 'TownyRPG', emoji: '🏰',
    goldPerCrystal: 100, maxPerOrder: 10,
    limit: limitFromEnv('EXCHANGE_LIMIT_TOWNYRPG', 10),
    limitPeriod: parsePeriod(process.env.EXCHANGE_PERIOD_TOWNYRPG),
  },
  crystalsmp: {
    id: 'crystalsmp', name: 'CrystalSMP', emoji: '💎',
    goldPerCrystal: 10, maxPerOrder: 100,
    limit: limitFromEnv('EXCHANGE_LIMIT_CRYSTALSMP', 100),
    limitPeriod: parsePeriod(process.env.EXCHANGE_PERIOD_CRYSTALSMP),
  },
};

/** Mỗi server có secret riêng: MC_SECRET_TOWNYRPG, MC_SECRET_CRYSTALSMP. Không có secret = server tắt. */
const secretOf  = (server) => (process.env[`MC_SECRET_${String(server).toUpperCase()}`] || '').trim();
const isEnabled = (server) => !!OFFERS[server] && secretOf(server).length > 0;

// ─── Thời gian (có thể thay trong test) ───────────────────────────────────────

let clock = () => Date.now();
const _setClock = (fn) => { clock = fn ?? (() => Date.now()); };
const iso = (t) => new Date(t).toISOString();

/** Khoá của chu kỳ chứa thời điểm t, tính theo giờ VN: "2026-12-09" | "2026-W50" (tuần ISO, thứ Hai đầu tuần) | "2026-12". */
function periodKey(period, t = clock()) {
  const d = new Date(t + TZ_OFFSET_H * HOUR);
  if (period === 'month') return d.toISOString().slice(0, 7);
  if (period === 'week') {
    const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7));            // thứ Năm của tuần này quyết định năm ISO
    const week = Math.ceil(((x - Date.UTC(x.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
    return `${x.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
  }
  return d.toISOString().slice(0, 10);
}

/** Thời điểm (epoch ms) chu kỳ kế tiếp bắt đầu, tức lúc hạn mức được làm mới. */
function nextResetAt(period, t = clock()) {
  const d = new Date(t + TZ_OFFSET_H * HOUR);
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  let startVN;
  if (period === 'month')     startVN = Date.UTC(y, m + 1, 1);
  else if (period === 'week') startVN = Date.UTC(y, m, day + (8 - (d.getUTCDay() || 7)));   // thứ Hai kế tiếp
  else                        startVN = Date.UTC(y, m, day + 1);
  return startVN - TZ_OFFSET_H * HOUR;
}

// ─── Thông báo cho người chơi (bot gắn hàm DM ở index.js) ────────────────────

let notifier = null;
const setNotifier = (fn) => { notifier = fn; };
async function notify(userId, text) {
  if (!notifier) return;
  try { await notifier(userId, text); } catch { /* DM bị chặn: bỏ qua */ }
}

const fail = (code, message, extra = {}) => ({ ok: false, error: code, message, ...extra });

// Gợi ý "có phiếu đang chờ không" — để plugin hỏi liên tục mà không tốn lượt đọc Firestore khi không có gì.
// (Bot chạy một tiến trình nên mọi phiếu đều do chính nó tạo; sweeper định kỳ quét thật để làm mới.)
const dirty = Object.fromEntries(Object.keys(OFFERS).map((s) => [s, true]));
const refreshDirty = (rows) => { for (const s of Object.keys(OFFERS)) dirty[s] = rows.some((r) => r.server === s); };

// ─── Liên kết Discord ↔ Minecraft (plugin đẩy từ DiscordSRV sang) ─────────────

const UUID_RE      = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SNOWFLAKE_RE = /^\d{15,25}$/;

function cleanLink(l) {
  const discord_id = String(l?.discord_id ?? '').trim();
  const uuid       = String(l?.uuid ?? '').trim().toLowerCase();
  if (!SNOWFLAKE_RE.test(discord_id) || !UUID_RE.test(uuid)) return null;
  const name = l?.name == null ? null : String(l.name).trim().slice(0, 32) || null;
  return { discord_id, uuid, name };
}

async function getLink(server, discordId) {
  const { data } = await db.from('mc_links').select('*').eq('server', server).eq('discord_id', String(discordId)).maybeSingle();
  return data;
}

/**
 * Đồng bộ TOÀN BỘ danh sách liên kết của một server.
 * - `digest` (chuỗi bất kỳ do plugin tính): nếu trùng lần trước thì bỏ qua, chỉ tốn 1 lượt đọc.
 * - Chỉ ghi những dòng thực sự thay đổi (tiết kiệm hạn mức ghi của Firestore).
 * - Danh sách rỗng KHÔNG xoá gì trừ khi allowEmpty=true (tránh xoá sạch khi DiscordSRV chưa nạp xong).
 */
async function syncLinks(server, rawLinks, { digest = null, allowEmpty = false, force = false } = {}) {
  if (!OFFERS[server]) throw Object.assign(new Error('bad_server'), { code: 'bad_server' });

  const digestKey = `mc_links_digest_${server}`;
  if (digest && !force) {
    const { data } = await db.from('bot_config').select('value').eq('key', digestKey).maybeSingle();
    if (data?.value === digest) return { unchanged: true, upserted: 0, removed: 0, skipped: 0 };
  }

  const incoming = new Map();
  let skipped = 0;
  for (const raw of Array.isArray(rawLinks) ? rawLinks : []) {
    const c = cleanLink(raw);
    if (!c) { skipped++; continue; }
    incoming.set(c.discord_id, c);
  }
  if (incoming.size === 0 && !allowEmpty) return { refused: true, upserted: 0, removed: 0, skipped };

  const { data: existing } = await db.from('mc_links').select('*').eq('server', server);
  const current = new Map((existing ?? []).map((r) => [r.discord_id, r]));

  let upserted = 0;
  let removed = 0;
  const writes = [];
  for (const [id, c] of incoming) {
    const cur = current.get(id);
    if (cur && cur.uuid === c.uuid && (cur.name ?? null) === c.name) continue;
    writes.push(db.from('mc_links').upsert({ server, ...c, updated_at: iso(clock()) }, { onConflict: 'server,discord_id' }).then(() => { upserted++; }));
  }
  for (const id of current.keys()) {
    if (!incoming.has(id)) writes.push(db.from('mc_links').delete().eq('server', server).eq('discord_id', id).then(() => { removed++; }));
  }
  await Promise.all(writes);

  if (digest) await db.from('bot_config').upsert({ key: digestKey, value: digest }, { onConflict: 'key' });
  return { upserted, removed, skipped };
}

// ─── Mua Crystal ──────────────────────────────────────────────────────────────

/**
 * Trừ Gold, tăng hạn mức ngày và tạo phiếu — tất cả trong MỘT transaction.
 * Trả về { ok:true, claim } hoặc { ok:false, error, message, ... } (không throw).
 */
async function purchaseCrystals({ userId, server, amount }) {
  const offer = OFFERS[server];
  if (!offer)              return fail('bad_server', 'Server không hợp lệ.');
  if (!isEnabled(server))  return fail('disabled', `Server **${offer.name}** chưa được kết nối với bot.`);
  if (!Number.isInteger(amount) || amount < 1) return fail('bad_amount', 'Số lượng phải là số nguyên từ 1 trở lên.');
  if (amount > offer.maxPerOrder) return fail('too_many', `Mỗi lần mua tối đa **${offer.maxPerOrder}** Crystal.`, { max: offer.maxPerOrder });

  const cost = amount * offer.goldPerCrystal;
  const f    = getFirestore();
  const t0   = clock();
  const period = periodKey(offer.limitPeriod, t0);

  const pRef = f.collection('players').doc(docId('players', { user_id: userId }));
  const lRef = f.collection('mc_links').doc(docId('mc_links', { server, discord_id: userId }));
  const uRef = f.collection('exchange_usage').doc(docId('exchange_usage', { user_id: userId, server, period }));
  const cRef = f.collection('_counters').doc('mc_claims');

  try {
    return await f.runTransaction(async (tx) => {
      // Firestore: phải đọc hết rồi mới ghi
      const pSnap = await tx.get(pRef);
      const lSnap = await tx.get(lRef);
      const uSnap = await tx.get(uRef);
      const cSnap = await tx.get(cRef);

      if (!pSnap.exists) return fail('no_player', 'Bạn chưa có nhân vật. Dùng `/fight` để tạo.');
      if (!lSnap.exists) return fail('not_linked', `Bạn chưa liên kết tài khoản Minecraft trên **${offer.name}**.`);

      const player = pSnap.data();
      const link   = lSnap.data();
      const used   = uSnap.exists ? (uSnap.data().amount ?? 0) : 0;
      const remaining = Math.max(0, offer.limit - used);

      if (amount > remaining) {
        const when = `Hạn mức làm mới <t:${Math.floor(nextResetAt(offer.limitPeriod, t0) / 1000)}:R>.`;
        const msg = remaining === 0
          ? `Bạn đã dùng hết hạn mức ${PERIODS[offer.limitPeriod].word} này (**${offer.limit}** Crystal ${offer.name}). ${when}`
          : `${PERIODS[offer.limitPeriod].label} bạn chỉ còn mua được **${remaining}** Crystal ${offer.name}. ${when}`;
        return fail('period_limit', msg, { remaining, limit: offer.limit, period: offer.limitPeriod });
      }
      const gold = player.gold ?? 0;
      if (gold < cost) return fail('no_gold', `Không đủ Gold! Cần **${cost.toLocaleString()}**, bạn có **${gold.toLocaleString()}**.`, { need: cost, have: gold });

      const n = (cSnap.exists ? (cSnap.data().value ?? 0) : 0) + 1;
      const claim = {
        id: n, server, user_id: userId, discord_id: userId,
        uuid: link.uuid, mc_name: link.name ?? null,
        amount, cost, period,
        status: 'pending', lease_until: null, attempts: 0, completed_at: null, error: null,
        created_at: iso(t0), expires_at: iso(t0 + CLAIM_TTL_MS),
      };

      tx.update(pRef, { gold: gold - cost, stat_gold_spent: (player.stat_gold_spent ?? 0) + cost, updated_at: iso(t0) });
      tx.set(uRef, { user_id: userId, server, period, amount: used + amount, updated_at: iso(t0) });
      tx.set(cRef, { value: n });
      tx.create(f.collection('mc_claims').doc(String(n)), claim);
      return { ok: true, claim, goldLeft: gold - cost };
    }).then((r) => { if (r.ok) dirty[server] = true; return r; });
  } catch (e) {
    console.error('[Exchange] purchase lỗi:', e.message);
    return fail('internal', 'Có lỗi hệ thống khi tạo đơn, chưa trừ Gold. Thử lại sau.');
  }
}

/** Câu trả lời hiển thị cho người chơi sau khi mua. */
function purchaseMessage(result, server, amount) {
  const offer = OFFERS[server];
  if (result.ok) {
    const c = result.claim;
    return `✅ Đã đặt **${amount} Crystal ${offer.name}** (đơn #${c.id}) — trừ **${c.cost.toLocaleString()} Gold**, còn **${result.goldLeft.toLocaleString()}**.\n` +
           `Crystal sẽ được cộng cho **${c.mc_name ?? 'tài khoản đã liên kết'}** trong khoảng 1 phút, bot sẽ nhắn tin khi xong.\n` +
           `_Nếu sau 24 giờ chưa giao được, Gold sẽ tự động được hoàn lại._`;
  }
  if (result.error === 'not_linked') {
    return `❌ ${result.message}\nVào game gõ \`/discord link\` để lấy mã, rồi nhắn mã đó cho bot DiscordSRV của server. Xong quay lại đây mua nhé.`;
  }
  return `❌ ${result.message}`;
}

// ─── Giao phiếu cho plugin ────────────────────────────────────────────────────

const publicClaim = (c) => ({
  id: c.id, discord_id: c.discord_id, uuid: c.uuid, mc_name: c.mc_name, amount: c.amount,
  created_at: c.created_at, expires_at: c.expires_at, attempts: c.attempts,
});

/** Plugin hỏi: có phiếu nào cho server này không? Phiếu được "thuê" 2 phút để không phát đôi. */
async function leasePending(server, { limit = 20 } = {}) {
  if (!OFFERS[server]) return [];
  if (!dirty[server]) return [];                                  // không có gì → không tốn lượt đọc

  const { data } = await db.from('mc_claims').select('*').in('status', ['pending', 'processing']);
  const rows = data ?? [];
  refreshDirty(rows);

  const t = clock();
  const candidates = rows
    .filter((r) => r.server === server && Date.parse(r.expires_at) > t)
    .filter((r) => r.status === 'pending' || Date.parse(r.lease_until) <= t)
    .sort((a, b) => a.id - b.id)
    .slice(0, limit);

  const f = getFirestore();
  const leased = [];
  for (const c of candidates) {
    const ref = f.collection('mc_claims').doc(String(c.id));
    const got = await f.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const cur = snap.data();
      const ok = cur.status === 'pending' || (cur.status === 'processing' && Date.parse(cur.lease_until) <= t);
      if (!ok) return null;
      const upd = { status: 'processing', lease_until: iso(t + LEASE_MS), attempts: (cur.attempts ?? 0) + 1 };
      tx.update(ref, upd);
      return { ...cur, ...upd };
    });
    if (got) leased.push(publicClaim(got));
  }
  return leased;
}

/** Hoàn tiền một phiếu (idempotent). Không hoàn phiếu đã giao. */
async function refundClaim(id, reason) {
  const f    = getFirestore();
  const cRef = f.collection('mc_claims').doc(String(id));
  return f.runTransaction(async (tx) => {
    const cSnap = await tx.get(cRef);
    if (!cSnap.exists) return fail('not_found', 'Không có phiếu này.');
    const claim = cSnap.data();
    if (claim.status === 'refunded') return { ok: true, duplicate: true, claim };
    if (claim.status === 'done')     return fail('already_done', 'Phiếu đã giao, không thể hoàn.', { claim });

    const pRef = f.collection('players').doc(docId('players', { user_id: claim.user_id }));
    const uRef = f.collection('exchange_usage').doc(docId('exchange_usage', { user_id: claim.user_id, server: claim.server, period: claim.period }));
    const pSnap = await tx.get(pRef);
    const uSnap = await tx.get(uRef);

    const t = iso(clock());
    tx.update(cRef, { status: 'refunded', error: reason ?? null, completed_at: t, lease_until: null });
    if (pSnap.exists) {
      const p = pSnap.data();
      tx.update(pRef, { gold: (p.gold ?? 0) + claim.cost, stat_gold_spent: Math.max(0, (p.stat_gold_spent ?? 0) - claim.cost), updated_at: t });
    }
    if (uSnap.exists) {
      tx.set(uRef, { ...uSnap.data(), amount: Math.max(0, (uSnap.data().amount ?? 0) - claim.amount), updated_at: t });
    }
    return { ok: true, claim: { ...claim, status: 'refunded', error: reason ?? null } };
  });
}

const REASONS = { expired: 'quá thời hạn giao', 'link-mismatch': 'tài khoản Minecraft đã đổi liên kết', 'delivery-failed': 'server không giao được' };

function refundText(claim, reason) {
  const offer = OFFERS[claim.server];
  const why = reason ? ` (${REASONS[reason] ?? reason})` : '';
  return `↩️ **Đơn #${claim.id}** (${claim.amount} Crystal ${offer?.name ?? claim.server}) không giao được${why}. Đã hoàn **${claim.cost.toLocaleString()} Gold** cho bạn.`;
}

/**
 * Plugin báo kết quả. status: 'done' | 'failed'. Idempotent: báo lại nhiều lần không hoàn/cộng đôi.
 * Trả { ok, duplicate? } hoặc { ok:false, error } với error ∈ not_found | forbidden | already_refunded | bad_status.
 */
async function ackClaim({ server, id, status, error = null, note = null }) {
  if (status !== 'done' && status !== 'failed') return fail('bad_status', 'status phải là "done" hoặc "failed".');

  const { data: claim } = await db.from('mc_claims').select('*').eq('id', Number(id)).maybeSingle();
  if (!claim)                  return fail('not_found', 'Không có phiếu này.');
  if (claim.server !== server) return fail('forbidden', 'Phiếu thuộc server khác.');

  if (status === 'failed') {
    const r = await refundClaim(id, error || 'delivery-failed');
    if (!r.ok) return r;
    if (!r.duplicate) notify(claim.user_id, refundText(claim, error || 'delivery-failed'));
    return { ok: true, duplicate: !!r.duplicate };
  }

  // done
  const f    = getFirestore();
  const cRef = f.collection('mc_claims').doc(String(id));
  const res = await f.runTransaction(async (tx) => {
    const snap = await tx.get(cRef);
    const cur = snap.data();
    if (cur.status === 'done')     return { ok: true, duplicate: true };
    if (cur.status === 'refunded') return fail('already_refunded', 'Phiếu đã được hoàn tiền trước khi plugin báo giao — cần admin kiểm tra.', { claim: cur });
    tx.update(cRef, { status: 'done', completed_at: iso(clock()), lease_until: null, error: null, note: note ?? null });
    return { ok: true, duplicate: false, claim: { ...cur, status: 'done' } };
  });

  if (res.ok && !res.duplicate) {
    const offer = OFFERS[server];
    notify(claim.user_id, `💎 **Đơn #${claim.id}** hoàn tất! **${claim.amount} Crystal** đã được cộng cho **${claim.mc_name ?? 'bạn'}** trên **${offer.name}**.`);
    if (note) console.warn(`[Exchange] Đơn #${id} (${server}) ack kèm ghi chú: ${note}`);
  }
  if (!res.ok && res.error === 'already_refunded') {
    console.error(`[Exchange] ⚠️ Đơn #${id} (${server}): plugin báo đã giao nhưng phiếu đã hoàn tiền — người chơi có thể nhận cả Crystal lẫn Gold hoàn lại.`);
  }
  return res;
}

/** Hoàn tiền các phiếu quá hạn (pending, hoặc processing đã hết lease). */
async function sweepExpired() {
  const { data } = await db.from('mc_claims').select('*').in('status', ['pending', 'processing']);
  const rows = data ?? [];
  refreshDirty(rows);

  const t = clock();
  let refunded = 0;
  for (const c of rows) {
    const expired   = Date.parse(c.expires_at) <= t;
    const leaseOver = c.status === 'pending' || Date.parse(c.lease_until) <= t;
    if (!expired || !leaseOver) continue;
    const r = await refundClaim(c.id, 'expired');
    if (r.ok && !r.duplicate) { refunded++; notify(c.user_id, refundText(c, 'expired')); }
  }
  return refunded;
}

function startSweeper(intervalMs = 5 * 60_000) {
  const h = setInterval(() => { sweepExpired().catch((e) => console.error('[Exchange] sweeper:', e.message)); }, intervalMs);
  if (h.unref) h.unref();
  return h;
}

// ─── Dữ liệu cho tab /shop ────────────────────────────────────────────────────

async function getShopStatus(userId) {
  const t = clock();
  return Promise.all(Object.values(OFFERS).map(async (offer) => {
    const period = periodKey(offer.limitPeriod, t);
    const [link, usage] = await Promise.all([
      getLink(offer.id, userId),
      db.from('exchange_usage').select('amount').eq('user_id', userId).eq('server', offer.id).eq('period', period).maybeSingle().then((r) => r.data),
    ]);
    const used = usage?.amount ?? 0;
    return {
      offer, enabled: isEnabled(offer.id), link, used,
      remaining: Math.max(0, offer.limit - used),
      label: PERIODS[offer.limitPeriod].label,
      resetAt: nextResetAt(offer.limitPeriod, t),
    };
  }));
}

module.exports = {
  OFFERS, CLAIM_TTL_MS, LEASE_MS,
  PERIODS, parsePeriod, periodKey, nextResetAt,
  isEnabled, secretOf,
  getLink, syncLinks,
  purchaseCrystals, purchaseMessage,
  leasePending, ackClaim, refundClaim, sweepExpired, startSweeper,
  getShopStatus, setNotifier, _setClock,
};
