/* 팀플자리 공통 기능 (tp-core.js)
 * 실제 시간(한국 시간) · Supabase 연결 · 팀 공유 · 실시간 자리 · 지도 · 받아쓰기/AI 회의록 · QR
 * 연결 정보는 config.js(window.TEAMPL_SUPABASE)에서 읽음. 비밀 키는 여기 없음. */
(function () {
'use strict';
var TP = window.TP = window.TP || {};
var P = 'muje3.';
function lsGet(k, d) { try { var v = localStorage.getItem(P + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }
function lsSet(k, v) { try { if (v === null || v === undefined) localStorage.removeItem(P + k); else localStorage.setItem(P + k, JSON.stringify(v)); } catch (e) {} }
function warn() { try { console.warn.apply(console, ['[팀플자리]'].concat([].slice.call(arguments))); } catch (e) {} }
function pad(n) { return String(n).padStart(2, '0'); }
TP.lsGet = lsGet; TP.lsSet = lsSet;

/* ===== 시간 (한국 시간 기준) ===== */
var WD = ['일', '월', '화', '수', '목', '금', '토'];
function kst(ms) {
  var d = new Date((ms == null ? Date.now() : ms) + 9 * 3600000);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds(), dow: d.getUTCDay(), ymd: d.toISOString().slice(0, 10) };
}
TP.kst = kst;
TP.ymd = function (off) { return kst(Date.now() + (off || 0) * 86400000).ymd; };
TP.nowMin = function () { var k = kst(); return k.h * 60 + k.m; };
TP.kmin = function (ms) { var k = kst(ms); return k.h * 60 + k.m; };
TP.hm = function (min) { if (min == null) min = TP.nowMin(); min = ((Math.round(min) % 1440) + 1440) % 1440; return pad(Math.floor(min / 60)) + ':' + pad(min % 60); };
TP.days = function (n) {
  var out = [];
  for (var i = 0; i < n; i++) { var k = kst(Date.now() + i * 86400000); out.push([k.ymd, i === 0 ? '오늘' : i === 1 ? '내일' : WD[k.dow], k.mo + '/' + k.d + (i < 2 ? ' ' + WD[k.dow] : '')]); }
  return out;
};
TP.dow0 = function () { return (kst().dow + 6) % 7; };   // 월 0 … 일 6

/* ===== Supabase 연결 ===== */
function cfg() {
  var c = window.TEAMPL_SUPABASE;
  if (!c || typeof c !== 'object') return null;
  var url = String(c.url || '').trim().replace(/\/+$/, ''), key = String(c.key || '').trim();
  return /^https:\/\/[^\s\/]+$/.test(url) && key && !/여기에/.test(url + key) ? { url: url, key: key } : null;
}
TP.cfg = cfg;
TP.on = function () { return !!cfg(); };
function req(method, path, body, ms) {
  var c = cfg();
  if (!c) return Promise.reject(new Error('config.js에 연결 정보가 없어요'));
  var ac = window.AbortController ? new AbortController() : null, to = ac ? setTimeout(function () { ac.abort(); }, ms || 15000) : null;
  return fetch(c.url + path, {
    method: method, signal: ac ? ac.signal : undefined,
    headers: { apikey: c.key, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  }).then(function (r) {
    return r.text().then(function (t) {
      clearTimeout(to);
      var j = null; try { j = t ? JSON.parse(t) : null; } catch (e) {}
      if (!r.ok) { var e2 = new Error(r.status + ' ' + String((j && (j.message || j.error)) || t).slice(0, 200)); e2.status = r.status; throw e2; }
      return j;
    });
  }, function (e) { clearTimeout(to); throw e; });
}
TP.rpc = function (name, body) { return req('POST', '/rest/v1/rpc/' + name, body || {}); };
TP.sel = function (path) { return req('GET', '/rest/v1/' + path); };

/* ===== 이 기기의 사용자 (계정 대신 기기마다 무작위 ID + 비밀값) ===== */
function uuid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
}
TP.me = function () { var m = lsGet('tp.me', null); if (!m || !m.id || !m.key) { m = { id: uuid(), key: uuid() }; lsSet('tp.me', m); } return m; };
TP.myName = function () {
  var u = lsGet('user', null), n = u && lsGet('login', false) && u.name ? String(u.name).trim() : '';
  if (n && n !== '무제 사용자') return n.slice(0, 20);
  var g = lsGet('tp.guest', null);
  if (!g) { g = '팀원' + (1000 + Math.floor(Math.random() * 9000)); lsSet('tp.guest', g); }
  return g;
};
function A(o) { var m = TP.me(); o = o || {}; o.p_member = m.id; o.p_key = m.key; return o; }
var helloSent = '';
function hello(force) {
  if (!cfg()) return;
  var n = TP.myName();
  if (!force && helloSent === n) return;
  helloSent = n;
  TP.rpc('tp_hello', A({ p_name: n })).then(function () { var t = curTeam(); if (t && t.srv) pullSoon(t.id); }, function (e) { helloSent = ''; warn('이름 저장 실패', e.message); });
}

/* ===== 색 (팀원 이름마다 고정 색) ===== */
var PAL = [['#FFF1D6', '#8A5300', '#C77700'], ['#E6EEF9', '#1F4FA8', '#2F6FD6'], ['#FCE3DE', '#C23B25', '#E8573F'], ['#EDE6F9', '#5B3FA8', '#7B5BD6'], ['#E3F1F1', '#1F6B6B', '#2E9494'], ['#F6E3EF', '#9A2F6E', '#C2448C'], ['#E9F2DC', '#3F6B1F', '#5E9A2E']];
TP.color = function (n) {
  if (n === '나') return ['#DCF3E6', '#0B5E35', '#17A05D'];
  if (n === '모두') return ['#15171A', '#FFFFFF', '#15171A'];
  var h = 0; String(n || '').split('').forEach(function (c) { h = (h * 31 + c.charCodeAt(0)) >>> 0; });
  return PAL[h % PAL.length];
};
TP.pc = function (obj) {
  if (!window.Proxy) return obj;
  return new Proxy(obj, { get: function (o, k) { if (typeof k !== 'string' || k in o) return o[k]; return TP.color(k); } });
};

/* ===== 저장소: 각 화면의 STORE/MEM을 이걸로 바꿔서, 팀 데이터면 서버에도 올림 ===== */
TP.mem = {};
var applying = false;
TP.store = {
  get: lsGet,
  set: function (k, v) { lsSet(k, v); if (!applying) onSet(k, v); }
};
function teams() { return lsGet('teams', []); }
function curTeam() { var c = lsGet('cur', null), ts = teams(); for (var i = 0; i < ts.length; i++) if (ts[i].id === c) return ts[i]; return ts[0] || null; }
function teamById(id) { var ts = teams(); for (var i = 0; i < ts.length; i++) if (ts[i].id === id) return ts[i]; return null; }
TP.curTeam = curTeam;
TP.isSrv = function (id) { var t = teamById(id); return !!(t && t.srv); };
var LOCAL = { meetDraft: 1, members: 1, roster: 1 };
var LISTS = { todos: 1, notices: 1, votes: 1, mins: 1 };
function onSet(k, v) {
  if (k === 'user' || k === 'login') { setTimeout(function () { hello(true); }, 0); return; }
  if (k === 'cur' || k === 'teams') { refreshArrays(); var t = curTeam(); if (t && t.srv) pullSoon(t.id); return; }
  var m = /^team\.([^.]+)\.(.+)$/.exec(k);
  if (!m || LOCAL[m[2]] || !TP.isSrv(m[1])) return;
  queuePush(m[1], m[2], v);
}

/* ===== 팀 공유 (Supabase: tp_members / teams / team_members / team_kv) ===== */
var S = {};
function T(tid) { return S[tid] || (S[tid] = { rows: null, dirty: {}, done: {}, q: {}, busy: false, again: false }); }
function hash(s) { var h = 0; for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h.toString(36); }
var NAME_KEYS = { who: 1, by: 1, author: 1 };
function mapNames(v, from, to) {
  if (Array.isArray(v)) return v.map(function (x) { return mapNames(x, from, to); });
  if (v && typeof v === 'object') {
    var o = {};
    Object.keys(v).forEach(function (k) { var x = v[k]; o[k] = (NAME_KEYS[k] && x === from) ? to : mapNames(x, from, to); });
    return o;
  }
  return v;
}
function toSrv(v) { return mapNames(v, '나', TP.myName()); }
function fromSrv(v) { return mapNames(v, TP.myName(), '나'); }
function rowsFor(sub, v) {
  var out = {}, me = TP.me().id;
  if (LISTS[sub]) {
    (Array.isArray(v) ? v : []).forEach(function (it, i) {
      if (!it || typeof it !== 'object') return;
      var id = it.id != null ? String(it.id) : 'h' + hash(JSON.stringify(it));
      var o = toSrv(it); o._i = i;
      if (sub === 'votes') {
        out['ballot/' + id + '/' + me] = { picks: it.picks || {}, voted: !!it.voted };
        delete o.picks; delete o.voted;
        o.opts = (o.opts || []).map(function (x) { return Object.assign({}, x, { n: 0 }); });
      }
      out[sub + '/' + id] = o;
    });
  } else out[sub] = v == null ? null : toSrv(v);
  return out;
}
function queuePush(tid, sub, v) {
  var t = T(tid);
  t.q[sub] = v === undefined ? null : v; t.dirty[sub] = Date.now();
  clearTimeout(t.timer); t.timer = setTimeout(function () { flush(tid); }, 250);
}
function flush(tid) {
  var t = T(tid);
  if (t.busy) { t.again = true; return; }
  var subs = Object.keys(t.q);
  if (!subs.length) return;
  var cur = t.rows || {}, send = [], q = t.q;
  t.q = {};
  subs.forEach(function (sub) {
    var want = rowsFor(sub, q[sub]);
    Object.keys(want).forEach(function (k) { var s = want[k] == null ? null : JSON.stringify(want[k]); if ((cur[k] === undefined ? null : cur[k]) !== s) send.push({ k: k, v: want[k] }); });
    if (LISTS[sub]) Object.keys(cur).forEach(function (k) { if (k.indexOf(sub + '/') === 0 && !(k in want)) send.push({ k: k, v: null }); });
  });
  function fin() {
    t.busy = false;
    var now = Date.now();
    subs.forEach(function (s) { t.done[s] = now; if (!(s in t.q)) delete t.dirty[s]; });
    if (t.again || Object.keys(t.q).length) { t.again = false; flush(tid); } else pullSoon(tid, 300);
  }
  if (!send.length) { fin(); return; }
  t.busy = true;
  TP.rpc('team_put', A({ p_team: tid, p_rows: send })).then(function () {
    send.forEach(function (r) { if (r.v == null) delete cur[r.k]; else cur[r.k] = JSON.stringify(r.v); });
    t.rows = cur; setStatus('');
    fin();
  }, function (e) {
    warn('팀 데이터 저장 실패', e.message);
    setStatus('저장 실패 · 인터넷 연결을 확인해 주세요');
    subs.forEach(function (s) { if (!(s in t.q)) t.q[s] = q[s]; });
    t.busy = false;
    setTimeout(function () { flush(tid); }, 5000);
  });
}
var pullTimer = null, pulling = {};
function pullSoon(tid, ms) { clearTimeout(pullTimer); pullTimer = setTimeout(function () { pull(tid); }, ms || 50); }
function pull(tid) {
  if (!cfg() || !TP.isSrv(tid) || pulling[tid]) return Promise.resolve();
  var started = Date.now();
  pulling[tid] = true;
  return TP.rpc('team_pull', A({ p_team: tid })).then(function (j) {
    pulling[tid] = false; setStatus('');
    if (j && j.gone) { gone(tid); return; }
    apply(tid, j || {}, started);
  }, function (e) { pulling[tid] = false; warn('팀 데이터 불러오기 실패', e.message); });
}
TP.pull = function () { var t = curTeam(); return t && t.srv ? pull(t.id) : Promise.resolve(); };
function apply(tid, j, started) {
  var t = T(tid), raw = {}, me = TP.me().id;
  var vals = {}, lists = { todos: [], notices: [], votes: [], mins: [] }, ballots = {};
  (j.rows || []).forEach(function (r) {
    raw[r.k] = JSON.stringify(r.v);
    var m = /^(todos|notices|votes|mins)\/(.+)$/.exec(r.k);
    if (m) { lists[m[1]].push(r.v); return; }
    var b = /^ballot\/(.+)\/([^\/]+)$/.exec(r.k);
    if (b) { (ballots[b[1]] = ballots[b[1]] || {})[b[2]] = r.v; return; }
    vals[r.k] = fromSrv(r.v);
  });
  t.rows = raw;
  Object.keys(lists).forEach(function (s) {
    var arr = lists[s].slice().sort(function (a, b) { return (a._i || 0) - (b._i || 0); }).map(function (o) { var x = fromSrv(o); delete x._i; return x; });
    if (s === 'votes') arr = arr.map(function (v) {
      var bs = ballots[v.id] || {}, mine = bs[me] || {};
      var opts = (v.opts || []).map(function (o, i) {
        var n = 0;
        Object.keys(bs).forEach(function (mid) { var x = bs[mid]; if (mid !== me && x && x.voted && x.picks && x.picks[i]) n++; });
        return Object.assign({}, o, { n: n });
      });
      return Object.assign({}, v, { opts: opts, picks: mine.picks || {}, voted: !!mine.voted });
    });
    vals[s] = arr;
  });
  var roster = (j.members || []).map(function (m) { return { id: m.id, name: m.name, role: m.role, me: m.id === me }; });
  vals.roster = roster;
  var pre = 'team.' + tid + '.', changed = false;
  for (var i = 0; i < localStorage.length; i++) {
    var lk = localStorage.key(i);
    if (lk && lk.indexOf(P + pre) === 0) { var s0 = lk.slice((P + pre).length); if (!(s0 in vals) && !LOCAL[s0]) vals[s0] = null; }
  }
  applying = true;
  Object.keys(vals).forEach(function (s) {
    if (t.dirty[s] || (t.done[s] && t.done[s] > started)) return;
    var nv = vals[s], ov = lsGet(pre + s, null);
    if (JSON.stringify(nv) === JSON.stringify(ov)) return;
    lsSet(pre + s, nv); delete TP.mem[pre + s]; changed = true;
  });
  var mine = roster.filter(function (r) { return r.me; })[0];
  var ts = teams(), ch = false;
  ts = ts.map(function (x) {
    if (x.id !== tid) return x;
    var nx = Object.assign({}, x, { name: (j.team && j.team.name) || x.name, code: (j.team && j.team.code) || x.code, role: mine ? mine.role : x.role, srv: true });
    if (JSON.stringify(nx) !== JSON.stringify(x)) ch = true;
    return nx;
  });
  if (ch) { lsSet('teams', ts); delete TP.mem.teams; changed = true; }
  applying = false;
  if (changed) notify();
}
function gone(tid) {
  var ts = teams().filter(function (x) { return x.id !== tid; });
  applying = true;
  lsSet('teams', ts); delete TP.mem.teams;
  if (lsGet('cur', null) === tid) { lsSet('cur', ts[0] ? ts[0].id : null); delete TP.mem.cur; }
  applying = false;
  TP.toast = '팀이 없어졌거나 팀에서 빠졌어요';
  notify();
}
TP.createTeam = function (name) {
  return TP.rpc('team_create', A({ p_name: name, p_member_name: TP.myName() })).then(function (j) { return { id: j.id, name: j.name, code: j.code, role: 'leader', srv: true }; });
};
TP.joinTeam = function (code) {
  return TP.rpc('team_join', A({ p_code: String(code || '').trim().toUpperCase(), p_member_name: TP.myName() })).then(function (j) { return { id: j.id, name: j.name, code: j.code, role: j.role, srv: true }; });
};
TP.leaveTeam = function (tid) { return TP.isSrv(tid) ? TP.rpc('team_leave', A({ p_team: tid })) : Promise.resolve(); };
TP.setRole = function (tid, memberId, role) { return TP.rpc('team_role', A({ p_team: tid, p_target: memberId, p_role: role })).then(function () { return pull(tid); }); };
TP.roster = function () { var t = curTeam(); return t && t.srv ? lsGet('team.' + t.id + '.roster', null) : null; };
TP.baseUrl = function () { return location.origin + location.pathname.replace(/[^\/]*$/, ''); };
TP.inviteLink = function (code) { return TP.baseUrl() + '?join=' + encodeURIComponent(code || ''); };
TP.copy = function (text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise(function (ok, no) {
    try { var ta = document.createElement('textarea'); ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); ok(); } catch (e) { no(e); }
  });
};
TP.share = function (title, text, url) {
  if (navigator.share) return navigator.share({ title: title, text: text, url: url }).then(function () { return 'shared'; }, function () { return 'cancel'; });
  return TP.copy(url ? text + '\n' + url : text).then(function () { return 'copied'; });
};

/* 팀원 이름 배열: 화면 코드가 들고 있는 배열을 그대로 두고 내용만 바꿈 */
var ARRS = [];
TP.arr = function (kind, fb) { var a = fb.slice(); ARRS.push({ a: a, kind: kind, fb: fb.slice() }); fill(ARRS[ARRS.length - 1]); return a; };
function fill(x) {
  var ro = TP.roster(), others = ro ? ro.filter(function (r) { return !r.me; }).map(function (r) { return r.name; }) : null, list;
  if (!others) list = x.fb;
  else if (x.kind === 'team') list = others;
  else if (x.kind === 'people') list = ['나'].concat(others);
  else if (x.kind === 'all') list = ['모두', '나'].concat(others);
  else if (x.kind === 'people4') { list = ['나'].concat(others).slice(0, 4); while (list.length < 4) list.push('빈칸' + list.length); }
  else list = x.fb;
  x.a.length = 0; list.forEach(function (n) { x.a.push(n); });
}
function refreshArrays() { ARRS.forEach(fill); }

/* ===== 화면 다시 그리기 ===== */
var views = [];
TP.attach = function (comp, reload) {
  views.push({ c: comp, r: reload });
  var wu = comp.componentWillUnmount;
  comp.componentWillUnmount = function () { views = views.filter(function (v) { return v.c !== comp; }); if (wu) return wu.apply(comp, arguments); };
};
function notify() {
  refreshArrays();
  views.forEach(function (v) { try { if (v.r) v.c.setState(v.r()); else v.c.forceUpdate(); } catch (e) { warn(e); } });
  mapRefresh();
}
TP.notify = notify;
var statusText = '';
function setStatus(s) { if (s !== statusText) { statusText = s; TP.status = s; } }
TP.status = '';

/* 주기적으로 현재 팀 데이터 받아오기 */
var loopOn = false;
function loop() {
  var t = curTeam();
  var p = (t && t.srv && !document.hidden) ? pull(t.id) : Promise.resolve();
  p.then(function () { setTimeout(loop, document.hidden ? 20000 : 4000); });
}
function startLoop() {
  if (loopOn || !cfg()) return;
  loopOn = true; hello(false); loop();
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { var t = curTeam(); if (t && t.srv) pull(t.id); if (liveOn) tickLive(true); } });
}

/* ===== 실시간 자리 (v_table_status + 체크인) ===== */
TP.live = { status: {}, ci: {}, usual: {}, ok: false, t: 0, err: '' };
var liveOn = false, liveTimer = null, usualT = 0;
TP.liveStart = function () { if (liveOn || !cfg()) return; liveOn = true; tickLive(); };
function tickLive(now) {
  clearTimeout(liveTimer);
  if (!cfg()) return;
  var jobs = [TP.sel('v_table_status?select=*'), TP.rpc('active_checkins').catch(function () { return []; })];
  if (Date.now() - usualT > 600000) jobs.push(TP.sel('v_hourly_occupancy?select=table_id,weekday,hour,occupied_pct,samples').catch(function () { return null; }));
  Promise.all(jobs).then(function (r) {
    var st = {}; (r[0] || []).forEach(function (s) { st[s.table_id] = s; });
    var ci = {}; (r[1] || []).forEach(function (c) { ci[c.table_id] = c; });
    TP.live.status = st; TP.live.ci = ci; TP.live.ok = true; TP.live.t = Date.now(); TP.live.err = '';
    if (r[2]) { var u = {}; r[2].forEach(function (x) { ((u[x.table_id] = u[x.table_id] || {})[x.weekday] = u[x.table_id][x.weekday] || {})[x.hour] = x.occupied_pct; }); TP.live.usual = u; usualT = Date.now(); }
    checkMine(); notify();
  }, function (e) { TP.live.ok = false; TP.live.err = e.message; warn('자리 정보 불러오기 실패', e.message); notify(); })
    .then(function () { liveTimer = setTimeout(tickLive, document.hidden ? 20000 : 5000); });
}
function parseTs(s) { return Date.parse(String(s).replace(' ', 'T')); }
TP.parseTs = parseTs;
TP.tableState = function (id) {
  var s = TP.live.status[id], c = TP.live.ci[id], now = Date.now(), r = { st: 'off', occ: 0, end: null, endMs: null, purpose: null, start: null };
  if (TP.live.ok && s && s.online && now - TP.live.t < 60000) {
    if (s.occupied) { r.st = 'use'; r.occ = +s.occupied_seats || 1; } else r.st = 'empty';
  }
  if (c) {
    var e = parseTs(c.planned_end);
    r.st = e - now <= 15 * 60000 ? 'soon' : 'use'; r.end = TP.hm(TP.kmin(e)); r.endMs = e; r.purpose = c.purpose; r.start = TP.hm(TP.kmin(parseTs(c.started_at)));
  }
  return r;
};
TP.usualPct = function (ids, dow, hour) {   // dow: 0=일 … 6=토 (Postgres extract(dow))
  var s = 0, n = 0;
  ids.forEach(function (id) { var u = TP.live.usual[id]; var v = u && u[dow] ? u[dow][hour] : null; if (v != null) { s += +v; n++; } });
  return n ? Math.round(s / n) : null;
};

/* ===== 내 체크인 (QR·앱에서 '사용 시작') — 예전 화면과 같은 저장 위치 사용 ===== */
TP.ci = {
  mine: function () { try { var m = JSON.parse(localStorage.getItem('teampl_mine') || 'null'); return m && m.endMs > Date.now() ? m : null; } catch (e) { return null; } },
  save: function (m) { try { if (m) localStorage.setItem('teampl_mine', JSON.stringify(m)); else localStorage.removeItem('teampl_mine'); } catch (e) {} },
  start: function (id, hours, purpose) {
    var old = TP.ci.mine(), h = Math.min(3, Math.max(1, hours || 2));
    TP.ci.save({ id: id, token: null, startMs: Date.now(), endMs: Date.now() + h * 3600000 });
    if (!cfg()) return Promise.resolve(null);
    if (old && old.token && old.id !== id) TP.rpc('end_checkin', { p_token: old.token }).catch(function () {});
    return TP.rpc('start_checkin', { p_table_id: id, p_hours: h, p_purpose: purpose === 'solo' ? 'solo' : 'team' }).then(function (j) {
      TP.ci.save({ id: id, token: j && j.token, ts: Date.now(), startMs: Date.now(), endMs: j && j.planned_end ? parseTs(j.planned_end) : Date.now() + h * 3600000 });
      if (liveOn) tickLive(); return j;
    });
  },
  extend: function (min) {
    var m = TP.ci.mine(); if (!m) return Promise.resolve(null);
    m.endMs += min * 60000; TP.ci.save(m);
    if (!cfg() || !m.token) return Promise.resolve(null);
    return TP.rpc('extend_checkin', { p_token: m.token, p_minutes: min }).then(function (j) {
      if (j && j.planned_end) { m.endMs = parseTs(j.planned_end); TP.ci.save(m); }
      if (liveOn) tickLive(); return j;
    });
  },
  end: function () {
    var m = TP.ci.mine(); TP.ci.save(null);
    if (!m || !m.token || !cfg()) return Promise.resolve(null);
    return TP.rpc('end_checkin', { p_token: m.token }).then(function () { if (liveOn) tickLive(); });
  }
};
function checkMine() {
  var m = TP.ci.mine();
  if (m && m.token && m.ts && TP.live.t > m.ts + 3000 && !TP.live.ci[m.id]) TP.ci.save(null);   // 서버에서 끝난 체크인
}

/* ===== 위치 ===== */
TP.BLDS = [
  { id: 'e1', name: '공대 5호관', lat: 36.3664610, lon: 127.3445277, live: true },
  { id: 'e2', name: '공대 2호관', lat: 36.3643647, lon: 127.3456026 },
  { id: 'e3', name: '공대 3호관', lat: 36.3652596, lon: 127.3464366 },
  { id: 'lib', name: '중앙도서관', lat: 36.3701539, lon: 127.3460567 }
];
TP.geo = { lat: null, lon: null, acc: null, t: 0, err: '', on: false };
var geoWatch = null, geoNotifyT = 0;
TP.geoStart = function () {
  if (geoWatch !== null || !navigator.geolocation) { if (!navigator.geolocation) TP.geo.err = '이 브라우저는 위치를 못 써요'; return; }
  TP.geo.on = true;
  geoWatch = navigator.geolocation.watchPosition(function (p) {
    TP.geo.lat = p.coords.latitude; TP.geo.lon = p.coords.longitude; TP.geo.acc = p.coords.accuracy; TP.geo.t = Date.now(); TP.geo.err = '';
    if (Date.now() - geoNotifyT > 4000) { geoNotifyT = Date.now(); notify(); }
  }, function (e) {
    TP.geo.err = e.code === 1 ? '위치 권한이 꺼져 있어요' : '위치를 못 찾았어요'; TP.geo.on = false;
    navigator.geolocation.clearWatch(geoWatch); geoWatch = null; notify();
  }, { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 });
};
TP.geoAuto = function () {   // 이미 허용된 경우에만 자동으로 켬 (처음엔 지도에서 '내 위치'를 눌러야 물어봄)
  try { navigator.permissions.query({ name: 'geolocation' }).then(function (r) { if (r.state === 'granted') TP.geoStart(); }, function () {}); } catch (e) {}
};
function distM(a, b, c, d) {
  var R = 6371000, r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r;
  return Math.sqrt(x * x + y * y) * R;
}
TP.distTo = function (bid) {
  if (TP.geo.lat == null) return null;
  var b = TP.BLDS.filter(function (x) { return x.id === bid; })[0];
  return b ? Math.round(distM(TP.geo.lat, TP.geo.lon, b.lat, b.lon) / 10) * 10 : null;
};
TP.walk = function (d) { return d == null ? '내 위치를 켜면 거리가 보여요' : '직선 ' + (d >= 1000 ? (d / 1000).toFixed(1) + 'km' : d + 'm') + ' · 도보 약 ' + Math.max(1, Math.ceil(d * 1.3 / 70)) + '분'; };

/* ===== 지도 (Leaflet + OpenStreetMap) ===== */
var Lp = null;
function loadLeaflet() {
  if (window.L && window.L.map) return Promise.resolve(window.L);
  if (Lp) return Lp;
  Lp = new Promise(function (ok, no) {
    var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'vendor/leaflet/leaflet.css'; document.head.appendChild(css);
    var st = document.createElement('style');
    st.textContent = '.tp-pin{display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-100%);white-space:nowrap;font-family:inherit}' +
      '.tp-pin b{width:22px;height:22px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(21,23,26,.25)}' +
      '.tp-pin b i{width:8px;height:8px;border-radius:50%;background:#fff}' +
      '.tp-pin span{margin-top:4px;padding:2px 8px;border-radius:999px;background:#fff;font-size:11px;font-weight:900;color:#15171A;box-shadow:0 1px 4px rgba(21,23,26,.14)}' +
      '.tp-pin em{font-style:normal;font-weight:700;color:#5B6168;margin-left:4px}' +
      '.tp-locbtn{width:40px;height:40px;border-radius:12px;border:0;background:#fff;box-shadow:0 1px 4px rgba(21,23,26,.25);display:flex;align-items:center;justify-content:center;cursor:pointer}' +
      '.leaflet-container{font-family:inherit;background:#EEF0EA}';
    document.head.appendChild(st);
    var s = document.createElement('script'); s.src = 'vendor/leaflet/leaflet.js';
    s.onload = function () { ok(window.L); }; s.onerror = function () { Lp = null; no(new Error('지도 파일을 못 불러왔어요')); };
    document.head.appendChild(s);
  });
  return Lp;
}
var maps = [];
TP.TILE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
function bldLevel(b) {
  if (!b.live || !cfg() || !TP.live.ok) return { color: '#8C9198', label: b.live ? '' : '센서 없음' };
  var ids = Object.keys(TP.live.status), known = 0, empty = 0;
  ids.forEach(function (id) { var s = TP.tableState(id); if (s.st !== 'off') { known++; if (s.st === 'empty') empty++; } });
  if (!known) return { color: '#8C9198', label: '신호 없음' };
  var u = Math.round((known - empty) / known * 100);
  return u <= 49 ? { color: '#17A05D', label: '빈 테이블 ' + empty } : u <= 79 ? { color: '#C77700', label: '빈 테이블 ' + empty } : { color: '#E8573F', label: '빈 테이블 ' + empty };
}
function pinHtml(b) {
  var lv = bldLevel(b);
  return '<div class="tp-pin"><b style="background:' + lv.color + '"><i></i></b><span>' + b.name + (lv.label ? '<em>' + lv.label + '</em>' : '') + '</span></div>';
}
TP.mapMount = function (el, opt) {
  if (!el || el._tpMap) return;
  el._tpMap = 'loading';
  opt = opt || {};
  loadLeaflet().then(function (L) {
    if (!el.isConnected) { el._tpMap = null; return; }
    var map = L.map(el, { zoomControl: false, attributionControl: true }).setView([36.3668, 127.3452], 16);
    L.tileLayer(TP.TILE, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
    var rec = { el: el, map: map, pins: {}, me: null, acc: null, opt: opt, fitted: false };
    TP.BLDS.forEach(function (b) {
      var mk = L.marker([b.lat, b.lon], { icon: L.divIcon({ className: '', html: pinHtml(b), iconSize: null }), keyboard: true, title: b.name });
      mk.on('click', function () {
        if (b.live && opt.onPick) opt.onPick(b.id);
        else mk.bindPopup(b.name + '<br>아직 센서가 없는 건물이에요').openPopup();
      });
      mk.addTo(map); rec.pins[b.id] = mk;
    });
    var Loc = L.Control.extend({ onAdd: function () {
      var btn = L.DomUtil.create('button', 'tp-locbtn');
      btn.type = 'button'; btn.title = '내 위치'; btn.setAttribute('aria-label', '내 위치 보기');
      btn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2F6FD6" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
      L.DomEvent.disableClickPropagation(btn);
      btn.onclick = function () { rec.follow = true; TP.geoStart(); if (TP.geo.lat != null) map.flyTo([TP.geo.lat, TP.geo.lon], 17); };
      return btn;
    } });
    new Loc({ position: 'bottomright' }).addTo(map);
    el._tpMap = rec; maps.push(rec);
    var bb = L.latLngBounds(TP.BLDS.map(function (b) { return [b.lat, b.lon]; }));
    map.fitBounds(bb, { padding: [28, 28] });
    setTimeout(function () { map.invalidateSize(); }, 200);
    mapRefresh();
  }, function (e) { el._tpMap = null; el.textContent = e.message; });
};
TP.mapGC = function () {
  maps = maps.filter(function (r) { if (r.el.isConnected) return true; try { r.map.remove(); } catch (e) {} r.el._tpMap = null; return false; });
};
function mapRefresh() {
  TP.mapGC();
  maps.forEach(function (r) {
    var L = window.L;
    TP.BLDS.forEach(function (b) { var mk = r.pins[b.id]; if (mk) mk.setIcon(L.divIcon({ className: '', html: pinHtml(b), iconSize: null })); });
    if (TP.geo.lat != null) {
      var ll = [TP.geo.lat, TP.geo.lon];
      if (!r.me) {
        r.acc = L.circle(ll, { radius: TP.geo.acc || 30, color: '#2F6FD6', weight: 1, fillOpacity: 0.12 }).addTo(r.map);
        r.me = L.circleMarker(ll, { radius: 7, color: '#fff', weight: 3, fillColor: '#2F6FD6', fillOpacity: 1 }).bindTooltip('내 위치').addTo(r.map);
      } else { r.me.setLatLng(ll); r.acc.setLatLng(ll); r.acc.setRadius(TP.geo.acc || 30); }
      if (r.follow) { r.follow = false; r.map.flyTo(ll, 17); }
      else if (!r.fitted) {
        r.fitted = true;
        if (TP.distTo('e1') < 3000) r.map.fitBounds(window.L.latLngBounds(TP.BLDS.map(function (b) { return [b.lat, b.lon]; }).concat([ll])), { padding: [28, 28] });
      }
    }
  });
}

/* ===== 받아쓰기 (브라우저 음성 인식) ===== */
TP.speech = {
  ok: function () { return !!(window.SpeechRecognition || window.webkitSpeechRecognition); },
  start: function (h) {
    var R = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!R) { if (h.onState) h.onState('unsupported'); return null; }
    var rec = new R(), on = true, fails = 0;
    rec.lang = 'ko-KR'; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
    rec.onresult = function (e) {
      fails = 0;
      var interim = '';
      for (var i = e.resultIndex; i < e.results.length; i++) {
        var r = e.results[i];
        if (r.isFinal) { var t = String(r[0].transcript || '').trim(); if (t && h.onFinal) h.onFinal(t); }
        else interim += r[0].transcript;
      }
      if (h.onPartial) h.onPartial(interim.trim());
    };
    rec.onerror = function (e) {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') { on = false; if (h.onState) h.onState('denied', e.error); }
      else if (e.error !== 'no-speech' && e.error !== 'aborted') { fails++; if (h.onState) h.onState('error', e.error); }
    };
    rec.onend = function () {
      if (on && fails < 5) setTimeout(function () { if (on) { try { rec.start(); } catch (x) {} } }, 250);
      else if (h.onState) h.onState('stopped');
    };
    try { rec.start(); } catch (x) {}
    if (h.onState) h.onState('listening');
    return { stop: function () { on = false; try { rec.stop(); } catch (x) {} } };
  }
};

/* ===== AI 회의록 (Supabase Edge Function 'minutes-ai' → Gemini) + AI가 안 될 때 쓰는 규칙 기반 정리 ===== */
function nextDow(dw) { for (var i = 1; i <= 7; i++) { var k = kst(Date.now() + i * 86400000); if (k.dow === dw) return k.ymd; } return TP.ymd(7); }
function ruleMinutes(lines, ctx) {
  var texts = lines.map(function (l) { return l.text; }).filter(Boolean);
  var members = (ctx && ctx.members) || [];
  var dec = texts.filter(function (t) { return /(하기로|하자|로 하자|정했|결정|확정|정하자)/.test(t); }).slice(0, 5);
  var todos = texts.filter(function (t) { return /(게요?|겠어요?|겠습니다|거야|할래|맡을게|맡을게요)[.!~?\s]*$/.test(t) || /(할게|하겠|맡을게|챙길게)/.test(t); }).slice(0, 8).map(function (t) {
    var who = '나'; members.forEach(function (m) { if (t.indexOf(m) >= 0) who = m; });
    return { title: t.length > 40 ? t.slice(0, 40) + '…' : t, who: who, date: TP.ymd(1) };
  });
  var next = null;
  texts.some(function (t) {
    var m = /(월|화|수|목|금|토|일)요일[^0-9]{0,12}(\d{1,2})\s*시/.exec(t);
    if (!m) return false;
    var hr = +m[2]; if (hr < 9) hr += 12;
    next = { date: nextDow(WD.indexOf(m[1])), hour: Math.min(22, hr), title: '' }; return true;
  });
  var sum = texts.slice().sort(function (a, b) { return b.length - a.length; }).slice(0, 3);
  return { title: '', summary: sum.length ? sum : ['받아쓴 내용이 없어요'], decisions: dec, todos: todos, next: next, by: 'rule' };
}
TP.ruleMinutes = ruleMinutes;
function cleanAi(j, ctx) {
  var members = ['나', '모두'].concat((ctx && ctx.members) || []);
  function strs(a, n) { return (Array.isArray(a) ? a : []).map(function (x) { return String(x || '').trim(); }).filter(Boolean).slice(0, n); }
  var todos = (Array.isArray(j.todos) ? j.todos : []).map(function (t) {
    var who = String(t.who || '나').trim(); if (who === TP.myName()) who = '나'; if (members.indexOf(who) < 0) who = '모두';
    var date = /^\d{4}-\d{2}-\d{2}$/.test(t.date || '') ? t.date : TP.ymd(1);
    return { title: String(t.title || '').trim().slice(0, 60), who: who, date: date };
  }).filter(function (t) { return t.title; }).slice(0, 12);
  var nx = j.next && /^\d{4}-\d{2}-\d{2}$/.test(j.next.date || '') && j.next.hour != null ? { date: j.next.date, hour: Math.max(0, Math.min(23, Math.round(+j.next.hour) || 0)), title: String(j.next.title || '').slice(0, 30) } : null;
  return { title: String(j.title || '').slice(0, 40), summary: strs(j.summary, 5), decisions: strs(j.decisions, 8), todos: todos, next: nx, by: 'ai' };
}
TP.aiMinutes = function (lines, ctx) {
  var c = cfg();
  var text = lines.map(function (l) { return '[' + l.t + '] ' + l.text; }).join('\n');
  if (!c || !text.trim()) return Promise.resolve(ruleMinutes(lines, ctx));
  var ac = window.AbortController ? new AbortController() : null, to = ac ? setTimeout(function () { ac.abort(); }, 60000) : null;
  return fetch(c.url + '/functions/v1/minutes-ai', {
    method: 'POST', signal: ac ? ac.signal : undefined,
    headers: { apikey: c.key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text.slice(-40000), members: ['나 (' + TP.myName() + ')'].concat((ctx && ctx.members) || []), today: TP.ymd(0), now: TP.hm() })
  }).then(function (r) { clearTimeout(to); return r.ok ? r.json() : r.text().then(function (t) { throw new Error(r.status + ' ' + t.slice(0, 120)); }); })
    .then(function (j) { if (!j || j.error) throw new Error((j && j.error) || '빈 응답'); return cleanAi(j, ctx); })
    .catch(function (e) { warn('AI 정리 실패 → 규칙으로 정리', e.message); var r = ruleMinutes(lines, ctx); r.aiError = String(e.message || e); return r; });
};

/* ===== QR 그리기 ===== */
TP.qr = function (text) {
  if (!window.qrcode) return null;
  var q = window.qrcode(0, 'M'); q.addData(text); q.make();
  var n = q.getModuleCount(), cells = [];
  for (var r = 0; r < n; r++) for (var c2 = 0; c2 < n; c2++) cells.push('display:block;background:' + (q.isDark(r, c2) ? '#15171A' : 'transparent'));
  return { n: n, cells: cells, svg: q.createSvgTag({ cellSize: 8, margin: 4, scalable: true }) };
};
TP.saveQr = function (text, name) {
  var q = TP.qr(text); if (!q) return;
  var blob = new Blob([q.svg], { type: 'image/svg+xml' }), a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = (name || 'qr') + '.svg'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
};

/* ===== QR 스캔 (안드로이드 크롬 등 BarcodeDetector 있는 브라우저만) ===== */
TP.scanOk = function () { return 'BarcodeDetector' in window && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia); };
TP.scan = function (video, onText) {
  var stopped = false, stream = null;
  if (!TP.scanOk()) return null;
  var det = new window.BarcodeDetector({ formats: ['qr_code'] });
  navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }).then(function (s) {
    stream = s; if (stopped) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
    video.srcObject = s; video.setAttribute('playsinline', ''); video.muted = true; video.play();
    (function look() {
      if (stopped) return;
      det.detect(video).then(function (codes) { if (codes && codes[0] && !stopped) onText(codes[0].rawValue); else setTimeout(look, 250); }, function () { setTimeout(look, 500); });
    })();
  }, function (e) { onText(null, e); });
  return { stop: function () { stopped = true; if (stream) stream.getTracks().forEach(function (t) { t.stop(); }); } };
};
TP.tableFromQr = function (text) {
  if (!text) return null;
  var m = /[?&]start=([A-Za-z0-9\-]+)/.exec(text) || /^([0-9]F-[A-Z]|310-1)$/i.exec(text.trim());
  return m ? m[1].toUpperCase() : null;
};

startLoop();
})();
