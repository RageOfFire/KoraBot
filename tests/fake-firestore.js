/**
 * Firestore giả (in-memory) dùng cho test — mô phỏng đúng các ràng buộc của
 * firebase-admin mà adapter phải tuân thủ:
 *  - create() lỗi code 6 nếu doc đã tồn tại; update() lỗi code 5 nếu chưa có
 *  - cấm giá trị undefined, cấm mảng lồng trực tiếp trong mảng
 *  - runTransaction() chạy tuần tự (giả lập cách Firestore retry khi tranh chấp)
 *  - đếm số lần đọc/ghi để test hiệu năng (free tier tính theo số doc đọc/ghi)
 */

'use strict';

const clone = (v) => structuredClone(v);

function validate(value, where = 'data', inArray = false) {
  if (value === undefined) throw new Error(`Firestore: giá trị undefined tại ${where}`);
  if (Array.isArray(value)) {
    if (inArray) throw new Error(`Firestore: không hỗ trợ mảng lồng mảng tại ${where}`);
    value.forEach((v, i) => validate(v, `${where}[${i}]`, true));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) validate(v, `${where}.${k}`, false);
  }
}

class Snap {
  constructor(id, data, ref) { this.id = id; this._d = data; this.exists = data !== undefined; this.ref = ref; }
  data() { return this._d === undefined ? undefined : clone(this._d); }
}

class DocRef {
  constructor(fs, col, id) { this.fs = fs; this.col = col; this.id = id; }
  get _store() { return this.fs._col(this.col); }
  async get() {
    this.fs.stats.reads++;
    return new Snap(this.id, this._store.get(this.id), this);
  }
  async set(data) { validate(data); this.fs.stats.writes++; this._store.set(this.id, clone(data)); }
  async create(data) {
    validate(data);
    if (this._store.has(this.id)) throw Object.assign(new Error(`6 ALREADY_EXISTS: ${this.col}/${this.id}`), { code: 6 });
    this.fs.stats.writes++;
    this._store.set(this.id, clone(data));
  }
  async update(patch) {
    validate(patch, 'patch');
    if (!Object.keys(patch).length) throw new Error('Firestore: update() cần ít nhất 1 field');
    if (!this._store.has(this.id)) throw Object.assign(new Error(`5 NOT_FOUND: ${this.col}/${this.id}`), { code: 5 });
    this.fs.stats.writes++;
    this._store.set(this.id, { ...this._store.get(this.id), ...clone(patch) });
  }
  async delete() { this.fs.stats.writes++; this._store.delete(this.id); }
}

class FakeQuery {
  constructor(fs, col, conds = []) { this.fs = fs; this.col = col; this.conds = conds; }
  where(field, op, value) { return new FakeQuery(this.fs, this.col, [...this.conds, { field, op, value }]); }
  async get() {
    const docs = [];
    for (const [id, data] of this.fs._col(this.col)) {
      const ok = this.conds.every(({ field, op, value }) => {
        const v = data[field];
        if (op === '==') return v === value;
        if (op === 'in') return value.includes(v);
        if (op === '>=') return v !== undefined && v >= value;
        if (op === '<')  return v !== undefined && v < value;
        throw new Error(`fake: toán tử chưa hỗ trợ ${op}`);
      });
      if (ok) docs.push(new Snap(id, data, new DocRef(this.fs, this.col, id)));
    }
    this.fs.stats.reads += Math.max(1, docs.length);
    return { docs, size: docs.length, empty: docs.length === 0 };
  }
}

class FakeCollection extends FakeQuery {
  constructor(fs, col) { super(fs, col, []); }
  doc(id) { return new DocRef(this.fs, this.col, String(id)); }
}

class FakeFirestore {
  constructor() {
    this.cols = new Map();
    this.stats = { reads: 0, writes: 0 };
    this._lock = Promise.resolve();
  }
  _col(name) { if (!this.cols.has(name)) this.cols.set(name, new Map()); return this.cols.get(name); }
  settings() {}
  collection(name) { return new FakeCollection(this, name); }
  resetStats() { this.stats = { reads: 0, writes: 0 }; }
  count(col) { return this._col(col).size; }
  dump(col) { return Object.fromEntries([...this._col(col)].map(([k, v]) => [k, clone(v)])); }

  // Mô phỏng transaction của Firestore: ghi được gom lại và chỉ áp dụng khi callback kết thúc
  // thành công (nếu callback throw/return sớm thì không ghi gì), cấm đọc sau khi đã ghi,
  // và các transaction chạy tuần tự (thay cho cơ chế tự retry khi tranh chấp).
  runTransaction(fn) {
    const run = this._lock.then(async () => {
      const ops = [];
      let wrote = false;
      const t = {
        get: async (ref) => {
          if (wrote) throw new Error('Firestore transactions require all reads to be executed before all writes.');
          return ref.get();
        },
        set:    (ref, data)  => { wrote = true; ops.push(() => ref.set(data));    return t; },
        create: (ref, data)  => { wrote = true; ops.push(() => ref.create(data)); return t; },
        update: (ref, patch) => { wrote = true; ops.push(() => ref.update(patch)); return t; },
        delete: (ref)        => { wrote = true; ops.push(() => ref.delete());     return t; },
      };
      const result = await fn(t);
      for (const op of ops) await op();
      return result;
    });
    this._lock = run.catch(() => {});
    return run;
  }
}

module.exports = FakeFirestore;
