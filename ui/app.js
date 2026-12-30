import { FIND, AGE, AI, defaults, matches, blocker, pick, place, prepare, thumb, norm, SORT } from './core.js';
const { invoke, convertFileSrc } = window.__TAURI__.core, { listen } = window.__TAURI__.event;
const $ = s => document.querySelector(s), esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const P = {
  new: '<path d="M4 6h16M4 12h16M4 18h10"/>', shelf: '<path d="M4 4v16h16V4M4 12h16M8 12V7M12 12V5M16 12V8"/>',
  heart: '<path d="M12 20S4 15 4 9a4 4 0 0 1 8-1.5A4 4 0 0 1 20 9c0 6-8 11-8 11Z"/>', block: '<circle cx="12" cy="12" r="8"/><path d="m6.5 6.5 11 11"/>',
  find: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>', plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>', down: '<path d="m7 10 5 5 5-5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>', dn: '<path d="M12 5v14M6 13l6 6 6-6"/>', l: '<path d="m15 5-7 7 7 7"/>', r: '<path d="m9 5 7 7-7 7"/>',
  world: '<circle cx="12" cy="12" r="8.5"/><path d="M3.500 12h17M12 3.500c5 5 5 12 0 17M12 3.500c-5 5-5 12 0 17"/>', play: '<path d="M8 5v14l11-7Z"/>', pause: '<path d="M8 5v14M16 5v14"/>', star: '<path d="m12 4 2.5 5.2 5.5.8-4 4 1 5.700-5-2.700-5 2.700 1-5.700-4-4 5.500-.8Z"/>', sync: '<path d="M19 8a8 8 0 1 0 1 6M20 4v5h-5"/>', out: '<path d="M10 5H5v14h14v-5M14 5h5v5M19 5l-8 8"/>',
};
const ic = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;
const SAY = {
  login: 'pixivへのログインが必要', busy: 'pixivから待つように返された。10分後に再開できる', net: 'pixivにつながらなかった', refused: 'pixivに断られた', gone: '作品が見つからない', changed: 'pixivの作りが変わったため読めない',
};
const say = e => SAY[e] || `うまくいかなかった（${e}）`;
let S = defaults(), works = [], byId = new Map(), uid = null, seenTo = 0, ended = false, busy = '', note = '';
let seeking = false, res = null;   // the search on screen: { word, ids, total, page, end }
const v = { page: 'new', ex: 0, q: '', tag: null };
let list = [], spots = { at: [] }, cur = null, undo = null, tm;

const save = () => invoke('save', { settings: S });
async function reload() {
  const d = await invoke('load');
  works = d.works.map(prepare); byId = new Map(works.map(w => [w.id, w])); uid = d.uid; ended = d.end;
  if (d.settings) S = { ...S, ...d.settings };
  return d;
}
const ext = () => S.ext[v.ex - 1];
const fresh = e => { const no = blocker(S); return works.filter(w => w.feed && !w.gone && w.id > seenTo && !no(w) && (!e || matches(w, e))).length; };
const allTags = () => { const c = new Map(); for (const w of works) for (const t of w.tags) c.set(t, (c.get(t) || 0) + 1); return [...c].sort((a, b) => b[1] - a[1]).map(x => x[0]); };
const allUsers = () => { const m = new Map(); for (const w of works) if (w.uid && !m.has(w.uid)) m.set(w.uid, w.u); return m; };

const stars = n => `<div class="stars">${[1, 2, 3, 4, 5].map(i => `<button data-a="star" data-n="${i}" class="${i <= n ? 'on' : ''}" aria-label="評価${i}">${ic('star')}</button>`).join('')}</div>`;
const src = u => esc(convertFileSrc(u, 'pximg'));
const pic = w => w.gone && !w.url ? '<span class="lost">見られない作品</span>' : `<img src="${src(thumb(w.url))}" data-alt="${src(w.url)}" alt="" draggable="false">`;
const card = w => `<div class="shot"><button class="pic" data-a="open" aria-label="${esc(w.t || '作品')}を開く">${pic(w)}</button>${w.k === 2 ? '<span class="pg">うごイラ</span>' : w.n > 1 ? `<span class="pg">${w.n}枚</span>` : ''}<button class="hrt" data-a="mark" aria-pressed="${w.bid != null}" aria-label="ブックマーク">${ic('heart')}</button><div class="over">${w.tags.map(t => `<button data-a="tag" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div></div><h2>${esc(w.t)}</h2><button class="by" data-a="user">${esc(w.u)}</button>${v.page === 'mark' ? stars(w.star) : ''}`;

const NAV = [['new', '新着', 'new'], ['find', '検索', 'world'], ['shelf', '棚', 'shelf'], ['mark', 'ブックマーク', 'heart'], ['block', 'ブロック', 'block']];
function nav() {
  $('#nav').innerHTML = NAV.map(([k, t, i]) => `<button data-p="${k}" ${k === v.page ? 'aria-current="page"' : ''}>${ic(i)}${t}<b>${k === 'new' ? fresh() || '' : ''}</b></button>`).join('') + `<small>${esc(note)}</small>`;
}
const across = () => `<label class="num">横<input type="range" id="num" min="0" max="10" value="${S.n}" aria-valuetext="${S.n || '自動'}"><output>${S.n || '自動'}</output></label>`;
function head() {
  const p = v.page, f = document.activeElement, typed = f?.closest?.('#bar') && f.type !== 'range' ? { id: f.id, value: f.value, a: f.selectionStart, b: f.selectionEnd } : null; nav();
  $('#bar').innerHTML = `<h1>${NAV.find(x => x[0] === p)[1]}</h1>` + (p === 'block' ? '' : p === 'find' ? `<form class="find wide" id="ask">${ic('find')}<input id="word" list="dl-word" value="${esc(v.word || '')}" aria-label="pixivで検索" spellcheck="false" autocomplete="off"></form><datalist id="dl-word">${allTags().slice(0, 1000).map(t => `<option value="${esc(t)}">`).join('')}</datalist><button class="tool" data-a="target">${FIND[S.target]}${ic('down')}</button><button class="tool" data-a="age">${AGE[S.mode]}${ic('down')}</button><button class="tool" data-a="old" aria-label="${S.old ? '古い順' : '新しい順'}">${S.old ? '古い順' : '新しい順'}</button>${across()}` :
    (p === 'new' || p === 'mark' ? `<button class="tool ${busy ? 'spin' : ''}" data-a="sync" aria-label="更新" title="更新 (F5)">${ic('sync')}</button>` : '') +
    (p === 'mark' ? `<button class="tool" data-a="sort">${SORT[S.sort][0]}${ic('down')}</button><button class="tool" data-a="dir" aria-label="${S.desc ? '降順' : '昇順'}">${ic(S.desc ? 'dn' : 'up')}</button>` : '') +
    `${across()}<label class="find">${ic('find')}<input id="q" value="${esc(v.q)}" placeholder="作品・作者・タグ" spellcheck="false"></label>`);
  // A finished sync redraws the bar; whatever is being typed stays.
  const again = typed && $('#bar').querySelector('#' + CSS.escape(typed.id || '-'));
  if (again) { again.value = typed.value; again.focus(); again.setSelectionRange?.(typed.a, typed.b); }
  let s = '';
  if (p === 'new') {
    s = `<div class="tabs" role="tablist"><button role="tab" data-e="0" aria-selected="${!v.ex}">すべて</button>${S.ext.map((e, i) => `<button role="tab" data-e="${i + 1}" aria-selected="${v.ex === i + 1}">${esc(e.n)}<b>${fresh(e) || ''}</b></button>`).join('')}<button data-a="newex" aria-label="抽出を追加">${ic('plus')}</button></div>`;
    const e = ext();
    if (e) s += `<div class="rule">${e.tags.map(t => `<button class="chip" data-a="untag" data-t="${esc(t)}" aria-label="${esc(t)}を外す">${esc(t)}${ic('x')}</button>`).join('')}<button class="chip" data-a="addtag" aria-label="タグを追加">${ic('plus')}</button>${e.tags.length > 1 ? `<button class="sw" role="switch" aria-checked="${!!e.all}" data-a="all">全部のタグに一致<i></i></button>` : ''}<button class="sw" role="switch" aria-checked="${!!e.exact}" data-a="exact">完全一致<i></i></button><button class="sw" role="switch" aria-checked="${!!e.s}" data-a="auto">棚に自動で入れる<i></i></button></div>`;
  }
  if (p === 'find' && S.past.length) s = `<div class="rule">${S.past.map(t => `<span class="chip two" ${res?.word === t ? 'aria-current="true"' : ''}><button data-a="again" data-t="${esc(t)}">${esc(t)}</button><button data-a="forget" data-t="${esc(t)}" aria-label="${esc(t)}を消す">${ic('x')}</button></span>`).join('')}${res ? `<span class="sum">${res.total.toLocaleString()}個</span>` : ''}</div>`;
  if (p === 'mark') {
    const c = new Map();
    for (const w of works) if (w.bid != null) for (const t of w.tags) c.set(t, (c.get(t) || 0) + 1);
    const top = [...c].sort((a, b) => b[1] - a[1]).slice(0, 14);
    if (v.tag && !top.some(x => x[0] === v.tag)) top.unshift([v.tag, c.get(v.tag) || 0]);
    s = `<div class="rule">${top.map(([t, n]) => `<button class="chip" data-a="bt" data-t="${esc(t)}" aria-pressed="${v.tag === t}">${esc(t)} ${n}</button>`).join('')}</div>`;
  }
  $('#sub').innerHTML = s;
}
function body() {
  const view = $('#view');
  if (!uid) { list = []; view.innerHTML = `<div class="hello"><button class="pri" data-a="login">pixivにログイン</button></div>`; return; }
  if (v.page === 'block') {
    list = [];
    const col = (t, rows, k) => `<section><h2>${t}</h2>${rows.map(([key, name, n]) => `<div class="row"><span>${esc(name)}</span><em>${n}個</em><button data-a="free${k}" data-t="${esc(key)}">解除</button></div>`).join('')}<form class="add" data-k="${k}"><input id="add-${k}" list="dl-${k}" aria-label="${t}を追加" spellcheck="false"><button class="pri">ブロック</button></form></section>`;
    const users = allUsers(), names = new Map(); for (const n of users.values()) names.set(n, (names.get(n) || 0) + 1);
    view.innerHTML = `<div class="cols">${col('ユーザー', S.users.map(u => [u.id, u.n, works.filter(w => w.uid === u.id).length]), 'user')}${col('タグ', S.tags.map(t => [t, t, works.filter(w => w.keys.includes(norm(t))).length]), 'tag')}</div><datalist id="dl-user">${[...users].slice(0, 2000).map(([i, n]) => `<option value="${esc(names.get(n) > 1 ? `${n} #${i}` : n)}">`).join('')}</datalist><datalist id="dl-tag">${allTags().slice(0, 1000).map(t => `<option value="${esc(t)}">`).join('')}</datalist>`;
    return;
  }
  list = pick(v.page === 'find' ? (res?.ids || []).map(i => byId.get(i)).filter(Boolean) : works, S, { ...v, ext: v.page === 'new' ? ext() : null });
  const more = v.page === 'find' && res && !res.end ? `<button class="more tool" data-a="next60">続きを読む</button>` : v.page === 'new' && !ended ? `<button class="more tool" data-a="older">前の新着を読む</button>` : '';
  view.innerHTML = (list.length ? '<div class="grid"></div>' : `<p class="none">${busy && v.page !== 'find' || seeking && v.page === 'find' ? '読み込み中' : v.page === 'find' && !res ? '' : '作品がない'}</p>`) + (v.q ? `<button class="more tool" data-a="wide">${ic('world')}pixiv全体で「${esc(v.q)}」を検索</button>` : '') + more;
  lay();
}
// Positions are worked out for everything; only the cards near the screen exist.
function lay() {
  const g = $('.grid'); if (!g) return;
  const cut = v.page === 'new' ? list.findIndex(w => w.id <= seenTo) : -1;
  spots = place(list, g.clientWidth, S.n, (v.page === 'mark' ? 74 : 50) + 16, cut);
  g.style.height = spots.height + 'px';
  g.replaceChildren();
  if (spots.line != null) g.insertAdjacentHTML('beforeend', `<div class="seen" style="top:${spots.line}px">前回はここまで</div>`);
  paint();
}
function paint() {
  const g = $('.grid'); if (!g) return;
  const view = $('#view'), a = view.scrollTop - 900, b = view.scrollTop + view.clientHeight + 900, have = new Map([...g.querySelectorAll('.w')].map(e => [+e.dataset.i, e]));
  spots.at.forEach((p, i) => {
    const near = p.y + p.h + 90 > a && p.y < b, e = have.get(i);
    if (near && !e) {
      const d = document.createElement('article'); d.className = 'w'; d.dataset.i = i; d.dataset.w = list[i].id;
      d.style.cssText = `width:${p.w}px;left:${p.x}px;top:${p.y}px;--ph:${p.h}px`; d.innerHTML = card(list[i]);
      // Keep the reading order for the Tab key while cards come and go.
      g.insertBefore(d, [...g.children].find(x => +x.dataset.i > i) || null);
    } else if (!near && e) e.remove();
  });
}
function refresh(w) { const e = $(`.w[data-w="${w.id}"]`); if (e) e.innerHTML = card(w); }
const draw = () => { const y = $('#view').scrollTop; head(); body(); $('#view').scrollTop = y; paint(); if (cur) side(); };
const go = () => { draw(); $('#view').scrollTop = 0; paint(); };

// ---- search across pixiv
async function find(word, page = 1) {
  if (seeking) return;
  if (page === 1) { res = null; S.past = [word, ...S.past.filter(t => t !== word)].slice(0, 12); save(); Object.assign(v, { page: 'find', word, q: '' }); shut(); }
  seeking = true; page === 1 ? go() : document.querySelector('[data-a=next60]')?.classList.add('spin');
  try {
    // Pages where every work is blocked are passed over, but only a few at a time.
    for (let i = 0, got = 0; i < 3 && !got; i++, page++) {
      const r = await invoke('search', { word, target: S.target, old: S.old, mode: S.mode, noAi: S.tags.some(t => norm(t) === norm(AI)), page });
      for (const x of r.works) { const w = prepare(x), o = byId.get(w.id); if (o) Object.assign(o, w); else { works.push(w); byId.set(w.id, w); } }
      const had = new Set(res?.ids), no = blocker(S), add = r.ids.filter(i => !had.has(i));
      res = { word, ids: [...(res?.ids || []), ...add], total: r.total, page, end: !r.ids.length || page * 60 >= r.total };
      got = add.filter(i => !no(byId.get(i))).length; if (res.end) break;
    }
  } catch (e) { fail(e); if (res) res.stuck = true; }
  seeking = false; if (v.page === 'find') draw();
}
const nextPage = () => res && !res.end && find(res.word, res.page + 1);

// ---- animated works
let film = 0;
function play(frames, w) {
  const turn = ++film, box = $('.roll'), c = document.createElement('canvas'), g = c.getContext('2d'), k = Math.min(1, 1200 / Math.max(w.w, w.h));
  c.width = Math.round(w.w * k); c.height = Math.round(w.h * k); c.className = 'fit'; box.replaceChildren(c);
  const pics = frames.map(f => { const i = new Image(); i.src = convertFileSrc(f.url, 'pximg'); return i; });
  let at = 0, on = !matchMedia('(prefers-reduced-motion:reduce)').matches, due = 0;
  const show = () => { c.dataset.at = at; g.clearRect(0, 0, c.width, c.height); g.drawImage(pics[at], 0, 0, c.width, c.height); };
  const tick = t => {
    if (turn !== film || !c.isConnected) return;
    const i = pics[at];
    if (i.complete && i.naturalWidth) {
      if (!due) { show(); due = t + frames[at].ms; }
      // Falling behind (another window on top) skips the wait instead of racing to catch up.
      else if (on && t >= due) { at = (at + 1) % pics.length; due = pics[at].complete && pics[at].naturalWidth ? (show(), Math.max(due + frames[at].ms, t)) : 0; }
    } else if (i.complete) at = (at + 1) % pics.length;
    requestAnimationFrame(tick);
  };
  const b = $('#big [data-a=play]'), label = () => { b.innerHTML = ic(on ? 'pause' : 'play') + (on ? '一時停止' : '再生'); };
  toggle = () => { on = !on; label(); }; c.onclick = toggle; label(); requestAnimationFrame(tick);
}
let toggle = null;

// ---- one work, large
let shown = 0;
async function big(id) {
  cur = byId.get(id); const turn = ++shown; toggle = null;
  $('#big').innerHTML = `<div class="stage"><div class="roll" tabindex="0"><img src="${src(thumb(cur.url))}" alt="${esc(cur.t)}" class="fit" ${size(cur.w, cur.h)}></div><button class="nx" style="left:0" data-a="prev" aria-label="前">${ic('l')}</button><button class="nx" style="right:0" data-a="next" aria-label="次">${ic('r')}</button></div><aside></aside>`;
  $('#big').hidden = false; side(); $('.roll').focus({ preventScroll: true });
  await new Promise(r => setTimeout(r, 250));   // skipping past a work does not ask pixiv for it
  if (turn !== shown || cur.gone) return;
  try {
    if (cur.k === 2) { const f = cur.film ||= await invoke('ugoira', { id }); if (turn === shown) play(f, cur); return; }
    const l = cur.pages ||= await invoke('pages', { id });
    if (turn !== shown) return;
    $('.roll').innerHTML = l.map((p, i) => `<img src="${src(p.url)}" alt="${esc(cur.t)} ${i + 1}" loading="lazy" class="${l.length === 1 && p.h / p.w < TALLEST ? 'fit' : ''}" ${size(p.w, p.h)}>`).join('');
  } catch (e) { if (turn === shown) fail(e); }
}
const TALLEST = 2.2;
// pixiv's large picture is at most 1200 on its longer side; reserving that keeps the view still while it loads.
const size = (w, h) => { const k = Math.min(1, 1200 / Math.max(w, h)); return `width="${Math.round(w * k)}" height="${Math.round(h * k)}"`; };
function side() {
  const w = cur, was = $('#big [data-a=play]');
  $('#big aside').dataset.w = w.id;
  $('#big aside').innerHTML = `<button class="x" data-a="close" aria-label="閉じる">${ic('x')}</button><h2>${esc(w.t)}</h2><button data-a="user">${esc(w.u)}</button><div class="tg">${w.tags.map(t => `<button class="chip" data-a="tag" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>${w.d ? `<time>${new Date(w.d).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })}</time>` : ''}${w.bid != null ? stars(w.star) : ''}<div class="act"><button class="pri" data-a="mark">${w.bid != null ? 'ブックマークを解除' : 'ブックマーク'}</button>${w.k === 2 ? `<button class="tool" data-a="play">${ic('play')}再生</button>` : ''}<button class="tool" data-a="web">${ic('out')}pixivで開く</button></div>`;
  if (was && toggle) $('#big [data-a=play]').replaceWith(was);
}
const step = d => { const i = list.indexOf(cur); if (list.length) big(list[(i + d + list.length) % list.length].id); };
const shut = () => { $('#big').hidden = true; $('#big').innerHTML = ''; cur = null; shown++; toggle = null; };

// ---- messages and menus
function toast(t, u) {
  undo = u; $('#toast').innerHTML = `<span>${esc(t)}</span>${u ? '<button>元に戻す</button>' : ''}`; $('#toast').hidden = false;
  clearTimeout(tm); tm = setTimeout(() => { $('#toast').hidden = true; }, 6000);
}
$('#toast').onclick = e => { if (e.target.closest('button')) { $('#toast').hidden = true; undo(); } };
function fail(e) {
  if (e === 'login') { toast(say(e)); if (uid) { $('#toast').innerHTML += '<button data-login>ログイン</button>'; undo = () => invoke('sign_in'); } }
  else toast(say(e));
}
function menu(html, x, y, fn) {
  const m = $('#menu'); m.innerHTML = html; m.hidden = false; m.style.left = m.style.top = '0px';
  m.style.left = Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8)) + 'px'; m.style.top = Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8)) + 'px';
  m.onclick = e => { const b = e.target.closest('[data-i]'); if (b) { m.hidden = true; fn(b.dataset.i); } };
  m.onsubmit = e => { e.preventDefault(); const t = m.querySelector('input').value.trim(); if (t) { m.hidden = true; fn(t); } };
  (m.querySelector('input') || m.querySelector('button'))?.focus({ preventScroll: true });
}
const mi = (i, t, c = '') => `<button class="m ${c}" role="menuitem" data-i="${esc(i)}">${esc(t)}</button>`;

// ---- actions
function change(text, fn) { const old = structuredClone(S), ex = v.ex; fn(); save(); shelve(); toast(text, () => { S = old; v.ex = ex; save(); draw(); }); draw(); }
function block(kind, x) {
  const count = () => { const no = blocker(S); return works.filter(w => w.feed && !w.gone && no(w)).length; }, before = count(), old = structuredClone(S);
  if (kind === 'user') { if (S.users.some(u => u.id === x.id)) return; S.users.push(x); } else { if (S.tags.some(t => norm(t) === norm(x))) return; S.tags.push(x); }
  save(); toast(`「${kind === 'user' ? x.n : x}」をブロック（${count() - before}個）`, () => { S = old; save(); draw(); });
  if (cur && blocker(S)(cur) && v.page !== 'mark') shut();
  draw();
}
function makeExt(t) {
  let i = S.ext.findIndex(e => e.tags.some(x => norm(x) === norm(t)));
  if (i < 0) { S.ext.push({ n: t, tags: [t], s: false }); i = S.ext.length - 1; save(); }
  Object.assign(v, { page: 'new', ex: i + 1, q: '' }); shut(); go();
}
// Fills the shelf from the switched-on tabs. This never touches pixiv.
async function shelve() {
  const on = S.ext.filter(e => e.s), no = blocker(S), ids = works.filter(w => w.feed && !w.gone && w.shelf == null && !no(w) && on.some(e => matches(w, e))).map(w => w.id);
  if (!ids.length) return;
  for (const i of ids) byId.get(i).shelf = 0;
  await invoke('shelve', { ids, byHand: false });
}
async function mark(w) {
  if (w.wait) return; w.wait = true;
  const on = w.bid == null, old = w.bid;
  w.bid = on ? Number.MAX_SAFE_INTEGER : null; refresh(w); if (cur === w) side();
  try { w.bid = await invoke('mark', { id: w.id, on }); if (!on) toast('ブックマークを解除', () => mark(w)); }
  catch (e) { w.bid = old; fail(e); }
  w.wait = false; refresh(w); if (cur === w) side(); if (v.page === 'mark') draw();
}
async function run(name, fn) {
  if (busy) return; busy = name; draw();
  try { await fn(); } catch (e) { fail(e); }
  busy = ''; note = '';
  await reload(); await shelve(); draw();
}
const sync = () => run('feed', () => invoke('sync_feed'));
const syncMarks = () => run('marks', () => invoke('sync_marks'));
async function start() {
  const d = await reload(); seenTo = d.newest;
  draw();
  if (uid) { await sync(); await syncMarks(); }
}
listen('marks', e => { note = `ブックマーク ${e.payload.done}/${e.payload.total}`; nav(); });
listen('signin', async e => { if (e.payload === 'ok') { await reload(); draw(); await sync(); await syncMarks(); } else if (e.payload !== 'closed') toast(say(e.payload)); });

const tagMenu = (t, x, y) => menu(mi('only', 'このタグだけ') + mi('w', 'pixiv全体で検索') + S.ext.map((e, i) => e.tags.some(k => norm(k) === norm(t)) ? '' : mi('+' + i, `抽出「${e.n}」に加える`)).join('') + '<hr>' + mi('b', 'タグをブロック', 'red'), x, y, i => {
  if (i === 'only') makeExt(t); else if (i === 'w') find(t); else if (i === 'b') block('tag', t); else { const e = S.ext[+i.slice(1)]; change(`抽出「${e.n}」に「${t}」を追加`, () => e.tags.push(t)); }
});
const redo = () => { v.word = $('#word')?.value.trim() || v.word; save(); v.word ? find(v.word) : head(); };
const askTag = (x, y, fn) => { const no = new Set([...S.tags, ...S.ext.flatMap(e => e.tags)].map(norm)); menu(`<form><input id="tagin" aria-label="タグ" placeholder="タグ" spellcheck="false"><div class="sug">${allTags().filter(t => !no.has(norm(t))).slice(0, 12).map(t => `<button type="button" class="chip" data-i="${esc(t)}">${esc(t)}</button>`).join('')}</div></form>`, x, y, fn); };

document.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!e.target.closest('#menu')) $('#menu').hidden = true;
  if (!b || b.closest('#menu,#toast')) return;
  const d = b.dataset, q = b.getBoundingClientRect(), x = q.left, y = q.bottom + 4, w = byId.get(+b.closest('[data-w]')?.dataset.w), ex = ext();
  if (d.p) { Object.assign(v, { page: d.p, q: '' }); go(); if (d.p === 'find' && !res) $('#word').focus(); return; }
  if (d.e) { v.ex = +d.e; go(); return; }
  ({
    login() { invoke('sign_in').catch(fail); }, open() { big(w.id); }, prev() { step(-1); }, next() { step(1); }, close: shut, web() { invoke('open_web', { id: w.id }).catch(fail); },
    mark() { mark(w); }, tag() { tagMenu(d.t, x, y); },
    user() { menu(mi('s', 'この作者だけ') + '<hr>' + mi('b', 'ユーザーをブロック', 'red'), x, y, i => { if (i === 'b') block('user', { id: w.uid, n: w.u }); else { v.q = w.u; if (v.page === 'new') v.ex = 0; shut(); go(); } }); },
    star() { w.star = w.star === +d.n ? 0 : +d.n; invoke('star', { id: w.id, n: w.star }); if (cur === w) side(); if (v.page === 'mark' && S.sort === 'star' && !cur) draw(); else refresh(w); },
    sort() { menu(Object.entries(SORT).map(([k, s]) => mi(k, s[0], k === S.sort ? 'on' : '')).join(''), x, y, k => { S.sort = k; S.desc = !['user', 'title'].includes(k); save(); go(); }); },
    dir() { S.desc = !S.desc; save(); go(); }, bt() { v.tag = v.tag === d.t ? null : d.t; go(); },
    sync() { v.page === 'mark' ? syncMarks() : sync(); }, older() { run('older', () => invoke('older')); },
    again() { find(d.t); }, forget() { S.past = S.past.filter(t => t !== d.t); save(); head(); }, next60: nextPage, wide() { find(v.q.trim()); }, play() { toggle?.(); },
    target() { menu(Object.entries(FIND).map(([k, t]) => mi(k, t, k === S.target ? 'on' : '')).join(''), x, y, k => { S.target = k; redo(); }); },
    age() { menu(Object.entries(AGE).map(([k, t]) => mi(k, t, k === S.mode ? 'on' : '')).join(''), x, y, k => { S.mode = k; redo(); }); }, old() { S.old = !S.old; redo(); },
    newex() { askTag(x, y, makeExt); }, addtag() { askTag(x, y, t => { if (!ex.tags.some(k => norm(k) === norm(t))) { ex.tags.push(t); save(); shelve(); draw(); } }); },
    untag() { change(ex.tags.length > 1 ? `「${d.t}」を外した` : `抽出「${ex.n}」を解除`, () => { ex.tags = ex.tags.filter(t => t !== d.t); if (!ex.tags.length) { S.ext.splice(v.ex - 1, 1); v.ex = 0; } }); },
    all() { ex.all = !ex.all; save(); shelve(); go(); },
    exact() { ex.exact = !ex.exact; save(); shelve(); go(); },
    auto() { ex.s = !ex.s; save(); shelve(); head(); },
    freeuser() { change('ブロックを解除', () => { S.users = S.users.filter(u => u.id !== +d.t); }); }, freetag() { change('ブロックを解除', () => { S.tags = S.tags.filter(t => t !== d.t); }); },
  })[d.a]?.();
});
document.addEventListener('submit', e => {
  if (e.target.id === 'ask') { e.preventDefault(); const t = $('#word').value.trim(); if (t) find(t); return; }
  const f = e.target.closest('.add'); if (!f) return; e.preventDefault();
  const t = f.querySelector('input').value.trim(); if (!t) return;
  if (f.dataset.k === 'tag') return block('tag', t);
  const m = / #(\d+)$/.exec(t), u = [...allUsers()].find(([i, n]) => m ? i === +m[1] : n === t || String(i) === t);
  u ? block('user', { id: u[0], n: u[1] }) : toast('そのユーザーは手元にいない');
});
document.addEventListener('contextmenu', e => {
  if (e.target.closest('input')) return; e.preventDefault();
  const w = byId.get(+e.target.closest('[data-w]')?.dataset.w); if (!w) return;
  menu(mi('web', 'pixivで開く') + (w.shelf === 0 ? mi('off', '棚から外す') : mi('on', '棚に入れる')) + '<hr>' + mi('u', 'ユーザーをブロック', 'red') + '<h3>タグをブロック</h3>' + w.tags.map(t => mi('t' + t, t, 'red')).join(''), e.clientX, e.clientY, i => {
    const set = (on) => { w.shelf = on ? 0 : 1; on ? invoke('shelve', { ids: [w.id], byHand: true }) : invoke('unshelve', { id: w.id }); draw(); };
    if (i === 'web') invoke('open_web', { id: w.id }).catch(fail); else if (i === 'on') { set(true); toast('棚に入れた', () => set(false)); } else if (i === 'off') { set(false); toast('棚から外した', () => set(true)); }
    else if (i === 'u') block('user', { id: w.uid, n: w.u }); else block('tag', i.slice(1));
  });
});
let typing;
document.addEventListener('input', e => {
  if (e.target.id === 'q') { clearTimeout(typing); typing = setTimeout(() => { v.q = e.target.value; body(); $('#view').scrollTop = 0; paint(); }, 120); }
  if (e.target.id === 'num') { S.n = +e.target.value; e.target.setAttribute('aria-valuetext', S.n || '自動'); e.target.nextElementSibling.textContent = S.n || '自動'; lay(); save(); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'F5' || (e.ctrlKey && e.key === 'r')) { e.preventDefault(); if (uid) v.page === 'mark' ? syncMarks() : v.page === 'find' ? v.word && find(v.word) : sync(); return; }
  if (e.ctrlKey && e.key === 'f') { e.preventDefault(); ($('#q') || $('#word'))?.select(); return; }
  if (e.key === 'Escape') { if (!$('#menu').hidden) $('#menu').hidden = true; else shut(); return; }
  if (cur && $('#menu').hidden && !e.target.closest('input')) { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); if (e.key === ' ' && toggle && !e.target.closest('button')) { e.preventDefault(); toggle(); } }
});
// A picture without the larger size falls back to the small one the list named.
document.addEventListener('error', e => { const i = e.target; if (i.tagName === 'IMG' && i.dataset.alt && i.src !== i.dataset.alt) { i.src = i.dataset.alt; delete i.dataset.alt; } }, true);
// Reaching the end of the results asks for the next page. A failure leaves the button to press instead.
$('#view').addEventListener('scroll', () => { paint(); const t = $('#view'); if (v.page === 'find' && !seeking && !cur && t.scrollTop > 0 && t.scrollTop + t.clientHeight > t.scrollHeight - 300 && !res?.stuck) nextPage(); }, { passive: true });
let wide = 0; new ResizeObserver(() => { const w = $('#view').clientWidth; if (w !== wide) { wide = w; lay(); } }).observe($('#view'));
start().catch(fail);
