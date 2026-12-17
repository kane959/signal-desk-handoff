'use strict';

const { DatabaseSync } = require('node:sqlite');
const { createHmac, randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const { Declined, priceUnits } = require('./provider');

class Problem extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function check(valid, msg) {
  if (!valid) throw new Problem(422, msg);
}
const CHOICE='@pick';
function formatPlan(input, ceiling) {
  check(input && typeof input === 'object', '请填写套餐。');
  const { amount } = input;
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  check(input.chooseService === undefined || typeof input.chooseService === 'boolean', '请选择兑换方式。');
  const service = input.chooseService ? CHOICE : 'fixed';
  const cap = priceUnits(input.maxPrice);
  check(label && label.length <= 36 && !/[\x00-\x1f\x7f]/.test(label), '请填写 1 至 36 个字符的套餐名称。');
  check(cap !== null && cap > 0 && cap <= ceiling, '模拟限额须大于零且不超过 ' + ceiling/10000 + '，最多四位小数。');
  check(Number.isInteger(amount) && amount >= 1 && amount <= 50, '每次可生成 1 至 50 张卡密。');
  return { label, service, cap, amount };
}
function makeCode(flexible) {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const digits = Array.from(randomBytes(20), byte => letters[byte % 32]).join('');
  return (flexible?'PK-':'SD-') + digits.match(/.{4}/g).join('-');
}
const sample = { label: '演示套餐 · 单次领取', service: 'fixed', cap: 1000 };
const reasonText = {
  unavailable: '该套餐暂不可用，卡密仍可用。请稍后再试。',
  account: '服务暂不可用，卡密仍可用。请联系发卡方。'
};
function createDesk({filename, secret, allocate, catalog, ceiling=1000000, dailyLimit=0, now=Date.now}) {
  const db = new DatabaseSync(filename);
  const mac = (kind, value) => createHmac('sha256',secret).update(kind + '|' + value).digest('hex');
  const key = Buffer.from(mac('numbers','v1'), 'hex');
  const codeHash = code => mac('code', code.replace(/[-\s]+/g, '').toUpperCase());
  const get = (q,...p) => db.prepare(q).get(...p);
  const run = (q,...p) => db.prepare(q).run(...p);
  const rows = (q,...p) => db.prepare(q).all(...p);
  const transaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) { db.exec('ROLLBACK'); throw err; }
  };
  function encrypt(id, phone) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm',key,iv);
    cipher.setAAD(Buffer.from(id));
    const text = Buffer.concat([cipher.update(phone,'utf8'), cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),text]).toString('base64');
  }
  function decrypt(id, value) {
    const bytes = Buffer.from(value,'base64');
    const cipher = createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
    cipher.setAAD(Buffer.from(id));
    cipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8');
  }
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS identity (id INTEGER PRIMARY KEY CHECK(id=1), fingerprint TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cards (
      id INTEGER PRIMARY KEY, digest TEXT UNIQUE NOT NULL, hint TEXT NOT NULL, label TEXT NOT NULL,
      service TEXT NOT NULL, cap INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('available','pending','review','redeemed','void')),
      created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, owner TEXT UNIQUE NOT NULL, card INTEGER REFERENCES cards(id),
      state TEXT NOT NULL CHECK(state IN ('pending','review','assigned','declined','released','closed','expired')),
      created INTEGER NOT NULL, reason TEXT, phone TEXT, expires INTEGER, cost INTEGER, ref TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS order_services (
      id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE, code TEXT NOT NULL, name TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS card_order ON orders(card);
    CREATE INDEX IF NOT EXISTS card_hint ON cards(hint);
    CREATE INDEX IF NOT EXISTS card_state ON cards(state);
    CREATE INDEX IF NOT EXISTS expiry ON orders(state,expires);
    CREATE INDEX IF NOT EXISTS order_time ON orders(created);
  `);
  const fingerprint = mac('db', 'signal-desk-local-v1');
  run('INSERT OR IGNORE INTO identity VALUES(1,?)',fingerprint);
  if (get('SELECT fingerprint FROM identity').fingerprint !== fingerprint) {
    db.close();
    throw new Error('本地数据密钥不匹配。请恢复与数据库配对的 preview.key。');
  }
  function maintain() {
    const time = now();
    transaction(() => {
      run("UPDATE orders SET phone=NULL,state='expired' WHERE state='assigned' AND expires<=?",time);
      // Do not replay an interrupted allocation. Leave it for manual review.
      run("UPDATE orders SET state='review',reason='uncertain' WHERE state='pending' AND created<=?", time - 60000);
      run("UPDATE cards SET state='review' WHERE state='pending' AND id IN (SELECT card FROM orders WHERE state='review')");
      run("DELETE FROM orders WHERE card IS NULL AND created<?", time - 86400000);
    });
  }
  maintain();
  function issue(input) {
    const plan = formatPlan(input, ceiling);
    return transaction(() => Array.from({length:plan.amount}, () => {
      const code = makeCode(plan.service===CHOICE);
      const { lastInsertRowid } = run(`INSERT INTO cards(digest,hint,label,service,cap,state,created)
        VALUES(?,?,?,?,?,'available',?)`,codeHash(code),code.slice(-4),plan.label,plan.service,
        plan.cap,now());
      return { id:lastInsertRowid, code };
    }));
  }
  function attemptsToday(time) {
    const offset=8*3600000;
    const start=Math.floor((time+offset)/86400000)*86400000-offset;
    return get('SELECT COUNT(*) AS n FROM orders WHERE card IS NOT NULL AND created>=? AND created<?',start,start+86400000).n;
  }
  function checkBudget(time) {
    if (dailyLimit && attemptsToday(time)>=dailyLimit)
      throw new Problem(429,'今日兑换次数已达上限。卡密仍可用，请在北京时间零点后重试。');
  }
  async function choices(code,refresh=false) {
    check(typeof code==='string' && code.length<=64 && /^PK[A-Z2-9]{20}$/.test(code.replace(/[-\s]/g,'').toUpperCase()),'请检查自选卡密。');
    const plan=get('SELECT service,cap,state FROM cards WHERE digest=?',codeHash(code));
    if (!plan || plan.service!==CHOICE) throw new Problem(404,'没有找到这张自选卡。');
    if (plan.state!=='available') throw new Problem(409,'卡密不可用或已提交，请返回原页面查看订单。');
    if (plan.cap>ceiling) throw new Problem(409,'套餐已暂停，卡密尚未使用。');
    checkBudget(now());
    let services;
    try {services=await catalog(plan.cap,refresh);}
    catch {throw new Problem(409,'暂时无法获取套餐列表。卡密仍可用。');}
    if (!Array.isArray(services) || !services.length) throw new Problem(409,'当前没有可选套餐，卡密仍可用。请稍后再试。');
    return services;
  }
  function inventory(page=1, {query='',state=''}={}) {
    check(['','available','pending','review','redeemed','void'].includes(state),'请选择有效的卡密状态。');
    check(typeof query==='string' && (!query || /^(?:[A-Za-z0-9]{4}|[a-fA-F0-9]{16})$/.test(query)),
      '请输入 16 位订单号或卡密后 4 位。');
    maintain();
    const counts = Object.fromEntries(rows('SELECT state,COUNT(*) AS total FROM cards GROUP BY state').map(r=>[r.state,r.total]));
    const byOrder = query.length===16;
    const conditions=[], params=[];
    if (state) {conditions.push('c.state=?');params.push(state);}
    if (byOrder) {conditions.push('o.id=?');params.push(query.toLowerCase());}
    else if (query) {conditions.push('c.hint=?');params.push(query.toUpperCase());}
    const where = conditions.length ? ' WHERE '+conditions.join(' AND ') : '';
    const latest = '(SELECT max(oi.rowid) FROM orders oi WHERE oi.card=c.id)';
    const join = byOrder ? ' JOIN orders o ON o.card=c.id' : ' LEFT JOIN orders o ON o.rowid='+latest;
    const total = get(`SELECT COUNT(*) AS n FROM cards c${byOrder?join:''}${where}`,...params).n;
    const pages = Math.max(1,Math.ceil(total/15));
    const current = Math.min(page,pages);
    const cards = rows(`SELECT c.id,c.hint,c.label,c.service,c.cap,c.state,c.created,o.id AS orderId,
      o.state AS orderState,o.reason,o.created AS ordered,o.cost,o.ref,os.code AS picked,os.name AS pickedName,
      ${byOrder?'o.rowid <> '+latest:'0'} AS historical
      FROM cards c${join} LEFT JOIN order_services os ON os.id=o.id${where}
      ORDER BY c.id DESC LIMIT 15 OFFSET ?`,...params,(current-1)*15);
    return {counts,total,cards,page:current,pages,dailyLimit,attempts:dailyLimit?attemptsToday(now()):0};
  }
  function change(id, action, orderId) {
    return transaction(() => {
      if (action === 'void') {
        if (!run("UPDATE cards SET state='void' WHERE id=? AND state='available'",id).changes)
          throw new Problem(409,'卡密状态已变更，请刷新。');
      } else {
        check(['release','close'].includes(action) && typeof orderId === 'string','请选择有效的核对结果。');
        const release = action === 'release';
        const updated = run("UPDATE orders SET state=? WHERE id=? AND card=? AND state='review'",
          release ? 'released' : 'closed', orderId, id);
        if (!updated.changes || !run("UPDATE cards SET state=? WHERE id=? AND state='review'",
          release ? 'available' : 'void',id).changes) throw new Problem(409,'订单已更新，请刷新。');
      }
      return {ok:true};
    });
  }
  function receipt(owner) {
    const row = get(`SELECT o.id,o.state,o.reason,o.expires,o.phone,o.card,c.label,os.name AS pickedName
      FROM orders o LEFT JOIN cards c ON o.card=c.id LEFT JOIN order_services os ON os.id=o.id WHERE o.owner=?`,owner);
    if (!row) throw new Problem(404, '没有找到该订单。');
    const { id,expires } = row;
    if (row.state==='assigned' && expires<=now()) {
      run("UPDATE orders SET state='expired',phone=NULL WHERE id=?",id);
      row.state='expired';
    }
    const plan = row.card === null ? sample : row;
    const result = { id, state:row.state, label:plan.label, demo:true, expires };
    if (row.pickedName) result.label=plan.label+' · '+row.pickedName;
    if (row.state === 'assigned') result.phone = decrypt(id,row.phone);
    if (row.state === 'declined') result.message = reasonText[row.reason] || reasonText.account;
    return result;
  }
  function ownerOf(token) {
    if (typeof token!=='string' || !/^[0-9a-f]{64}$/.test(token)) throw new Problem(403,'缺少有效的订单凭证。');
    return mac('receipt',token);
  }
  async function redeem(code, token, selected) {
    const owner = ownerOf(token);
    check(typeof code==='string' && code.length<=64 && /^[a-zA-Z0-9\s-]+$/.test(code),'请检查卡密，输入完整的字母和数字。');
    const normalized = code.replace(/[-\s]/g,'').toUpperCase();
    const isDemo = normalized === 'DEMO2026READY';
    const digest = codeHash(normalized);
    let choice;
    if (normalized.startsWith('PK') && !get('SELECT 1 FROM orders WHERE owner=?',owner)) {
      check(typeof selected==='string' && /^[a-zA-Z]{2,4}$/.test(selected),'请先选择套餐。');
      choice=(await choices(code,true)).find(s=>s.code===selected);
      if (!choice) throw new Problem(409,'该选项已变更。请刷新套餐列表，卡密仍可用。');
    }
    const claim = transaction(() => {
      const previous = get(`SELECT o.id,o.card,c.digest FROM orders o LEFT JOIN cards c ON c.id=o.card WHERE owner=?`,owner);
      if (previous) {
        if (previous.card === null ? isDemo : previous.digest === digest) return null;
        throw new Problem(409,'当前订单已经绑定其他卡密，请返回后重试。');
      }
      const plan = isDemo ? sample : get('SELECT * FROM cards WHERE digest=?',digest);
      if (!plan) throw new Problem(404,'未找到卡密，请核对后重新输入。');
      const created=now();
      if (!isDemo) {
        if (plan.service===CHOICE) {
          check(choice,'请选择要兑换的套餐。');
          plan.service=choice.code;
        }
        if (plan.cap > ceiling)
          throw new Problem(409,'套餐暂停分配，卡密尚未使用。请联系发卡方。');
        if (!run("UPDATE cards SET state='pending' WHERE id=? AND state='available'",plan.id).changes)
          throw new Problem(409,'这张卡密已使用、已停用或正在处理中。请返回原页面查看。');
        checkBudget(created);
      }
      const id = randomBytes(8).toString('hex');
      run("INSERT INTO orders(id,owner,card,state,created) VALUES(?,?,?,'pending',?)",id,owner,plan.id??null,created);
      if (choice) run('INSERT INTO order_services(id,code,name) VALUES(?,?,?)',id,choice.code,choice.name);
      return {plan,id};
    });
    if (!claim) return receipt(owner);
    const {plan,id} = claim;
    let result;
    try {
      result = await allocate(plan);
      if (!/^\+120255501\d{2}$/.test(result?.phone) ||
          !Number.isSafeInteger(result.expires) || result.expires <= now() ||
          !Number.isSafeInteger(result.cost) || result.cost < 0 || result.cost > plan.cap)
        throw new Error('演示结果无效。');
      const encrypted = encrypt(id,result.phone);
      transaction(() => {
        const update = run(`UPDATE orders SET state='assigned',phone=?,expires=?,cost=?,ref=?
          WHERE id=? AND state='pending'`,encrypted,result.expires,result.cost,result.ref,id);
        if (update.changes && plan.id) run("UPDATE cards SET state='redeemed' WHERE id=?",plan.id);
      });
    } catch (err) {
      const declined = err instanceof Declined;
      transaction(() => {
        const update = run("UPDATE orders SET state=?,reason=? WHERE id=? AND state='pending'",
          declined?'declined':'review',declined?err.reason:'uncertain',id);
        if (update.changes && plan.id) run('UPDATE cards SET state=? WHERE id=?',declined?'available':'review',plan.id);
      });
    }
    return receipt(owner);
  }
  return { issue,inventory,change,choices,redeem,maintain,read:token=>receipt(ownerOf(token)), close:()=>db.close() };
}

module.exports = { createDesk, Problem };
