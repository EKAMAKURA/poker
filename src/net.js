/* kamafamホールデム: 通信・暗号・ルール・記録の読み書き
 * DbClient と木の操作は短歌ゲーム（../ゲーム/src/core.js, commit ec96eec）の写し */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const E = isNode ? require('./engine.js') : root.PKE;

  // ---- 合言葉 → familyKey（短歌と同じ計算。データは {fk}/poker 以下） ----
  const FAMILY_SALT = 'tsunagiuta-v1:';
  const CARD_SALT = 'kama-poker-cards-v1:';
  const enc = (s) => new TextEncoder().encode(s);
  const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  async function familyKey(pass) {
    return 'f_' + hex(await root.crypto.subtle.digest('SHA-256', enc(FAMILY_SALT + String(pass).normalize('NFC').trim()))).slice(0, 32);
  }

  // ---- 配札の暗号化（AES-GCM。鍵は合言葉から） ----
  async function cardKey(pass) {
    const raw = await root.crypto.subtle.digest('SHA-256', enc(CARD_SALT + String(pass).normalize('NFC').trim()));
    return root.crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }
  const b64 = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return root.btoa(s); };
  const unb64 = (s) => Uint8Array.from(root.atob(s), (c) => c.charCodeAt(0));
  async function encryptDeal(key, cards) {
    const iv = root.crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await root.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc(JSON.stringify(cards))));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    return b64(out);
  }
  /** 復号できなければ null（鍵違い・壊れた配札） */
  async function decryptDeal(key, str) {
    try {
      const u = unb64(String(str));
      const pt = await root.crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, key, u.slice(12));
      return JSON.parse(new TextDecoder().decode(pt));
    } catch (e) { return null; }
  }
  /** 52枚を混ぜて 2n+5 枚（crypto の乱数） */
  function shuffleDeal(n) {
    const deck = Array.from({ length: 52 }, (_, i) => i);
    const r = new Uint32Array(52); root.crypto.getRandomValues(r);
    for (let i = 51; i > 0; i--) { const j = r[i] % (i + 1); [deck[i], deck[j]] = [deck[j], deck[i]]; }
    return deck.slice(0, 2 * n + 5);
  }

  // ---- Firebase ルール（{fk}/poker の部分）。短歌のルールと合わせて使う（tools/make_rules.cjs） ----
  const CHIPS = [1000, 2000, 3000], EVERY = [5, 8, 12], LIMIT = [30, 60, 90, 0]; // limit 0＝時間制限なし（仕様 §9）
  const KINDS = ['f', 'c', 'r', 'to', 'back'];
  function pokerRules(fk) {
    const P = fk + '/poker';
    const cur = "root.child('" + P + "/current').val() === $tid";
    const ended = "root.child('" + P + "/tables/' + $tid + '/ended').exists()";
    const dealOf = "root.child('" + P + "/tables/' + $tid + '/hands/' + $h + '/deal').exists()";
    const oneOf = (path, vals) => '(' + vals.map((v) => "newData.child('" + path + "').val() === " + JSON.stringify(v)).join(' || ') + ')';
    return {
      presence: { $pid: {
        '.write': true,
        '.validate': "newData.hasChildren(['name','lastSeen']) && newData.child('name').isString() && newData.child('name').val().length <= 12 && newData.child('lastSeen').isNumber() && (!newData.child('icon').exists() || (newData.child('icon').isString() && newData.child('icon').val().length <= 20))",
      } },
      settings: { '.write': true, '.validate': "newData.hasChildren(['chips','every','limit']) && " + oneOf('chips', CHIPS) + ' && ' + oneOf('every', EVERY) + ' && ' + oneOf('limit', LIMIT) },
      current: {
        '.write': '!data.exists() || !newData.exists()',
        '.validate': "newData.isString() && root.child('" + P + "/tables/' + newData.val() + '/meta').exists()",
      },
      tables: { $tid: {
        '.write': '!newData.exists()',
        meta: {
          '.write': '!data.exists()',
          '.validate': "newData.hasChildren(['players','names','chips','every','limit','button0','ver','createdAt']) && newData.child('players/1').exists() && !newData.child('players/5').exists() && " +
            oneOf('chips', CHIPS) + ' && ' + oneOf('every', EVERY) + ' && ' + oneOf('limit', LIMIT) +
            " && newData.child('button0').isNumber() && newData.child('button0').val() >= 0 && newData.child('button0').val() < 5 && newData.child('ver').isNumber() && newData.child('createdAt').val() === now" +
            " && newData.child('players/0').isString() && newData.child('players/1').isString() && (!newData.child('players/2').exists() || newData.child('players/2').isString())" +
            " && (!newData.child('players/3').exists() || newData.child('players/3').isString()) && (!newData.child('players/4').exists() || newData.child('players/4').isString())",
        },
        hands: { $h: {
          deal: {
            '.write': '!data.exists() && ' + cur + ' && !' + ended + ' && $h.matches(/^h[0-9]+$/)',
            '.validate': "newData.hasChildren(['c','t','by']) && newData.child('c').isString() && newData.child('c').val().length <= 400 && newData.child('t').val() === now && newData.child('by').isString()",
          },
          a: { $i: {
            '.write': '!data.exists() && ' + cur + ' && !' + ended + ' && ' + dealOf + ' && $i.matches(/^a[0-9]+$/)',
            '.validate': "newData.hasChildren(['p','k','t']) && newData.child('t').val() === now && newData.child('p').isString() && newData.child('p').val().length <= 40 && " + oneOf('k', KINDS) +
              " && (newData.child('k').val() !== 'r' || newData.child('v').isNumber()) && (newData.child('k').val() !== 'to' || newData.child('f').isString())",
          } },
        } },
        ended: { '.write': '!data.exists() && ' + cur, '.validate': "newData.hasChildren(['by','t']) && newData.child('t').val() === now && newData.child('by').isString()" },
        $other: { '.validate': false },
      } },
      $other: { '.validate': false },
    };
  }

  // ---- 木の操作（SSE の put / patch） ----
  function splitPath(path) { return String(path || '/').split('/').filter(Boolean); }
  const isEmpty = (v) => v == null || (typeof v === 'object' && Object.keys(v).length === 0);
  const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
  function prune(node) {
    if (!node || typeof node !== 'object') return node;
    for (const k of Object.keys(node)) { node[k] = prune(node[k]); if (isEmpty(node[k])) delete node[k]; }
    return isEmpty(node) ? null : node;
  }
  function applyPut(tree, path, data) {
    const parts = splitPath(path);
    if (parts.length === 0) return data == null ? null : clone(data);
    tree = tree && typeof tree === 'object' ? tree : {};
    let node = tree;
    for (let i = 0; i < parts.length - 1; i++) {
      if (!node[parts[i]] || typeof node[parts[i]] !== 'object') node[parts[i]] = {};
      node = node[parts[i]];
    }
    const last = parts[parts.length - 1];
    if (data == null) delete node[last]; else node[last] = clone(data);
    return prune(tree);
  }
  function applyPatch(tree, path, data) {
    for (const k of Object.keys(data || {})) tree = applyPut(tree, (path === '/' ? '' : path) + '/' + k, data[k]);
    return tree;
  }
  function asArray(v) {
    if (Array.isArray(v)) return v;
    if (!v || typeof v !== 'object') return [];
    const out = [];
    for (const k of Object.keys(v)) if (/^\d+$/.test(k)) out[Number(k)] = v[k];
    return out;
  }

  /** 番号つきキー（h0, h1… / a0, a1…）を数値順に、0 から最初の欠番の手前まで */
  function seq(obj, prefix) {
    const out = [];
    if (!obj || typeof obj !== 'object') return out;
    for (let i = 0; ; i++) { const v = obj[prefix + i]; if (v == null) break; out.push(v); }
    return out;
  }

  /** DB の tables/{tid} を整える。meta が無ければ null */
  function parseTable(tid, raw) {
    if (!raw || typeof raw !== 'object' || !raw.meta) return null;
    const m = raw.meta;
    const meta = {
      players: asArray(m.players).filter(Boolean), names: m.names || {}, icons: m.icons || {},
      chips: m.chips, every: m.every, limit: m.limit, button0: Number.isInteger(m.button0) && m.button0 >= 0 ? m.button0 : 0, ver: m.ver, createdAt: m.createdAt,
    };
    const hands = seq(raw.hands, 'h').map((hh) => ({ deal: hh.deal || null, acts: seq(hh.a, 'a') }));
    // deal の無いハンド（ありえないが）以降は切る
    const k = hands.findIndex((x) => !x.deal);
    if (k >= 0) hands.length = k;
    return { id: tid, meta, hands, ended: raw.ended || null };
  }

  /** オンラインの家族（presence が 45 秒以内） */
  function onlinePlayers(tree, now, offset) {
    const ps = (tree && tree.presence) || {};
    const t = now + (offset || 0);
    return Object.keys(ps)
      .filter((pid) => ps[pid] && typeof ps[pid].lastSeen === 'number' && t - ps[pid].lastSeen < 45000)
      .map((pid) => ({ pid, name: String(ps[pid].name || ''), icon: ps[pid].icon || null }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.pid.localeCompare(b.pid));
  }

  const DEFAULT_SETTINGS = { chips: 1000, every: 8, limit: 60 };
  function cleanSettings(s) {
    s = s || {};
    return {
      chips: CHIPS.includes(s.chips) ? s.chips : DEFAULT_SETTINGS.chips,
      every: EVERY.includes(s.every) ? s.every : DEFAULT_SETTINGS.every,
      limit: LIMIT.includes(s.limit) ? s.limit : DEFAULT_SETTINGS.limit,
    };
  }

  // ---- REST / SSE クライアント（短歌の写し） ----
  class DeniedError extends Error {}
  class DbClient {
    constructor(baseUrl, key, opts) {
      opts = opts || {};
      this.base = String(baseUrl).replace(/\/+$/, '') + '/' + key;
      this.fetch = opts.fetch || root.fetch.bind(root);
      this.ES = opts.EventSource || root.EventSource;
      this.tree = null; this.es = null; this.ready = false;
    }
    url(path) { return this.base + (path ? '/' + splitPath(path).join('/') : '') + '.json'; }
    listen(onChange, onStatus) {
      this.onChange = onChange; this.onStatus = onStatus || function () {};
      if (this.es) this.es.close();
      const es = new this.ES(this.url(''));
      this.es = es;
      this.lastEvent = Date.now();
      const alive = () => { this.lastEvent = Date.now(); };
      const handle = (type) => (ev) => {
        if (es !== this.es) return;
        alive();
        let msg;
        try { msg = JSON.parse(ev.data); } catch (e) { this.onStatus('error', 'bad event: ' + ev.data); return; }
        if (!msg) return;
        this.tree = type === 'put' ? applyPut(this.tree, msg.path, msg.data) : applyPatch(this.tree, msg.path, msg.data);
        const first = type === 'put' && msg.path === '/';
        if (first) this.ready = true;
        onChange(this.tree);
        if (first) this.onStatus('connected');
      };
      es.addEventListener('put', handle('put'));
      es.addEventListener('patch', handle('patch'));
      es.addEventListener('keep-alive', alive);
      es.addEventListener('cancel', () => { es.close(); this.onStatus('denied'); });
      es.addEventListener('auth_revoked', () => { es.close(); this.onStatus('denied'); });
      es.onerror = () => {
        if (es !== this.es) return;
        if (es.readyState !== 2) { this.onStatus('reconnecting'); return; }
        this.get('').then(
          () => { this.onStatus('reconnecting'); setTimeout(() => this.ensureOpen(), 3000); },
          (e) => {
            if (e instanceof DeniedError) this.onStatus('denied');
            else { this.onStatus('reconnecting', e.message); setTimeout(() => this.ensureOpen(), 5000); }
          });
      };
    }
    close() { if (this.es) this.es.close(); this.onChange = null; }
    ensureOpen(maxSilenceMs) {
      if (!this.es || !this.onChange) return;
      const silent = maxSilenceMs && Date.now() - this.lastEvent > maxSilenceMs;
      if (this.es.readyState === 2 || silent) this.listen(this.onChange, this.onStatus);
    }
    async send(method, path, value) {
      const res = await this.fetch(this.url(path), { method, body: value === undefined ? undefined : JSON.stringify(value) });
      if (res.status === 401 || res.status === 403) throw new DeniedError(method + ' ' + path + ' denied');
      if (!res.ok) throw new Error(method + ' ' + path + ' → ' + res.status + ' ' + (await res.text()));
      return res.json();
    }
    get(path) { return this.send('GET', path); }
    put(path, value) { return this.send('PUT', path, value); }
    patch(path, value) { return this.send('PATCH', path, value); }
    remove(path) { return this.send('DELETE', path); }
  }

  // ---- 操作（拒否＝他の人が先に書いた → false） ----
  const SERVER_TIME = { '.sv': 'timestamp' };
  const ignoreDenied = (e) => { if (!(e instanceof DeniedError)) throw e; return false; };
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  const Actions = {
    presence(db, pid, name, icon) {
      const v = { name: String(name).slice(0, 12), lastSeen: SERVER_TIME };
      if (icon) v.icon = String(icon).slice(0, 20);
      return db.put('presence/' + pid, v);
    },
    patchSettings(db, raw, patch) {
      const merged = cleanSettings(Object.assign({}, raw, patch));
      if (!raw || raw.chips == null || raw.every == null || raw.limit == null) return db.put('settings', merged);
      const only = {}; for (const k of Object.keys(patch)) only[k] = merged[k];
      return db.patch('settings', only);
    },
    /** 1枚目の配札。成功 true、先に書かれていたら false */
    async deal(db, tid, h, n, key, pid) {
      const cards = shuffleDeal(n);
      if (!E.validDeal(cards, n)) throw new Error('配札の作成に失敗しました');
      const c = await encryptDeal(key, cards);
      const back = await decryptDeal(key, c); // 書く前に自分で読めるか確かめる
      if (!back || back.join() !== cards.join()) throw new Error('配札の暗号化を確かめられませんでした');
      try { await db.put('tables/' + tid + '/hands/h' + h + '/deal', { c, t: SERVER_TIME, by: pid }); return true; }
      catch (e) { return ignoreDenied(e); }
    },
    /** 行動を i 番に書く。成功 true、先に書かれていたら false */
    async act(db, tid, h, i, a) {
      const v = { p: a.p, k: a.k, t: SERVER_TIME };
      if (a.k === 'r') v.v = Math.floor(a.v);
      if (a.k === 'to') v.f = a.f;
      try { await db.put('tables/' + tid + '/hands/h' + h + '/a/a' + i, v); return true; }
      catch (e) { return ignoreDenied(e); }
    },
    /** 戻り値: tid（自分が始めた）/ false（先に始められた） */
    async start(db, tree, online, settings, key, pid, now) {
      const n = online.length;
      if (n < 2 || n > 5) throw new Error('2〜5人で遊べます（いま' + n + '人）');
      const st = cleanSettings(settings);
      // 古いテーブル（current 以外）を片付ける
      const cur = tree && tree.current;
      // 他の人が作っている途中のテーブルを消さないよう、60 秒より前に作られたものだけ
      for (const [old, tv] of Object.entries((tree && tree.tables) || {})) {
        const made = tv && tv.meta && typeof tv.meta.createdAt === 'number' ? tv.meta.createdAt : 0;
        if (old !== cur && (now == null || made < now - 60000)) await db.remove('tables/' + old).catch(ignoreDenied);
      }
      const tid = newId();
      const names = {}, icons = {};
      for (const p of online) { names[p.pid] = p.name; if (p.icon) icons[p.pid] = p.icon; }
      const r = new Uint32Array(1); root.crypto.getRandomValues(r);
      await db.put('tables/' + tid + '/meta', {
        players: online.map((p) => p.pid), names, icons, chips: st.chips, every: st.every, limit: st.limit,
        button0: r[0] % n, ver: E.ENGINE_VER, createdAt: SERVER_TIME,
      });
      let ok = false;
      try { await db.put('current', tid); ok = true; } catch (e) { ignoreDenied(e); }
      if (!ok) {
        // current が中身の消えたテーブルを指して残っていたら片付けてもう一度（短歌と同じ）
        try {
          const c2 = await db.get('current');
          if (c2 && c2 !== tid && !(await db.get('tables/' + c2 + '/meta'))) { await db.remove('current'); await db.put('current', tid); ok = true; }
        } catch (e) { ignoreDenied(e); }
      }
      if (!ok) { await db.remove('tables/' + tid).catch(ignoreDenied); return false; }
      await Actions.deal(db, tid, 0, n, key, pid);
      return tid;
    },
    /** ここで終了（チップ順で結果） */
    async end(db, tid, pid) {
      try { await db.put('tables/' + tid + '/ended', { by: pid, t: SERVER_TIME }); return true; } catch (e) { return ignoreDenied(e); }
    },
    /** ロビーに戻る（current がこのテーブルのときだけ消す。テーブルは次の開始時に消す） */
    async toLobby(db, tid) {
      const cur = await db.get('current');
      if (cur !== tid) return false;
      await db.remove('current').catch(ignoreDenied);
      return true;
    },
    /** 中止（ロビーに戻して、テーブルも消す） */
    async abort(db, tid) {
      const done = await Actions.toLobby(db, tid);
      if (done) await db.remove('tables/' + tid).catch(ignoreDenied);
      return done;
    },
  };

  /**
   * この端末が今書くべきもの（誰が書いてもよい進行の記録）。now はサーバー時刻
   * { kind:'deal', h } / { kind:'to', h, i, f } / null
   */
  const PAUSE_FOLD = 6000, PAUSE_SHOWDOWN = 9000, TO_GRACE = 1500;
  function duty(table, st, now) {
    if (!table || table.ended || !st || st.over || st.stopped) return null;
    if (st.needDeal) {
      if (st.allAway) return null;
      const last = st.results[st.results.length - 1];
      const due = st.doneAt == null ? 0 : st.doneAt + (last && last.showdown ? PAUSE_SHOWDOWN : PAUSE_FOLD);
      return now >= due ? { kind: 'deal', h: st.handNo, due } : null;
    }
    const H = st.hand;
    if (H && !H.done && H.toAct >= 0 && table.meta.limit !== 0) { // 時間制限なしなら to を書かない
      const deadline = H.turnStart + table.meta.limit * 1000;
      if (now >= deadline + TO_GRACE) return { kind: 'to', h: H.no, i: table.hands[H.no].acts.length, f: st.pids[H.toAct], deadline };
    }
    return null;
  }

  /** テーブル＋復号済みの配札 → replay に渡す形。cardsByHand[h] が無ければ null（復号待ち） */
  function replayInput(table, cardsByHand) {
    return table.hands.map((hh, h) => ({ cards: cardsByHand[h] === undefined ? null : cardsByHand[h], t: hh.deal.t, acts: hh.acts }));
  }

  /**
   * 木から今のテーブルと状態を出す（配札は復号して cache に貯める）
   * 戻り値: { table, st, verMismatch }  table が null ならロビー
   */
  async function derive(tree, key, cache) {
    const tid = tree && tree.current;
    const table = tid && tree.tables ? parseTable(tid, tree.tables[tid]) : null;
    if (!table) return { table: null, st: null, verMismatch: false };
    if (table.meta.ver !== E.ENGINE_VER) return { table, st: null, verMismatch: true };
    const cards = [];
    for (const hh of table.hands) {
      const c = hh.deal.c;
      if (!(c in cache)) cache[c] = (await decryptDeal(key, c)) || false; // 復号できない配札は false（不正として止める）
      cards.push(cache[c]);
    }
    const st = E.replay(table.meta, replayInput(table, cards));
    return { table, st, verMismatch: false };
  }

  const api = {
    derive, duty, replayInput, PAUSE_FOLD, PAUSE_SHOWDOWN, TO_GRACE,
    FAMILY_SALT, CHIPS, EVERY, LIMIT, KINDS, DEFAULT_SETTINGS, SERVER_TIME,
    familyKey, cardKey, encryptDeal, decryptDeal, shuffleDeal, pokerRules,
    applyPut, applyPatch, asArray, seq, parseTable, onlinePlayers, cleanSettings,
    DbClient, DeniedError, Actions,
  };
  if (isNode) module.exports = api;
  else root.PKN = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
