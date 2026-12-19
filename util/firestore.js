/**
 * FIRESTORE ADAPTER
 * -----------------------------------------------------------------------------
 * Lớp lưu trữ của KoraBot trên Firebase Firestore (NoSQL).
 *
 * Toàn bộ code game dùng cú pháp query kiểu supabase-js
 *   db.from('players').select('*').eq('user_id', id).maybeSingle()
 * file này hiện thực cú pháp đó trên Firestore, nên đổi database không cần
 * sửa logic ở từng command/event.
 *
 * Mỗi "bảng" cũ = 1 collection. Những điểm khác SQL được xử lý ở đây:
 *  - Khoá tự nhiên (user_id, key, ...) dùng luôn làm document ID  → đọc 1 lần, tự đảm bảo unique
 *  - Cột `id` kiểu số (BIGSERIAL cũ) vẫn có: cấp bằng bộ đếm trong collection `_counters`
 *  - DEFAULT của cột (hp=100, buff_exp=1.0, ...) được điền khi insert
 *  - ON DELETE CASCADE được mô phỏng khi delete (xem CONFIG[...].cascade)
 *  - Thời gian lưu dạng chuỗi ISO (giống cách code cũ đang đọc/ghi)
 *  - Lọc/sắp xếp/phân trang phức tạp làm phía client sau khi lọc bằng điều kiện "==" → không
 *    cần tạo composite index nào trên Firebase
 *
 * Giới hạn so với SQL (cố ý): không có transaction giữa nhiều bảng; update là
 * "đọc rồi ghi" như code cũ vẫn đang làm.
 */

'use strict';

const fs   = require('fs');
const path = require('path');

// ─── Kết nối Firestore ────────────────────────────────────────────────────────

let _fs = null;
let _projectId = null;

function readServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (raw && raw.trim()) {
    const v = raw.trim();
    if (v.startsWith('{')) return JSON.parse(v);                          // JSON dán thẳng
    if (fs.existsSync(v)) return JSON.parse(fs.readFileSync(v, 'utf8')); // đường dẫn file
    try {                                                                  // base64 của file JSON
      const j = JSON.parse(Buffer.from(v, 'base64').toString('utf8'));
      if (j && j.private_key) return j;
    } catch { /* rơi xuống lỗi bên dưới */ }
    throw new Error('FIREBASE_SERVICE_ACCOUNT không phải đường dẫn file / JSON / base64 hợp lệ');
  }
  const def = path.join(process.cwd(), 'serviceAccountKey.json');
  if (fs.existsSync(def)) return JSON.parse(fs.readFileSync(def, 'utf8'));
  return null;
}

function init() {
  if (_fs) return _fs;

  const { initializeApp, getApps, cert } = require('firebase-admin/app');
  const { getFirestore }                 = require('firebase-admin/firestore');

  const sa = readServiceAccount();
  if (!sa && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    throw new Error(
      'Thiếu thông tin đăng nhập Firebase. Đặt FIREBASE_SERVICE_ACCOUNT=<đường dẫn file JSON> ' +
      'trong .env (hoặc để file serviceAccountKey.json cạnh index.js).'
    );
  }

  const app = getApps().length ? getApps()[0] : initializeApp(sa ? { credential: cert(sa) } : undefined);
  _projectId = sa?.project_id ?? app.options?.projectId ?? null;

  _fs = getFirestore(app);
  _fs.settings({ ignoreUndefinedProperties: true });
  return _fs;
}

const fsdb = () => _fs || init();

/** Dùng cho test: gắn Firestore giả. */
function _setFirestore(instance) { _fs = instance; }
function projectId() { return _projectId; }

/** Kiểm tra nhanh kết nối + đã tạo Firestore Database chưa. */
async function ping() {
  try {
    await fsdb().collection('_meta').doc('ping').get();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message, code: e.code };
  }
}

// ─── Khai báo collection ──────────────────────────────────────────────────────

const now = () => new Date().toISOString();

/**
 * key     : cột tạo thành document ID (unique tự nhiên). Không có key → docId = String(id)
 * ids     : có cột `id` số tự tăng không
 * touch   : tự cập nhật updated_at khi update (thay cho trigger SQL)
 * cascade : khi xoá dòng cha thì xoá dòng con (child.fk == parent[from])
 */
const CONFIG = {
  players: {
    key: ['user_id'], ids: false, touch: true,
    cascade: [
      { table: 'inventory',           fk: 'user_id', from: 'user_id' },
      { table: 'equipment_inventory', fk: 'user_id', from: 'user_id' },
      { table: 'explore_jobs',        fk: 'user_id', from: 'user_id' },
    ],
    defaults: () => ({
      hp: 100, max_hp: 100, attack: 12, defense: 5, level: 1, exp: 0, exp_needed: 100, gold: 50,
      created_at: now(), updated_at: now(),
      last_daily: null, daily_streak: 0, guild_id: null, last_fight: null,
      stat_kills: 0, stat_deaths: 0, stat_boss_hits: 0, stat_duel_wins: 0, stat_duel_loss: 0,
      stat_gold_earned: 0, stat_gold_spent: 0,
      equip_weapon: null, equip_armor: null, equip_accessory: null,
      last_gamble: null, stat_gamble_win: 0, stat_gamble_loss: 0,
      stat_trivia_win: 0, stat_trivia_gold: 0, stat_dungeon_clear: 0,
      equipped_skill_id: null,
    }),
  },
  inventory:           { key: ['user_id', 'item_id'], ids: true, defaults: () => ({ quantity: 1 }) },
  equipment_inventory: { key: ['user_id', 'item_id'], ids: true, defaults: () => ({ obtained_at: now() }) },
  explore_jobs:        { key: ['user_id'], ids: true, defaults: () => ({ collected: false, result: null }) },
  skill_unlocks:      { key: ['user_id', 'skill_id'], ids: true, defaults: () => ({ unlocked_at: now() }) },
  duel_sessions:       { ids: true, defaults: () => ({ message_id: null, status: 'pending', state: null, created_at: now() }) },
  boss_events: {
    ids: true,
    cascade: [{ table: 'boss_participants', fk: 'boss_id', from: 'id' }],
    defaults: () => ({ emoji: '👹', message_id: null, status: 'active', item_rewards: [], created_at: now(), expires_at: null }),
  },
  boss_participants:   { key: ['boss_id', 'user_id'], ids: true, defaults: () => ({ damage: 0 }) },
  guilds: {
    ids: true,
    cascade: [
      { table: 'guild_members', fk: 'guild_id', from: 'id' },
      { table: 'guild_invites', fk: 'guild_id', from: 'id' },
    ],
    defaults: () => ({
      description: '', bank: 0, buff_atk: 0, buff_def: 0, buff_exp: 1.0, level: 1, exp: 0,
      created_at: now(), buff_expires_at: null,
    }),
  },
  guild_members:       { key: ['user_id'], ids: true, defaults: () => ({ role: 'member', joined_at: now() }) },
  guild_invites:       { key: ['guild_id', 'user_id'], ids: true, defaults: () => ({ expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString() }) },
  bot_config:          { key: ['key'], ids: false, defaults: () => ({}) },
  combat_sessions:     { key: ['user_id'], ids: false, defaults: () => ({ created_at: now() }) },
  chat_history:        { key: ['conversation_key'], ids: false, defaults: () => ({ messages: [], updated_at: now() }) },
  dungeon_sessions: {
    ids: true,
    cascade: [{ table: 'dungeon_members', fk: 'session_id', from: 'id' }],
    defaults: () => ({ message_id: null, status: 'waiting', room: 0, state: null, created_at: now() }),
  },
  dungeon_members:     { key: ['session_id', 'user_id'], ids: true, defaults: () => ({ action: null }) },

  // ── Cầu nối Minecraft (xem util/exchange.js) ──
  mc_links:       { key: ['server', 'discord_id'], ids: false, defaults: () => ({ updated_at: now() }) },
  mc_claims:      { ids: true, defaults: () => ({ status: 'pending', lease_until: null, attempts: 0, completed_at: null, error: null, created_at: now() }) },
  exchange_usage: { key: ['user_id', 'server', 'period'], ids: false, defaults: () => ({ amount: 0 }) },
};

// Các cột số nguyên dạng khoá — nếu lỡ truyền chuỗi "12" thì ép về số 12.
// (user_id/channel_id... là snowflake > 2^53 nên TUYỆT ĐỐI không ép)
const NUMERIC_COLS = new Set(['id', 'guild_id', 'boss_id', 'session_id']);

// ─── Tiện ích ─────────────────────────────────────────────────────────────────

const isNum = (col) => NUMERIC_COLS.has(col);
function coerce(col, val) {
  if (isNum(col) && typeof val === 'string' && /^\d+$/.test(val)) return Number(val);
  return val;
}

function strip(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj ?? {})) if (v !== undefined) out[k] = coerce(k, v);
  return out;
}

const isAlreadyExists = (e) => e && (e.code === 6 || e.code === 'already-exists' || /ALREADY_EXISTS/.test(e.message ?? ''));
const isNotFound      = (e) => e && (e.code === 5 || e.code === 'not-found' || /NOT_FOUND/.test(e.message ?? ''));

function docIdOf(cfg, row) {
  if (cfg.key) {
    for (const c of cfg.key) {
      if (row[c] === undefined || row[c] === null) throw new Error(`Thiếu cột khoá "${c}"`);
    }
    return cfg.key.map((c) => String(row[c])).join(':');
  }
  if (row.id === undefined || row.id === null) throw new Error('Thiếu cột khoá "id"');
  return String(row.id);
}

// Bộ đếm id số (thay BIGSERIAL)
async function nextId(table) {
  const dbi = fsdb();
  const ref = dbi.collection('_counters').doc(table);
  return dbi.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const n = (snap.exists ? (snap.data().value ?? 0) : 0) + 1;
    t.set(ref, { value: n });
    return n;
  });
}
async function bumpCounter(table, id) {
  const dbi = fsdb();
  const ref = dbi.collection('_counters').doc(table);
  await dbi.runTransaction(async (t) => {
    const snap = await t.get(ref);
    const cur = snap.exists ? (snap.data().value ?? 0) : 0;
    if (id > cur) t.set(ref, { value: id });
  });
}

// So sánh giá trị (dùng cho filter/order phía client)
function cmpVal(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : a > b ? 1 : 0;
}

function likeRegex(pattern, flags) {
  const re = String(pattern)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/%/g, '.*')
    .replace(/_/g, '.');
  return new RegExp(`^${re}$`, flags);
}

function matches(row, f) {
  const v = row[f.col] ?? null;
  let r;
  switch (f.op) {
    case 'eq':    r = v === (f.val ?? null); break;
    case 'neq':   r = v !== (f.val ?? null); break;
    case 'is':    r = v === (f.val ?? null); break;
    case 'in':    r = Array.isArray(f.val) && f.val.includes(v); break;
    case 'gt':    r = v !== null && v > f.val; break;
    case 'gte':   r = v !== null && v >= f.val; break;
    case 'lt':    r = v !== null && v < f.val; break;
    case 'lte':   r = v !== null && v <= f.val; break;
    case 'like':  r = typeof v === 'string' && likeRegex(f.val).test(v); break;
    case 'ilike': r = typeof v === 'string' && likeRegex(f.val, 'i').test(v); break;
    default: throw new Error(`Toán tử chưa hỗ trợ: ${f.op}`);
  }
  return f.neg ? !r : r;
}

function parseOr(str) {
  return String(str).split(',').map((part) => {
    const [col, op, ...rest] = part.trim().split('.');
    let val = rest.join('.');
    if (op === 'is') val = val === 'null' ? null : val === 'true' ? true : val === 'false' ? false : val;
    return { col, op, val: coerce(col, val) };
  });
}

// ─── Query builder (giống supabase-js) ───────────────────────────────────────

class Query {
  constructor(table) {
    this.table = table;
    this.cfg = CONFIG[table];
    if (!this.cfg) throw new Error(`Collection "${table}" chưa được khai báo trong util/firestore.js`);

    this.action    = 'select';
    this.cols      = '*';
    this.filters   = [];
    this.orGroups  = [];
    this.orders    = [];
    this.rangeFrom = null;
    this.rangeTo   = null;
    this.limitN    = null;
    this.mode      = 'many';   // many | single | maybe
    this.payload   = null;
    this.returning = false;
    this.wantCount = false;
  }

  // ---- khai báo thao tác ----
  select(cols = '*', opts = {}) {
    this.cols = cols || '*';
    if (this.action !== 'select') this.returning = true;
    if (opts && opts.count) this.wantCount = true;
    return this;
  }
  insert(rows)               { this.action = 'insert'; this.payload = rows; return this; }
  update(patch)              { this.action = 'update'; this.payload = patch; return this; }
  upsert(rows /*, opts */)   { this.action = 'upsert'; this.payload = rows;  return this; }
  delete()                   { this.action = 'delete'; return this; }

  // ---- bộ lọc ----
  _f(col, op, val, neg = false) { this.filters.push({ col, op, val: coerce(col, val), neg }); return this; }
  eq(c, v)    { return this._f(c, 'eq', v); }
  neq(c, v)   { return this._f(c, 'neq', v); }
  gt(c, v)    { return this._f(c, 'gt', v); }
  gte(c, v)   { return this._f(c, 'gte', v); }
  lt(c, v)    { return this._f(c, 'lt', v); }
  lte(c, v)   { return this._f(c, 'lte', v); }
  like(c, v)  { return this._f(c, 'like', v); }
  ilike(c, v) { return this._f(c, 'ilike', v); }
  is(c, v)    { return this._f(c, 'is', v); }
  in(c, vals) { return this._f(c, 'in', (vals ?? []).map((v) => coerce(c, v))); }
  not(c, op, v) { return this._f(c, op, v, true); }
  or(str)     { this.orGroups.push(parseOr(str)); return this; }

  // ---- sắp xếp / phân trang ----
  order(col, opts = {}) { this.orders.push({ col, asc: opts.ascending !== false }); return this; }
  range(from, to)       { this.rangeFrom = from; this.rangeTo = to; return this; }
  limit(n)              { this.limitN = n; return this; }
  single()              { this.mode = 'single'; return this; }
  maybeSingle()         { this.mode = 'maybe';  return this; }

  // ---- thenable ----
  then(onFulfilled, onRejected) { return this._run().then(onFulfilled, onRejected); }
  catch(fn)                      { return this._run().catch(fn); }
  finally(fn)                    { return this._run().finally(fn); }

  async _run() {
    try {
      return await this._exec();
    } catch (e) {
      console.error(`[DB] ${this.action} ${this.table}:`, e.message);
      return { data: null, error: { message: e.message, code: e.code ?? null, details: null, hint: null }, count: null };
    }
  }

  async _exec() {
    switch (this.action) {
      case 'select': return this._result(await this._entries());
      case 'insert': return this._insert(false);
      case 'upsert': return this._insert(true);
      case 'update': return this._update();
      case 'delete': return this._delete();
      default: throw new Error(`Thao tác không hợp lệ: ${this.action}`);
    }
  }

  // ---- đọc ----
  _col() { return fsdb().collection(this.table); }

  /** Trả về docRef nếu filter chỉ là eq trên đúng các cột khoá → khỏi phải query. */
  _directRef() {
    const keyCols = this.cfg.key ?? ['id'];
    if (!this.filters.length || this.orGroups.length) return null;
    if (!this.filters.every((f) => f.op === 'eq' && !f.neg && f.val !== null && f.val !== undefined && keyCols.includes(f.col))) return null;
    const map = {};
    for (const f of this.filters) map[f.col] = f.val;
    if (!keyCols.every((c) => map[c] !== undefined)) return null;
    return this._col().doc(docIdOf(this.cfg, map));
  }

  async _query(filters) {
    const col = this._col();
    const eqMap = {};
    for (const f of filters) {
      if (f.op === 'eq' && !f.neg && f.val !== null && f.val !== undefined) eqMap[f.col] = f.val;
    }

    // 1) Truy cập thẳng document nếu đủ cột khoá
    const keyCols = this.cfg.key ?? ['id'];
    if (keyCols.every((c) => eqMap[c] !== undefined)) {
      const snap = await col.doc(docIdOf(this.cfg, eqMap)).get();
      return snap.exists ? [{ docId: snap.id, row: snap.data() }] : [];
    }

    // 2) Query bằng điều kiện "==" / "in" (không cần composite index)
    let q = col;
    let native = 0;
    for (const [c, v] of Object.entries(eqMap)) { q = q.where(c, '==', v); native++; }

    const inF = filters.find((f) => f.op === 'in' && !f.neg && Array.isArray(f.val) && f.val.length > 0 && f.val.length <= 30);
    if (inF) { q = q.where(inF.col, 'in', inF.val); native++; }

    // like 'abc%' đứng một mình → dùng range theo tiền tố
    if (!native && filters.length === 1 && filters[0].op === 'like' && !filters[0].neg) {
      const prefix = String(filters[0].val).split(/[%_]/)[0];
      if (prefix) q = q.where(filters[0].col, '>=', prefix).where(filters[0].col, '<', prefix + '\uf8ff');
    }

    const snap = await q.get();
    return snap.docs.map((d) => ({ docId: d.id, row: d.data() }));
  }

  /** Lấy các document khớp toàn bộ điều kiện (đã lọc phía client cho chắc), chưa sắp xếp. */
  async _entries() {
    const branches = this.orGroups.length ? this.orGroups[0] : [null];
    const seen = new Map();
    for (const b of branches) {
      const filters = b ? [...this.filters, b] : this.filters;
      for (const e of await this._query(filters)) if (!seen.has(e.docId)) seen.set(e.docId, e);
    }
    return [...seen.values()].filter((e) =>
      this.filters.every((f) => matches(e.row, f)) &&
      this.orGroups.every((g) => g.some((f) => matches(e.row, f)))
    );
  }

  _sort(entries) {
    const orders = this.orders;
    return entries.sort((a, b) => {
      for (const o of orders) {
        const av = a.row[o.col] ?? null;
        const bv = b.row[o.col] ?? null;
        if (av === null && bv === null) continue;
        let c;
        if (av === null) c = 1;            // ASC: null cuối  | DESC (đảo dấu): null đầu — giống Postgres
        else if (bv === null) c = -1;
        else c = cmpVal(av, bv);
        if (!o.asc) c = -c;
        if (c) return c;
      }
      // mặc định: theo id số tăng dần (thứ tự tạo)
      const ai = a.row.id, bi = b.row.id;
      if (typeof ai === 'number' && typeof bi === 'number') return ai - bi;
      return cmpVal(a.docId, b.docId);
    });
  }

  _project(row) {
    if (!this.cols || this.cols === '*') return { ...row };
    const out = {};
    for (const k of this.cols.split(',').map((s) => s.trim()).filter(Boolean)) {
      out[k] = row[k] === undefined ? null : row[k];
    }
    return out;
  }

  _result(entries) {
    const total = entries.length;
    let list = this._sort([...entries]);
    if (this.rangeFrom !== null) list = list.slice(this.rangeFrom, this.rangeTo + 1);
    if (this.limitN !== null)    list = list.slice(0, this.limitN);
    const rows  = list.map((e) => this._project(e.row));
    const count = this.wantCount ? total : null;

    if (this.mode === 'single') {
      if (rows.length === 1) return { data: rows[0], error: null, count };
      return { data: null, count, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows`, hint: null } };
    }
    if (this.mode === 'maybe') {
      if (rows.length <= 1) return { data: rows[0] ?? null, error: null, count };
      return { data: null, count, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows`, hint: null } };
    }
    return { data: rows, error: null, count };
  }

  _mutationResult(entries) {
    if (!this.returning) return { data: null, error: null, count: null };
    return this._result(entries);
  }

  // ---- ghi ----
  async _insert(isUpsert) {
    const { cfg, table } = this;
    const list = Array.isArray(this.payload) ? this.payload : [this.payload];
    const out = [];

    for (const raw of list) {
      const clean = strip(raw);
      const full  = { ...cfg.defaults(), ...clean };

      let docId, existing = null;
      if (cfg.key) {
        docId = docIdOf(cfg, full);
      } else {
        if (full.id == null) {
          if (isUpsert) throw new Error(`upsert vào "${table}" cần có id`);
          full.id = await nextId(table);
        } else {
          await bumpCounter(table, full.id);
        }
        docId = String(full.id);
      }
      const ref = this._col().doc(docId);

      if (isUpsert) {
        const snap = await ref.get();
        if (snap.exists) existing = snap.data();
      }

      if (existing) {
        const patch = { ...clean };
        delete patch.id;                                  // giữ id cũ
        if (cfg.touch && !('updated_at' in patch)) patch.updated_at = now();
        if (Object.keys(patch).length) await ref.update(patch);
        out.push({ docId, row: { ...existing, ...patch } });
        continue;
      }

      if (cfg.ids && cfg.key) {
        if (full.id == null) full.id = await nextId(table);
        else await bumpCounter(table, full.id);
      }

      try {
        await ref.create(full);
      } catch (e) {
        if (!isAlreadyExists(e)) throw e;
        if (!isUpsert) {
          throw Object.assign(new Error(`duplicate key value violates unique constraint on "${table}" (${docId})`), { code: '23505' });
        }
        // race: vừa có người tạo → chuyển sang update
        const patch = { ...clean }; delete patch.id;
        if (Object.keys(patch).length) await ref.update(patch);
        const snap = await ref.get();
        out.push({ docId, row: snap.data() });
        continue;
      }
      out.push({ docId, row: full });
    }
    return this._mutationResult(out);
  }

  async _update() {
    const { cfg } = this;
    const patch = strip(this.payload);
    if (cfg.touch && !('updated_at' in patch)) patch.updated_at = now();
    delete patch.id;
    const hasFields = Object.keys(patch).length > 0;

    // Nhanh: update thẳng theo khoá, không cần đọc (nếu không cần trả dữ liệu)
    const direct = this._directRef();
    if (direct && !this.returning) {
      if (hasFields) {
        try { await direct.update(patch); } catch (e) { if (!isNotFound(e)) throw e; }
      }
      return { data: null, error: null, count: null };
    }

    const entries = await this._entries();
    if (hasFields) await Promise.all(entries.map((e) => this._col().doc(e.docId).update(patch)));
    return this._mutationResult(entries.map((e) => ({ docId: e.docId, row: { ...e.row, ...patch } })));
  }

  async _delete() {
    const { cfg } = this;
    const direct = this._directRef();
    if (direct && !this.returning && !cfg.cascade) {
      await direct.delete();
      return { data: null, error: null, count: null };
    }

    const entries = await this._entries();
    await Promise.all(entries.map((e) => this._col().doc(e.docId).delete()));

    for (const e of entries) {
      for (const rule of cfg.cascade ?? []) {
        if (e.row[rule.from] === undefined || e.row[rule.from] === null) continue;
        await new Query(rule.table).eq(rule.fk, e.row[rule.from]).delete();
      }
    }
    return this._mutationResult(entries);
  }
}

// ─── API xuất ra ──────────────────────────────────────────────────────────────

const db = {
  from: (table) => new Query(table),
  rpc: () => { throw new Error('rpc() không được hỗ trợ trên Firestore'); },
};

/** Document ID của một dòng (dùng khi cần transaction nhiều document, vượt khả năng của db.from()). */
const docId = (table, row) => docIdOf(CONFIG[table], row);

module.exports = { db, init, ping, projectId, _setFirestore, CONFIG, getFirestore: fsdb, docId };
