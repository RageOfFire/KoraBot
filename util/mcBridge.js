/**
 * MC BRIDGE — HTTP API cho plugin Minecraft (KoraBridge).
 * Plugin chủ động gọi ra (pull), nên server Minecraft không cần mở port.
 *
 * Xác thực: header  Authorization: Bearer <secret của server đó>
 *   Mỗi server có secret riêng (MC_SECRET_TOWNYRPG, MC_SECRET_CRYSTALSMP). Server được xác định
 *   TỪ TOKEN, không tin tham số client gửi → server này không thể đụng phiếu của server kia.
 *
 *   GET  /mc/health                → { ok, server, time, rate }
 *   POST /mc/links                 → { action:"sync", links:[{discord_id,uuid,name}], digest?, allow_empty? }
 *   GET  /mc/claims                → { claims:[...] }   (phiếu pending, được "thuê" 2 phút)
 *   POST /mc/claims/:id/ack        → { status:"done"|"failed", error?, note? }
 *
 * Chi tiết giao thức: docs/MINECRAFT_BRIDGE.md
 */

'use strict';

const http   = require('http');
const crypto = require('crypto');
const exchange = require('./exchange');

const MAX_BODY = 1_000_000; // 1 MB (đủ cho vài nghìn liên kết)

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

/** Trả về id server khớp với token, hoặc null. So sánh hằng-thời-gian. */
function authServer(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
  if (!m) return null;
  const given = sha(m[1].trim());
  let found = null;
  for (const id of Object.keys(exchange.OFFERS)) {
    if (!exchange.isEnabled(id)) continue;
    if (crypto.timingSafeEqual(given, sha(exchange.secretOf(id)))) found = id; // không break: thời gian không phụ thuộc vị trí
  }
  return found;
}

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

const httpError = (status, code, message) => Object.assign(new Error(message || code), { status, code });

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {                 // vẫn đọc hết (không lưu) để còn trả được 413 cho client
        tooLarge = true;
        chunks.length = 0;
        if (size > MAX_BODY * 50) req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (tooLarge) return reject(httpError(413, 'payload_too_large', 'Body quá lớn'));
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(httpError(400, 'invalid_json', 'Body không phải JSON hợp lệ')); }
    });
    req.on('error', reject);
  });
}

const ACK_STATUS = { not_found: 404, forbidden: 403, already_refunded: 409, already_done: 409, bad_status: 400 };

async function route(req, res, server) {
  const url = new URL(req.url, 'http://bridge');
  const p = url.pathname.replace(/\/+$/, '') || '/';

  if (req.method === 'GET' && p === '/mc/health') {
    const o = exchange.OFFERS[server];
    return send(res, 200, { ok: true, server, time: new Date().toISOString(), rate: { gold_per_crystal: o.goldPerCrystal, limit: Number.isFinite(o.limit) ? o.limit : null, limit_period: o.limitPeriod } });
  }

  if (req.method === 'GET' && p === '/mc/claims') {
    const claims = await exchange.leasePending(server);
    return send(res, 200, { claims });
  }

  if (req.method === 'POST' && p === '/mc/links') {
    const body = await readJson(req);
    if (body.server !== undefined && body.server !== server) throw httpError(403, 'forbidden', 'server trong body không khớp token');
    if (body.action !== 'sync') throw httpError(400, 'bad_action', 'Chỉ hỗ trợ action "sync"');
    if (!Array.isArray(body.links)) throw httpError(400, 'bad_links', '"links" phải là mảng');
    const r = await exchange.syncLinks(server, body.links, { digest: body.digest ?? null, allowEmpty: body.allow_empty === true, force: body.force === true });
    return send(res, 200, { ok: true, ...r });
  }

  const ack = /^\/mc\/claims\/(\d+)\/ack$/.exec(p);
  if (req.method === 'POST' && ack) {
    const body = await readJson(req);
    if (body.server !== undefined && body.server !== server) throw httpError(403, 'forbidden', 'server trong body không khớp token');
    const r = await exchange.ackClaim({ server, id: Number(ack[1]), status: body.status, error: body.error ?? null, note: body.note ?? null });
    if (r.ok) return send(res, 200, { ok: true, duplicate: !!r.duplicate });
    return send(res, ACK_STATUS[r.error] ?? 500, { ok: false, error: r.error, message: r.message });
  }

  throw httpError(404, 'not_found', 'Không có endpoint này');
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const server = authServer(req);
      if (!server) return send(res, 401, { ok: false, error: 'unauthorized' });
      await route(req, res, server);
    } catch (e) {
      if (e.status) return send(res, e.status, { ok: false, error: e.code, message: e.message });
      console.error('[MC] lỗi xử lý request:', e);
      send(res, 500, { ok: false, error: 'internal' });
    }
  });
}

/** Chỉ bật khi có ít nhất một MC_SECRET_*. */
function start({ env = process.env, log = console } = {}) {
  const enabled = Object.keys(exchange.OFFERS).filter(exchange.isEnabled);
  if (!enabled.length) {
    log.log('[MC] Cầu nối Minecraft đang tắt (chưa đặt MC_SECRET_TOWNYRPG / MC_SECRET_CRYSTALSMP trong .env).');
    return null;
  }
  const port = Number(env.MC_BRIDGE_PORT || 3030);
  const host = env.MC_BRIDGE_HOST || '0.0.0.0';
  const srv = createServer();
  srv.on('error', (e) => log.error(`[MC] ❌ Không mở được cầu nối trên ${host}:${port}: ${e.message}`));
  srv.listen(port, host, () => log.log(`[MC] Cầu nối Minecraft lắng nghe ${host}:${port} — server: ${enabled.join(', ')}`));
  return srv;
}

module.exports = { createServer, start, authServer };
