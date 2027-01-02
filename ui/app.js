import { FIND, AGE, ORDER, MANY, crowd, AI, defaults, matcher, isJust, upgrade, blocker, pick, place, prepare, thumb, norm, SORT, inside, tree, under, path, freeName, LOOK, look, goal } from './core.js';
const { invoke, convertFileSrc } = window.__TAURI__.core, { listen } = window.__TAURI__.event;
const $ = s => document.querySelector(s), esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`);
const P = {
  dir: '<path d="M3.500 6.500h6l2 2.500h9v10h-17Z"/>',
  new: '<path d="M4 6h16M4 12h16M4 18h10"/>', shelf: '<path d="M4 4v16h16V4M4 12h16M8 12V7M12 12V5M16 12V8"/>',
  heart: '<path d="M12 20S4 15 4 9a4 4 0 0 1 8-1.5A4 4 0 0 1 20 9c0 6-8 11-8 11Z"/>', block: '<circle cx="12" cy="12" r="8"/><path d="m6.5 6.5 11 11"/>',
  find: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>', plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>', down: '<path d="m7 10 5 5 5-5"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>', dn: '<path d="M12 5v14M6 13l6 6 6-6"/>', l: '<path d="m15 5-7 7 7 7"/>', r: '<path d="m9 5 7 7-7 7"/>',
  back: '<path d="M20 12H4.500M11 5.500 4.500 12l6.500 6.500"/>',
  tick: '<path d="m5.500 12.500 4.500 4.500 8.500-10"/>',
  gear: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.500"/><circle cx="8" cy="17" r="2.500"/>',
  world: '<circle cx="12" cy="12" r="8.5"/><path d="M3.500 12h17M12 3.500c5 5 5 12 0 17M12 3.500c-5 5-5 12 0 17"/>', play: '<path d="M8 5v14l11-7Z"/>', pause: '<path d="M8 5v14M16 5v14"/>', star: '<path d="m12 4 2.5 5.2 5.5.8-4 4 1 5.700-5-2.700-5 2.700 1-5.700-4-4 5.500-.8Z"/>', sync: '<path d="M19 8a8 8 0 1 0 1 6M20 4v5h-5"/>', out: '<path d="M10 5H5v14h14v-5M14 5h5v5M19 5l-8 8"/>',
};
const ic = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${P[n]}</svg>`;
const SAY = {
  login: 'ログインが必要', busy: 'pixivの制限中・10分後に再開', net: 'pixivに接続できない', refused: 'pixivに拒否された', gone: '作品なし', changed: 'pixivの仕様変更で読めない',
  place: '更新失敗・保存先に書き込めない', swap: '更新失敗・Tixiv.exeを差し替えられない', moved: '更新失敗・Tixiv.exeが元の場所にない', broken: '更新失敗・ファイル破損', start: '更新失敗・新しい版が起動しない',
};
const say = e => SAY[e] || `エラー（${e}）`;
let settled = false, S = defaults(), works = [], byId = new Map(), uid = null, premium = false, phone = false, seenTo = 0, ended = false, busy = '', note = '', newer = null, got = null;
let seeking = false, res = null;   // the search on screen: { word, ids, total, page, end }, with `people` for users or `who` and `all` for one artist
let folders = [], sel = new Set(), anchor = null, drag = null;   // the shelf, and the works chosen in any list
const touch = matchMedia('(hover:none)').matches;   // a phone: no pointer to hover or drag with
const v = { dir: 0, page: 'new', ex: 0, q: '', tag: null };
let list = [], spots = { at: [] }, cur = null, undo = null, tm;

const save = () => invoke('save', { settings: S });
async function reload() {
  const d = await invoke('load');
  works = d.works.map(prepare); byId = new Map(works.map(w => [w.id, w])); if (cur) { const w = byId.get(cur.id); if (w) cur = Object.assign(w, { pages: cur.pages, film: cur.film }); } uid = d.uid; premium = d.premium; phone = d.phone; ended = d.end; folders = d.folders; if (!folders.some(f => f.id === v.dir)) v.dir = 0;
  // Read once: replacing them later would lose a change made in a menu that was open meanwhile.
  if (!settled) { settled = true; if (d.settings) S = upgrade({ ...S, ...d.settings }); }
  return d;
}
const ext = () => S.ext[v.ex - 1];
const fresh = e => { const no = blocker(S), on = e && matcher(e); return works.filter(w => w.feed && !w.gone && w.id > seenTo && !no(w) && (!on || on(w))).length; };
const allTags = () => { const c = new Map(); for (const w of works) for (const t of w.tags) c.set(t, (c.get(t) || 0) + 1); return [...c].sort((a, b) => b[1] - a[1]).map(x => x[0]); };
const allUsers = () => { const m = new Map(); for (const w of works) if (w.uid && !m.has(w.uid)) m.set(w.uid, w.u); return m; };

const stars = n => `<div class="stars">${[1, 2, 3, 4, 5].map(i => `<button data-a="star" data-n="${i}" class="${i <= n ? 'on' : ''}" aria-label="評価${i}">${ic('star')}</button>`).join('')}</div>`;
const src = u => esc(convertFileSrc(u, 'pximg'));
// A picture arrives with an effect the first time only; scrolling back to it shows it at once.
const met = new Set(), soon = u => (met.has(convertFileSrc(u, 'pximg')) ? '' : 'class="wait"');
const pic = w => w.gone && !w.url ? '<span class="lost">閲覧不可</span>' : `<img ${soon(thumb(w.url))} src="${src(thumb(w.url))}" data-alt="${src(w.url)}" alt="" draggable="false">`;
const card = w => `<div class="shot"><button class="pic" data-a="open" aria-label="${esc(w.t || '作品')}を開く">${pic(w)}</button>${w.k === 2 ? '<span class="pg">うごイラ</span>' : w.n > 1 ? `<span class="pg">${w.n}枚</span>` : ''}<button class="box" data-a="pick" aria-pressed="${sel.has(w.id)}" aria-label="選択"><i>${ic('tick')}</i></button><button class="hrt" data-a="mark" aria-pressed="${w.bid != null}" aria-label="ブックマーク">${ic('heart')}</button>${w.shelf === 0 && v.page !== 'shelf' ? `<span class="kept" title="本棚に追加済み">${ic('shelf')}</span>` : ''}</div>${look(S, 'names') === 'on' ? `<h2>${esc(w.t)}</h2><button class="by" data-a="user">${esc(w.u)}</button>` : ''}${v.page === 'mark' ? stars(w.star) : ''}`;

const NAV = [['new', '新着', 'new'], ['find', '検索', 'world'], ['shelf', '本棚', 'shelf'], ['mark', 'ブックマーク', 'heart']], ASIDE = [['block', 'ブロック', 'block'], ['set', '設定', 'gear']];
function nav() {
  $('#nav').innerHTML = NAV.map(([k, t, i]) => `<button data-p="${k}" ${k === v.page ? 'aria-current="page"' : ''}>${ic(i)}${t}<b>${k === 'new' ? fresh() || '' : ''}</b></button>`).join('') + `<small>${esc(note)}</small>` + (newer ? `<button class="upd" data-a="update" ${got == null ? '' : 'disabled'}>${ic('sync')}${got == null ? `${esc(newer)}に更新` : `更新中 ${got}%`}</button>` : '');
}
const across = () => `<label class="num">横<input type="range" id="num" min="0" max="10" value="${S.n}" aria-valuetext="${S.n || '自動'}"><output>${S.n || '自動'}</output></label>`;
const noAi = () => S.tags.some(t => norm(t) === norm(AI)), aiTool = off => `<button class="tool" data-a="ai" ${off ? 'disabled' : ''}>${noAi() ? 'AIなし' : 'AIあり'}</button>`;
const order = () => S.order === 'hot' && !premium ? 'new' : S.order;
function head() {
  const p = v.page, f = document.activeElement, typed = f?.closest?.('#bar') && f.type !== 'range' ? { id: f.id, value: f.value, a: f.selectionStart, b: f.selectionEnd } : null; nav();
  $('#bar').innerHTML = `<h1>${[...NAV, ...ASIDE].find(x => x[0] === p)[1]}</h1>` + (p === 'block' || p === 'set' ? '' : p === 'find' ? `<form class="find wide" id="ask">${ic('find')}<input id="word" list="dl-word" value="${esc(v.word || '')}" aria-label="pixivで検索" spellcheck="false" autocomplete="off">${res?.total != null ? `<b class="sum">${res.total.toLocaleString()}個</b>` : ''}</form><datalist id="dl-word">${allTags().slice(0, 1000).map(t => `<option value="${esc(t)}">`).join('')}</datalist><button class="tool" data-a="target">${FIND[S.target]}${ic('down')}</button><button class="tool" data-a="age" ${v.who || S.target === 'user' ? 'disabled' : ''}>${AGE[S.mode]}${ic('down')}</button><button class="tool" data-a="order" ${v.who || S.target === 'user' ? 'disabled' : ''}>${ORDER[order()]}${ic('down')}</button><button class="tool" data-a="many" aria-pressed="${S.many > 0}" ${v.who || S.target === 'user' ? 'disabled' : ''}>${S.many ? `${S.many}users以上` : '人気'}${ic('down')}</button>${aiTool(S.target === 'user' && !v.who)}${across()}` :
    (p === 'new' || p === 'mark' ? `<button class="tool ${busy ? 'spin' : ''}" data-a="sync" aria-label="更新" title="更新 (F5)">${ic('sync')}</button>` : '') + (p === 'new' ? aiTool() : '') +
    (p === 'mark' ? `<button class="tool" data-a="sort">${SORT[S.sort][0]}${ic('down')}</button><button class="tool" data-a="dir" aria-label="${S.desc ? '降順' : '昇順'}">${ic(S.desc ? 'dn' : 'up')}</button>` : '') +
    `${across()}<label class="find">${ic('find')}<input id="q" value="${esc(v.q)}" placeholder="作品・作者・タグ" spellcheck="false"></label>`) + `<span class="side">${ASIDE.map(([k, t, i]) => `<button data-p="${k}" aria-label="${t}" title="${t}" ${k === p ? 'aria-current="page"' : ''}>${ic(i)}</button>`).join('')}</span>`;
  // A finished sync redraws the bar; whatever is being typed stays.
  const again = typed && $('#bar').querySelector('#' + CSS.escape(typed.id || '-'));
  if (again) { again.value = typed.value; again.focus(); again.setSelectionRange?.(typed.a, typed.b); }
  let s = '';
  if (p === 'new') {
    s = `<div class="tabs" role="tablist"><button role="tab" data-e="0" aria-selected="${!v.ex}">すべて</button>${S.ext.map((e, i) => `<button role="tab" data-e="${i + 1}" aria-selected="${v.ex === i + 1}" title="${esc(e.n)}"><span>${esc(e.n)}</span><b>${fresh(e) || ''}</b></button>`).join('')}<button data-a="newex" aria-label="抽出を追加">${ic('plus')}</button></div>`;
    const e = ext();
    if (e) s += `<div class="rule">${e.tags.map(t => { const j = isJust(e, t); return `<span class="chip two word" title="${esc(t)}"><button data-a="exact" data-t="${esc(t)}" aria-pressed="${j}" aria-label="${esc(t)} 完全一致"><span>${esc(t)}</span><small>${j ? '完全' : '部分'}</small></button><button data-a="untag" data-t="${esc(t)}" aria-label="${esc(t)}を外す">${ic('x')}</button></span>`; }).join('')}<button class="chip" data-a="addtag" aria-label="タグを追加">${ic('plus')}</button>${e.tags.length > 1 ? `<button class="sw" role="switch" aria-checked="${!!e.all}" data-a="all">すべて一致<i></i></button>` : ''}</div>`;
  }
  if (p === 'shelf' && uid) s = `<div class="rule path"><button data-a="cd" data-f="0" ${v.dir ? '' : 'aria-current="true"'}>本棚</button>${path(folders, v.dir).map(f => `${ic('r')}<button data-a="${f.id === v.dir ? 'dirmenu' : 'cd'}" data-f="${f.id}" ${f.id === v.dir ? 'aria-current="true"' : ''}><span>${esc(f.n)}</span>${f.id === v.dir ? ic('down') : ''}</button>`).join('')}<button class="chip" data-a="mkdir">${ic('plus')}フォルダ</button>${folders.some(f => f.up === v.dir) ? `<button class="sw" role="switch" aria-checked="${!!S.deep}" data-a="deep">サブフォルダも表示<i></i></button>` : ''}</div>`;
  if (p === 'find' && v.who) s = `<div class="rule artist">${faceTag(v.who.id, v.who.n)}<b>${esc(v.who.n)}</b></div>`;
  else if (p === 'find' && S.target !== 'user' && S.past.length) s = `<div class="rule many">${S.past.map(t => `<span class="chip two" title="${esc(t)}" ${res?.word === t ? 'aria-current="true"' : ''}><button data-a="again" data-t="${esc(t)}"><span>${esc(t)}</span></button><button data-a="forget" data-t="${esc(t)}" aria-label="${esc(t)}を消す">${ic('x')}</button></span>`).join('')}</div>`;
  if (p === 'mark') {
    const c = new Map();
    for (const w of works) if (w.bid != null) for (const t of w.tags) c.set(t, (c.get(t) || 0) + 1);
    const top = [...c].sort((a, b) => b[1] - a[1]).slice(0, 14);
    if (v.tag && !top.some(x => x[0] === v.tag)) top.unshift([v.tag, c.get(v.tag) || 0]);
    s = `<div class="rule many">${top.map(([t, n]) => `<button class="chip" data-a="bt" data-t="${esc(t)}" aria-pressed="${v.tag === t}" title="${esc(t)}"><span>${esc(t)}</span><em>${n}</em></button>`).join('')}</div>`;
  }
  // The actions for chosen works lie over the page buttons, so that choosing never moves the pictures.
  $('#picks').hidden = !sel.size;
  if (sel.size) $('#picks').innerHTML = `<b>${sel.size}個選択</b><button class="chip" data-a="selall" ${listed().length > sel.size ? '' : 'disabled'}>すべて選択</button>${p === 'shelf' ? '<button class="chip" data-a="moveto">フォルダに移す</button><button class="chip red" data-a="takeoff">本棚から外す</button>' : '<button class="chip go" data-a="keep">本棚に入れる</button>'}<button class="chip" data-a="unsel">キャンセル</button>`;
  $('#sub').innerHTML = s;
}
function body() {
  const view = $('#view');
  if (v.page === 'set') { list = []; view.innerHTML = settings(); return; }
  if (!uid) { list = []; view.innerHTML = `<div class="hello"><button class="pri" data-a="login">pixivにログイン</button></div>`; return; }
  if (v.page === 'block') {
    list = [];
    const col = (t, rows, k) => `<section><h2>${t}</h2>${rows.map(([key, name, n]) => `<div class="row"><span>${esc(name)}</span><em>${n}個</em><button data-a="free${k}" data-t="${esc(key)}">解除</button></div>`).join('')}<form class="add" data-k="${k}"><input id="add-${k}" list="dl-${k}" aria-label="${t}を追加" spellcheck="false"><button class="pri">ブロック</button></form></section>`;
    const users = allUsers(), names = new Map(); for (const n of users.values()) names.set(n, (names.get(n) || 0) + 1);
    view.innerHTML = `<div class="cols">${col('ユーザー', S.users.map(u => [u.id, u.n, works.filter(w => w.uid === u.id).length]), 'user')}${col('タグ', S.tags.map(t => [t, t, works.filter(w => w.keys.includes(norm(t))).length]), 'tag')}</div><datalist id="dl-user">${[...users].slice(0, 2000).map(([i, n]) => `<option value="${esc(names.get(n) > 1 ? `${n} #${i}` : n)}">`).join('')}</datalist><datalist id="dl-tag">${allTags().slice(0, 1000).map(t => `<option value="${esc(t)}">`).join('')}</datalist>`;
    return;
  }
  list = listed();
  const boxes = v.page === 'shelf' && !v.q ? dirs() : '';
  const folk = v.page === 'find' && res?.people?.filter(u => !S.users.some(x => x.id === u.id));
  view.innerHTML = boxes + (folk?.length ? `<div class="people">${folk.map(u => `<button data-a="artist" data-u="${u.id}" data-n="${esc(u.n)}" title="${esc(u.n)}">${faceTag(u.id, u.n)}<b>${esc(u.n)}</b></button>`).join('')}</div>` : list.length ? (v.page === 'find' && res?.top?.includes(list[0].id) ? '<h2 class="best">人気作品</h2>' : '') + '<div class="grid"></div>' : boxes ? '' : `<p class="none">${busy && v.page !== 'find' || seeking && v.page === 'find' ? '読み込み中' : v.page === 'find' && !res ? '' : folk ? '該当なし' : '作品なし'}</p>`) + (v.q ? `<button class="more tool" data-a="wide">${ic('world')}<span>pixivで「${esc(v.q)}」を検索</span></button>` : '') + more();
  lay();
}
// The few popular works pixiv names come first, and only there.
const wanted = () => { const top = res?.top || [], t = new Set(top); return [...top, ...(res?.ids || []).filter(i => !t.has(i))]; };
const listed = () => pick(v.page === 'find' ? wanted().map(i => byId.get(i)).filter(Boolean) : works, S, { ...v, ext: v.page === 'new' ? ext() : null, dirs: S.deep || v.q ? v.dir && under(folders, v.dir) : new Set([v.dir]) });
const ask = () => v.page === 'find' && res && !res.end ? `<button class="more tool" data-a="next60">さらに読み込む</button>` : v.page === 'new' && hunt ? `<button class="more tool" data-a="halt">停止（${found() - hunt.from}個確認済み）</button>` : v.page === 'new' && ended && uid ? '<p class="none">これ以前はなし</p>' : v.page === 'new' && !ended ? `<button class="more tool ${busy ? 'spin' : ''}" data-a="older">${busy === 'older' ? '読み込み中' : 'さらに読み込む'}</button>` : '';
// How many works of the feed are here, how many of them the tab takes, and how far back they go.
let depth = 0;
function reach() {
  const l = works.filter(w => w.feed); if (!l.length) return '';
  const old = l.reduce((a, w) => w.d && w.d < a ? w.d : a, Infinity), e = ext(), no = blocker(S), on = e && matcher(e);
  return [`${l.length.toLocaleString()}個`, e && `一致${l.filter(w => !w.gone && !no(w) && on(w)).length.toLocaleString()}個`, old < Infinity && `${new Date(old).toLocaleDateString('ja-JP', { dateStyle: 'medium' })}以降`, busy === 'older' && depth && `${depth}ページ目`].filter(Boolean).join('\u2003');
}
const more = () => `<div class="foot">${v.page === 'new' && uid ? `<p class="reach">${reach()}</p>` : ''}${ask()}</div>`;
// Works added at the end leave the cards above untouched. Anything else is drawn afresh.
function grow() {
  const g = $('.grid'), next = listed();
  if (!g || next.length < list.length || list.some((w, i) => w.id !== next[i].id)) return draw();
  list = next; head(); spots = place(list, g.clientWidth, S.n, below(), cutAt()); g.style.height = spots.height + 'px'; paint();
  foot();
}
function foot() { $('#view>.foot')?.remove(); $('#view').insertAdjacentHTML('beforeend', more()); }
// Room under each picture for its title, artist and stars, and the gap to the next one.
const below = () => (look(S, 'names') === 'on' ? 50 : v.page === 'mark' ? 4 : 0) + (v.page === 'mark' ? 24 : 0) + (look(S, 'names') === 'on' || v.page === 'mark' ? 12 : 8);
const cutAt = () => v.page === 'new' ? list.findIndex(w => w.id <= seenTo) : v.page === 'find' && res?.top?.length && res.top.includes(list[0]?.id) ? list.findIndex(w => !res.top.includes(w.id)) : -1;
// Positions are worked out for everything; only the cards near the screen exist.
function lay() {
  const g = $('.grid'); if (!g) return;
  spots = place(list, g.clientWidth, S.n, below(), cutAt());
  g.style.height = spots.height + 'px';
  g.replaceChildren();
  if (spots.line != null) g.insertAdjacentHTML('beforeend', `<div class="seen" style="top:${spots.line}px">${v.page === 'find' ? ORDER[order()] : '閲覧済み'}</div>`);
  paint();
}
function paint() {
  const g = $('.grid'); if (!g) return;
  const view = $('#view'), top = view.getBoundingClientRect().top - g.getBoundingClientRect().top, a = top - 900, b = top + view.clientHeight + 900, have = new Map([...g.querySelectorAll('.w')].map(e => [+e.dataset.i, e]));
  spots.at.forEach((p, i) => {
    const near = p.y + p.h + 90 > a && p.y < b, e = have.get(i);
    if (near && !e) {
      const d = document.createElement('article'); d.className = 'w'; d.dataset.i = i; d.dataset.w = list[i].id;
      d.style.cssText = `width:${p.w}px;left:${p.x}px;top:${p.y}px;--ph:${p.h}px`; d.innerHTML = card(list[i]);
      d.classList.toggle('sel', sel.has(list[i].id)); if (v.page === 'shelf') d.draggable = !touch;
      // Keep the reading order for the Tab key while cards come and go.
      g.insertBefore(d, [...g.children].find(x => +x.dataset.i > i) || null);
    } else if (!near && e) e.remove();
  });
}
function refresh(w) { const e = $(`.w[data-w="${w.id}"]`); if (e) e.innerHTML = card(w); }
const draw = () => { const y = $('#view').scrollTop; head(); body(); $('#view').classList.toggle('picking', sel.size > 0); $('#view').scrollTop = y; paint(); if (cur) side(); hold(); };
const go = () => { leave($('#view').scrollTop); draw(); $('#view').scrollTop = 0; paint(); };

// ---- back and forward, like a browser: the side buttons of a mouse, or Alt with an arrow
let past = [], ahead = [], here = null;
const spot = () => ({ page: v.page, dir: v.page === 'shelf' ? v.dir : 0, ex: v.page === 'new' ? ext()?.n : undefined, q: v.q, tag: v.tag, word: v.page === 'find' ? v.word : undefined, who: v.page === 'find' ? v.who : undefined, whoId: v.page === 'find' ? v.who?.id : undefined, res: v.page === 'find' ? res : null, y: 0 });
const same = (a, b) => ['page', 'dir', 'ex', 'q', 'tag', 'word', 'whoId'].every(k => a[k] === b[k]);
function leave(y) {
  const now = spot(); if (here && same(here, now)) { here.res = now.res; return; }
  unpick();
  // A search page without a search is not worth coming back to.
  if (here && !(here.page === 'find' && !here.word && !here.whoId)) { past = [...past.slice(-49), { ...here, y }]; ahead = []; }
  here = now;
}
function travel(from, to) {
  // A tab or folder that is gone meanwhile leads to its parent page, which may be the one on screen.
  for (let e; e = from.pop();) {
    e = { ...e, dir: folders.some(f => f.id === e.dir) ? e.dir : 0, ex: S.ext.some(x => x.n === e.ex) ? e.ex : undefined };
    if (same(e, spot())) continue;
    to.push({ ...here, y: $('#view').scrollTop }); here = e;
    Object.assign(v, { page: e.page, q: e.q, tag: e.tag, ex: S.ext.findIndex(x => x.n === e.ex) + 1 });
    if (e.page === 'shelf') v.dir = e.dir;
    if (e.page === 'find') { v.word = e.word; v.who = e.who; res = e.res || (res?.word === e.word && res?.who?.id === e.whoId ? res : null); }
    clearTimeout(typing); document.activeElement?.blur(); unpick(); draw(); $('#view').scrollTop = e.y; paint();
    if (e.page === 'find' && !res && (e.word || e.who)) find(e.word, 1, e.who);
    return;
  }
}
function back() { if (!$('#menu').hidden) $('#menu').hidden = true; else if (cur) shut(); else if (sel.size) { unpick(); marks(); } else travel(past, ahead); }
// A phone's back button does the same while there is something to go back to, and leaves the app otherwise. Android has to know beforehand.
let held = false;
function hold() { const on = !$('#menu').hidden || !!cur || sel.size > 0 || past.length > 0; if (phone && on !== held) { held = on; invoke('hold_back', { on }); } }
addEventListener('phoneback', () => { back(); hold(); });
new MutationObserver(hold).observe($('#menu'), { attributeFilter: ['hidden'] }); new MutationObserver(hold).observe($('#big'), { attributeFilter: ['hidden'] });
function forward() { if ($('#menu').hidden && !cur) travel(ahead, past); }
document.addEventListener('mousedown', e => { if (e.button > 2) e.preventDefault(); });
document.addEventListener('mouseup', e => { if (e.button === 3 || e.button === 4) { e.preventDefault(); e.button === 3 ? back() : forward(); } });

// ---- settings of the app itself
let version = '';
// Each setting shows what it does: the theme in its own colours, the size at its own size, the arrival by playing it.
const NIGHT = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><path fill="#24365f" d="M0 0h480v270H0z"/><path fill="#31497c" d="M0 150 90 96l80 50 96-72 110 84 104-46v158H0z"/><circle cx="352" cy="84" r="46" fill="#f6d365"/><circle cx="334" cy="74" r="40" fill="#24365f"/><path fill="#101a33" d="M0 214h480v56H0z"/><path fill="#101a33" d="M150 216c-4-44 8-62 26-70l-4-30 20 15h20l20-15-3 34c16 14 22 38 20 66 20 2 34-6 36-26 2-10 14-8 13 2-3 32-28 42-60 40z"/><path fill="#f6d365" d="M186 143h7v7h-7zm22 0h7v7h-7z"/><path fill="#fff" d="M60 42h5v5h-5zm84 30h4v4h-4zM250 34h5v5h-5zm180 104h4v4h-4zM36 104h4v4h-4z"/></svg>');
const FACE = {
  theme: (x, t) => `<span class="mini" data-look="${x}"><i></i><i></i><i></i></span><b>${t}</b>`,
  color: (x, t) => `<span class="paint" data-color="${x}">${ic('tick')}</span>`,
  zoom: (x, t) => `<b style="font-size:${x * .14}px">${t}</b>`,
  load: (x, t) => `<span class="still"><img src="${NIGHT}" alt="" draggable="false"></span><b>${t}</b>`,
  start: (x, t) => `${ic(NAV.find(n => n[0] === x)[2])}<b>${t}</b>`,
};
function settings() {
  const row = (k, [t, l]) => k === 'names'
    ? `<div class="opt"><h2 id="o-${k}">${t}</h2><button class="sw" role="switch" data-a="look" data-k="${k}" data-x="${look(S, k) === 'on' ? 'off' : 'on'}" aria-checked="${look(S, k) === 'on'}" aria-labelledby="o-${k}"><i></i></button></div>`
    : `<div class="opt"><h2 id="o-${k}">${t}</h2><div class="seg ${k}" role="radiogroup" aria-labelledby="o-${k}">${(k === 'zoom' ? ['90', '100', '110', '125', '150'] : Object.keys(l)).map(x => `<button role="radio" data-a="look" data-k="${k}" data-x="${x}" aria-checked="${look(S, k) === x}" aria-label="${l[x]}" title="${l[x]}">${FACE[k](x, l[x])}</button>`).join('')}</div></div>`;
  return `<div class="set">${Object.entries(LOOK).filter(([k]) => !phone || k !== 'zoom').map(e => row(...e)).join('')}<footer><b>Tixiv ${esc(version)}</b><button data-a="check">更新を確認</button><span>開発者 古野月雲</span></footer></div>`;
}
function dress() {
  const r = document.documentElement, t = look(S, 'theme');
  r.dataset.theme = t; r.dataset.color = look(S, 'color');
  return invoke('look', { theme: t, zoom: +look(S, 'zoom') });
}

// ---- folders of the shelf. Only the ledger on this computer changes.
const dirName = id => folders.find(f => f.id === id)?.n || '本棚';
function dirs() {
  const no = blocker(S), own = new Map();
  for (const w of works) if (w.shelf === 0 && !w.gone && !no(w)) { const k = w.dir || 0; own.has(k) ? own.get(k).push(w) : own.set(k, [w]); }
  const l = inside(folders, v.dir).map(f => { const a = [...under(folders, f.id)].flatMap(i => own.get(i) || []); return `<button class="dir" data-a="cd" data-f="${f.id}" draggable="true">${a[0] ? `<img src="${src(thumb(a[0].url))}" data-alt="${src(a[0].url)}" alt="" draggable="false">` : ic('dir')}<span>${esc(f.n)}</span><b>${a.length}</b></button>`; });
  return l.length ? `<div class="dirs">${l.join('')}</div>` : '';
}
const cd = id => { v.dir = id; v.q = ''; unpick(); go(); };
const askName = (x, y, was, fn) => { menu(`<form><input aria-label="フォルダの名前" placeholder="フォルダの名前" maxlength="80" value="${esc(was)}" spellcheck="false"><button class="pri">${was ? '変更' : '作成'}</button></form>`, x, y, fn); $('#menu input').select(); };
async function mkdir(up, name) {
  const n = freeName(folders, up, name), id = await invoke('folder', { id: null, parent: up, name: n });
  if (id == null) throw 'folder';
  folders.push({ id, up, n }); return id;
}
async function setDir(f, up, name) {
  const n = freeName(folders, up, name, f.id);
  if (await invoke('folder', { id: f.id, parent: up, name: n }) == null) return toast('移動できない');
  Object.assign(folders.find(x => x.id === f.id) || {}, { up, n }); draw();
}
async function moveDir(id, up) {
  const f = { ...folders.find(x => x.id === id) }; if (f.up === up) return;
  await setDir(f, up, f.n); toast(`「${f.n}」を「${dirName(up)}」に移した`, () => setDir(f, f.up, f.n).catch(fail));
}
// What was inside moves up one level, in the ledger and here alike.
async function dropDir(id) {
  const f = folders.find(x => x.id === id), kids = folders.filter(x => x.up === id), held = works.filter(w => w.dir === id).map(w => w.id);
  await invoke('drop_folder', { id });
  folders = folders.filter(x => x !== f); for (const k of kids) k.up = f.up; for (const i of held) byId.get(i).dir = f.up;
  if (v.dir === id) v.dir = f.up; unpick(); draw();
  toast(`「${f.n}」を削除（中身は「${dirName(f.up)}」へ）`, async () => {
    try {
      await invoke('folder', { id, parent: f.up, name: f.n }); folders.push(f);
      for (const k of kids) await setDir(k, id, k.n);
      const back = held.filter(i => byId.get(i)?.shelf === 0); if (back.length) await invoke('shelve', { ids: back, byHand: true, folder: id });
      for (const i of back) byId.get(i).dir = id;
    } catch (e) { fail(e); } draw();
  });
}
async function put(ids, to, had = 0) {
  const was = ids.map(i => byId.get(i)).filter(w => w && !(w.shelf === 0 && (w.dir || 0) === to)).map(w => [w.id, w.shelf, w.dir || 0]); if (!was.length) return;
  const set = async (l, f) => { if (l.length) await invoke('shelve', { ids: l, byHand: true, folder: f }); for (const i of l) Object.assign(byId.get(i), { shelf: 0, dir: f }); };
  await set(was.map(x => x[0]), to); unpick(); draw();
  toast(`${was.length > 1 ? was.length + '個を' : ''}「${dirName(to)}」に${was.every(x => x[1] === 0) ? '移した' : '入れた'}${had ? `（${had}個は追加済み）` : ''}`, async () => {
    try { for (const f of new Set(was.map(x => x[2]))) await set(was.filter(x => x[1] === 0 && x[2] === f).map(x => x[0]), folders.some(x => x.id === f) ? f : 0); await off(was.filter(x => x[1] === 1).map(x => x[0])); await clear(was.filter(x => x[1] == null).map(x => x[0])); } catch (e) { fail(e); } draw();
  });
}
async function off(ids) { if (ids.length) await invoke('unshelve', { ids }); for (const i of ids) byId.get(i).shelf = 1; }
// Undoing an addition of a work that was never on the shelf leaves no trace.
async function clear(ids) { if (ids.length) await invoke('undo_shelve', { ids }); for (const i of ids) Object.assign(byId.get(i), { shelf: null, dir: 0 }); }
async function takeOff(ids) {
  await off(ids); unpick(); draw();
  toast(`${ids.length}個を本棚から外した`, async () => {
    try { for (const [folder, l] of Map.groupBy(ids, i => folders.some(f => f.id === byId.get(i).dir) ? byId.get(i).dir : 0)) { await invoke('shelve', { ids: l, byHand: true, folder }); for (const i of l) Object.assign(byId.get(i), { shelf: 0, dir: folder }); } } catch (e) { fail(e); } draw();
  });
}
// `not` is a folder being moved: it cannot go inside itself.
function pickDir(x, y, fn, not) {
  const no = not ? under(folders, not) : new Set(), row = (i, t, icon, deep) => `<button class="m" role="menuitem" data-i="${i}" style="padding-inline-start:${12 + Math.min(deep, 8) * 16}px">${ic(icon)}<span>${esc(t)}</span></button>`;
  menu(row(0, '本棚', 'shelf', 0) + tree(folders).filter(f => !no.has(f.id)).map(f => row(f.id, f.n, 'dir', f.deep + 1)).join('') + '<hr>' + row('+', '新しいフォルダ', 'plus', 0), x, y, i => {
    if (i !== '+') return fn(+i);
    askName(x, y, '', async n => { try { await fn(await mkdir(v.page === 'shelf' && !no.has(v.dir) ? v.dir : 0, n)); } catch (e) { fail(e); } });
  });
}
const move = (ids, x, y) => pickDir(x, y, to => put(ids, to).catch(fail));
function dirMenu(id, x, y) {
  const f = folders.find(q => q.id === id); if (!f) return;
  menu(mi('n', '名前を変更') + mi('m', '別のフォルダに移す') + '<hr>' + mi('d', 'フォルダを削除', 'red'), x, y, i => {
    if (i === 'n') askName(x, y, f.n, n => setDir(f, f.up, n).catch(fail)); else if (i === 'm') pickDir(x, y, to => moveDir(id, to).catch(fail), id); else dropDir(id).catch(fail);
  });
}
function choose(w, range) {
  const a = list.findIndex(x => x.id === anchor), b = list.indexOf(w);
  if (range && a >= 0) for (const x of list.slice(Math.min(a, b), Math.max(a, b) + 1)) sel.add(x.id); else { sel.has(w.id) ? sel.delete(w.id) : sel.add(w.id); anchor = w.id; }
  marks();
}
const unpick = () => sel.clear();
// Works already on the shelf stay in their folders; sorting them is done there.
function keep(ids, x, y) {
  const l = ids.filter(i => { const w = byId.get(i); return w && !w.gone && w.shelf !== 0; }), had = ids.length - l.length;
  if (!l.length) return toast('追加済み');
  pickDir(x, y, to => put(l, to, had).catch(fail));
}
const all = () => { for (const w of list) sel.add(w.id); marks(); };
function marks() { head(); $('#view').classList.toggle('picking', sel.size > 0); for (const e of document.querySelectorAll('.w')) { const on = sel.has(+e.dataset.w); e.classList.toggle('sel', on); e.querySelector('.box')?.setAttribute('aria-pressed', on); } hold(); }
const target = e => {
  const t = drag && e.target.closest?.('.dir,.path [data-f]'); if (!t) return null;
  return drag.dir && under(folders, drag.dir).has(+t.dataset.f) ? null : t;
};
const clearDrop = () => document.querySelectorAll('.drop').forEach(x => x.classList.remove('drop'));
// A list redrawn between press and release swallows the click, so the same work under the pointer is opened from here.
let press = null;
document.addEventListener('pointerdown', e => { const b = e.button === 0 && e.target.closest('.pic'); press = b ? { b, id: b.closest('.w').dataset.w } : null; });
document.addEventListener('pointerup', e => { const p = press; press = null; if (!p || p.b.isConnected) return; const b = document.elementFromPoint(e.clientX, e.clientY)?.closest('.pic'); if (b?.closest('.w').dataset.w === p.id) b.click(); });
document.addEventListener('dragstart', e => {
  const c = e.target.closest?.('.dir,.w[draggable]'); if (!c) return e.preventDefault();
  const id = +c.dataset.w; drag = c.dataset.f ? { dir: +c.dataset.f } : { ids: sel.has(id) ? [...sel] : [id] };
  e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', '');
  $('#held').textContent = drag.dir ? dirName(drag.dir) : `${drag.ids.length}個`; e.dataTransfer.setDragImage($('#held'), -12, -8);
});
// Refusing everything else also keeps a file dropped on the window from replacing the app.
document.addEventListener('dragover', e => { e.preventDefault(); const t = target(e); e.dataTransfer.dropEffect = t ? 'move' : 'none'; if (!t?.classList.contains('drop')) { clearDrop(); t?.classList.add('drop'); } });
document.addEventListener('drop', e => { e.preventDefault(); const t = target(e), d = drag; drag = null; clearDrop(); if (t) (d.dir ? moveDir(d.dir, +t.dataset.f) : put(d.ids, +t.dataset.f)).catch(fail); });
document.addEventListener('dragend', () => { drag = null; clearDrop(); });

// ---- search across pixiv
// A word leads to works, or to users when those are asked for; `who` leads to everything by one artist.
const SHEET = 48; let queued = null;
async function find(word, page = 1, who = null) {
  // A new search during another one waits for it instead of getting lost.
  if (seeking) { if (page === 1) queued = [word, 1, who]; return; }
  const link = !who && /pixiv\.net\/(?:en\/)?users\/(\d+)/.exec(word); if (link) { who = { id: +link[1], n: allUsers().get(+link[1]) || `#${link[1]}` }; word = ''; }
  const folk = !who && S.target === 'user';
  if (page === 1) { res = null; if (!who && !folk) S.past = [word, ...S.past.filter(t => t !== word)].slice(0, 12); save(); Object.assign(v, { page: 'find', word, who, q: '' }); shut(); }
  seeking = true; page === 1 ? go() : document.querySelector('[data-a=next60]')?.classList.add('spin');
  try {
    if (folk) {
      const got = await invoke('people', { word, page }), had = new Set(res?.people?.map(u => u.id)), add = got.filter(u => !had.has(u.id));
      for (const u of add) if (u.face) faces.set(u.id, u.face);
      res = { word, people: [...(res?.people || []), ...add], ids: [], total: null, page, end: got.length < 10 || !add.length };
    } else if (who && page === 1) { const all = await invoke('works_of', { uid: who.id }); res = { word, who, all, ids: [], total: all.length, page: 0, end: !all.length }; faceOf(who.id); }
    // Pages where every work is blocked are passed over, but only a few at a time.
    for (let i = 0, got = 0; !folk && i < 3 && !got && !res?.end; i++, page++) {
      const r = who ? await invoke('artist', { uid: who.id, ids: res.all.slice((page - 1) * SHEET, page * SHEET) }) : await invoke('search', { word: crowd(word, S.many), target: S.target, order: order(), mode: S.mode, noAi: noAi(), page });
      for (const x of r.works) { const w = prepare(x), o = byId.get(w.id); if (o) Object.assign(o, w); else { works.push(w); byId.set(w.id, w); } }
      const had = new Set(res?.ids), no = blocker(S), add = r.ids.filter(i => !had.has(i));
      res = who ? { ...res, ids: [...res.ids, ...add], page, end: page * SHEET >= res.all.length } : { word, top: page === 1 && !S.many && order() !== 'hot' ? r.top : res?.top || [], ids: [...(res?.ids || []), ...add], total: r.total, page, end: !r.ids.length || page * 60 >= r.total };
      got = add.filter(i => !no(byId.get(i))).length; if (res.end) break;
    }
  } catch (e) { fail(e); if (res) res.stuck = true; }
  seeking = false; if (here?.page === 'find' && here.word === word && here.whoId === who?.id) here.res = res;
  if (queued) { const q = queued; queued = null; if (v.page === 'find') return find(...q); }
  if (v.page === 'find') page > 2 && !folk ? grow() : draw();
}
const nextPage = () => res && !res.end && find(res.word, res.page + 1, res.who);
// Words from elsewhere are tags, whatever was searched for last.
const seek = t => { if (S.target === 'user') S.target = 's_tag'; find(t); };
function artist(id, n) { if (v.page === 'find' && v.who?.id === id) return shut(); find(v.page === 'find' && res?.people ? v.word : '', 1, { id, n }); }

// ---- animated works
let film = 0;
function play(frames, w) {
  const turn = ++film, box = $('.roll'), c = document.createElement('canvas'), g = c.getContext('2d'), k = Math.min(1, 1200 / Math.max(w.w, w.h));
  c.width = Math.round(w.w * k); c.height = Math.round(w.h * k); c.className = 'fit'; c.style.cssText = `--w:${c.width};--r:${c.width / c.height}`; box.replaceChildren(c);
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
let shown = 0, stood = 0;   // where the open work stood in the list
async function big(id) {
  cur = byId.get(id); stood = Math.max(0, list.findIndex(w => w.id === id)); const turn = ++shown; toggle = null;
  $('#big').innerHTML = `<div class="stage"><div class="roll"><img src="${src(thumb(cur.url))}" alt="${esc(cur.t)}" class="fit" ${size(cur.w, cur.h)}></div><button class="nx" style="left:0" data-a="prev" aria-label="前">${ic('l')}</button><button class="nx" style="right:0" data-a="next" aria-label="次">${ic('r')}</button></div><aside></aside>`;
  $('#big').style.setProperty('--z', scale()); $('#big').hidden = false; side(); $('#big').scrollTop = 0; $('#big').focus({ preventScroll: true });
  await new Promise(r => setTimeout(r, 250));   // skipping past a work does not ask pixiv for it
  if (turn !== shown || cur.gone) return;
  tell(cur);
  try {
    if (cur.k === 2) { const f = cur.film ||= await invoke('ugoira', { id }); if (turn === shown) play(f, cur); return; }
    const l = cur.pages ||= await invoke('pages', { id });
    if (turn !== shown) return;
    $('.roll').innerHTML = l.map((p, i) => `<img src="${src(p.url)}" alt="${esc(cur.t)} ${i + 1}" loading="lazy" class="${l.length === 1 && p.h / p.w < TALLEST ? 'fit' : ''} ${i ? 'wait' : ''}" ${size(p.w, p.h, i ? '' : `background:url('${src(thumb(cur.url))}') 0 0/100% 100% no-repeat`)}>`).join('');
  } catch (e) { if (turn === shown) fail(e); }
}
// The caption and the artist's picture, asked for once each. A work reads fine without them, so a failure stays quiet.
const told = new Map(), faces = new Map();
const faceTag = (id, n) => `<span class="face">${faces.get(id) ? `<img src="${src(faces.get(id))}" alt="">` : esc([...n][0] || '')}</span>`;
const faceOf = id => { if (!faces.has(id)) invoke('face', { uid: id }).then(u => { faces.set(id, u); if (v.who?.id === id) head(); }, () => {}); };
async function tell(w) {
  const at = () => cur?.id === w.id && side();
  if (!told.has(w.id)) await invoke('about', { id: w.id }).then(t => { told.set(w.id, caption(t || '')); at(); }, () => {});
  if (cur?.id === w.id && w.uid && !faces.has(w.uid)) await invoke('face', { uid: +w.uid }).then(u => { faces.set(w.uid, u); at(); }, () => {});
}
// Only text, line breaks and links survive from pixiv's HTML.
function caption(html) {
  const walk = n => [...n.childNodes].map(c => {
    if (c.nodeType === 3) return esc(c.data); if (c.nodeType !== 1) return '';
    if (c.tagName === 'BR') return '\n'; if (c.tagName === 'SCRIPT' || c.tagName === 'STYLE') return '';
    const t = walk(c), u = c.tagName === 'A' && goal(c.getAttribute('href') || '');
    return u ? `<button data-a="link" data-u="${esc(u)}" title="${esc(u)}">${t}</button>` : c.tagName === 'P' || c.tagName === 'DIV' ? t + '\n' : t;
  }).join('');
  return walk(new DOMParser().parseFromString(html, 'text/html').body).trim();
}
const TALLEST = 2.2;
// pixiv's large picture is at most 1200 on its longer side; reserving that keeps the view still while it loads.
const size = (w, h, css = '') => { const k = Math.min(1, 1200 / Math.max(w, h)), a = Math.round(w * k), b = Math.round(h * k); return `width="${a}" height="${b}" draggable="false" style="--w:${a};--r:${a / b};${css}"`; };
// How large the opened pictures are: 1 fills the window. Ctrl with the wheel changes it, and it stays for the next works.
const EASE = touch ? 1 : .85, scale = () => +S.look?.big || EASE;
let keepScale = 0;
function rescale(to, x, y) {
  const big = $('#big'), roll = $('.roll'); if (!roll) return;
  const at = [...roll.children].find(i => { const q = i.getBoundingClientRect(); return x >= q.left && x <= q.right && y >= q.top && y <= q.bottom; }), was = at?.getBoundingClientRect();
  S.look = { ...S.look, big: Math.min(4, Math.max(.2, to)) }; big.style.setProperty('--z', scale());
  // The spot under the pointer stays under it.
  if (at) { const q = at.getBoundingClientRect(); roll.scrollLeft += q.left + q.width * (x - was.left) / was.width - x; big.scrollTop += q.top + q.height * (y - was.top) / was.height - y; }
  clearTimeout(keepScale); keepScale = setTimeout(save, 400);
}
$('#big').addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); rescale(scale() * Math.exp(-Math.max(-120, Math.min(120, e.deltaY * (e.deltaMode ? 33 : 1))) * .0015), e.clientX, e.clientY); }, { passive: false });
// Two fingers do the same on a touch screen.
let pinch = null; const apart = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
$('#big').addEventListener('touchstart', e => { if (e.touches.length === 2 && e.target.closest('.stage')) { e.preventDefault(); pinch = { d: apart(e.touches), z: scale() }; } }, { passive: false });
$('#big').addEventListener('touchmove', e => { const t = e.touches; if (!pinch || t.length !== 2) return; e.preventDefault(); rescale(pinch.z * apart(t) / pinch.d, (t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2); }, { passive: false });
for (const t of ['touchend', 'touchcancel']) $('#big').addEventListener(t, e => { if (e.touches.length < 2) pinch = null; });
// A picture larger than the window is moved by dragging it.
let pan = null, panned = false;
$('#big').addEventListener('pointerdown', e => { panned = false; if (e.button === 0 && e.pointerType === 'mouse' && e.target.closest('.roll')) pan = { x: e.clientX, y: e.clientY, l: $('.roll').scrollLeft, t: $('#big').scrollTop }; });
addEventListener('pointermove', e => { if (!pan || !$('.roll')) return; const x = e.clientX - pan.x, y = e.clientY - pan.y; if (!panned && Math.hypot(x, y) < 5) return; panned = true; $('#big').classList.add('pan'); $('.roll').scrollLeft = pan.l - x; $('#big').scrollTop = pan.t - y; });
for (const t of ['pointerup', 'pointercancel', 'blur']) addEventListener(t, () => { pan = null; $('#big').classList.remove('pan'); });
$('#big').addEventListener('click', e => { if (panned && e.target.closest('.roll')) { e.stopPropagation(); e.preventDefault(); } panned = false; }, true);
// More by the same artist, from what is already here. This asks pixiv for nothing.
function others(w) {
  const no = blocker(S), l = works.filter(x => x.uid === w.uid && x.id !== w.id && !x.gone && !no(x)).sort((a, b) => b.id - a.id).slice(0, 12);
  return `<h3>この作者の作品<button data-a="artist" data-u="${w.uid}" data-n="${esc(w.u)}">すべて表示</button></h3><div class="others">${l.map(x => `<button data-a="open" data-w="${x.id}" aria-label="${esc(x.t || '作品')}を開く"><img ${soon(thumb(x.url))} src="${src(thumb(x.url))}" data-alt="${src(x.url)}" alt="" loading="lazy" draggable="false"></button>`).join('')}</div>`;
}
function side() {
  const w = cur, was = $('#big [data-a=play]');
  $('#big aside').dataset.w = w.id;
  $('#big aside').innerHTML = `<button class="x" data-a="close" aria-label="閉じる">${ic('back')}</button><button class="who" data-a="user">${faceTag(w.uid, w.u)}<b>${esc(w.u)}</b></button><h2>${esc(w.t)}</h2>${told.get(w.id) ? `<div class="cap">${told.get(w.id)}</div>` : ''}<div class="tg">${w.tags.map(t => `<button class="chip" data-a="tag" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>${w.d ? `<time>${new Date(w.d).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })}</time>` : ''}${w.bid != null ? stars(w.star) : ''}${w.k === 2 ? `<div class="act"><button class="tool" data-a="play">${ic('play')}再生</button></div>` : ''}<button class="fab" data-a="mark" aria-pressed="${w.bid != null}" aria-label="${w.bid != null ? 'ブックマークを解除' : 'ブックマーク'}">${ic('heart')}</button>${others(w)}`;
  if (was && toggle) $('#big [data-a=play]').replaceWith(was);
}
// A work that has left the list meanwhile gives its place to the one after it.
const step = d => { const n = list.length, i = list.findIndex(w => w.id === cur.id); if (n) big(list[((i < 0 ? stood - (d > 0) : i) + d + n) % n].id); };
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
function change(text, fn) {
  const old = structuredClone(S), ex = v.ex; fn(); save(); draw();
  toast(text, () => { S = { ...old, look: S.look }; v.ex = ex; save(); draw(); });
}
function block(kind, x) {
  const count = () => { const no = blocker(S); return works.filter(w => w.feed && !w.gone && no(w)).length; }, before = count(), old = structuredClone(S);
  if (kind === 'user') { if (S.users.some(u => u.id === x.id)) return; S.users.push(x); } else { if (S.tags.some(t => norm(t) === norm(x))) return; S.tags.push(x); }
  save(); toast(`「${kind === 'user' ? x.n : x}」をブロック（${count() - before}個）`, () => { S = { ...old, look: S.look }; save(); draw(); });
  if (cur && blocker(S)(cur) && v.page !== 'mark') shut();
  draw();
}
function makeExt(t) {
  let i = S.ext.findIndex(e => e.tags.some(x => norm(x) === norm(t)));
  if (i < 0) { S.ext.push({ n: t, tags: [t] }); i = S.ext.length - 1; save(); }
  Object.assign(v, { page: 'new', ex: i + 1, q: '' }); shut(); go();
}
// A private bookmark taken off comes back private, by undoing or by pressing again.
const sending = new Set(), wasHid = new Set();
async function mark({ id }) {
  if (sending.has(id)) return; sending.add(id);
  // A sync may replace every work meanwhile, so each step asks for the current one.
  const show = bid => { const w = byId.get(id); w.bid = bid; refresh(w); if (cur?.id === id) side(); };
  const w = byId.get(id), on = w.bid == null, old = w.bid, hidden = on ? wasHid.has(id) : !!w.hid;
  show(on ? Number.MAX_SAFE_INTEGER : null);
  try {
    const bid = await invoke('mark', { id, on, hidden }); byId.get(id).hid = on && hidden; show(bid);
    if (on) wasHid.delete(id); else { if (hidden) wasHid.add(id); toast('ブックマークを解除', () => { if (byId.get(id).bid == null) mark({ id }); }); }
  } catch (e) { show(old); fail(e); }
  sending.delete(id); if (v.page === 'mark') draw();
}
async function run(name, fn) {
  if (busy) return; busy = name; const redraw = name === 'older' ? grow : draw; redraw();
  let ok = true; try { await fn(); } catch (e) { ok = false; fail(e); }
  busy = ''; note = ''; depth = 0;
  await reload(); redraw(); if (name !== 'older') onward(); return ok;
}
// Reaching the end reads further back. When that keeps bringing nothing for the tab on screen, or fails, it stops and leaves the button.
// Pressing the button instead goes on until the screen is full, the feed ends, or HUNT pages have been read.
let empty = 0, hunt = null;
const HUNT = 40, found = () => works.filter(w => w.feed).length;
const DRY = 3, atEnd = () => { const t = $('#view'); return t.scrollTop > 0 && t.scrollTop + t.clientHeight > t.scrollHeight - 600; };
async function older() {
  const n = list.length, where = v.ex, ok = await run('older', () => invoke('older')); if (ok == null) return;
  const here = where === v.ex && v.page === 'new';
  if (here) empty = !ok ? DRY : list.length > n ? 0 : empty + 1;
  if (hunt) {
    const t = $('#view'), h = hunt; h.left--;
    if (here && ok && !ended && h.left > 0 && t.scrollTop + t.clientHeight > t.scrollHeight - 600) return older();
    hunt = null; empty = DRY;
    if (here) { foot(); if (ok && list.length <= h.had) toast(`${found() - h.from}個確認済み・一致なし`); }
    return;
  }
  onward();
}
const onward = () => { if (v.page === 'new' && uid && !ended && !busy && !cur && !v.q && empty < DRY && atEnd()) older(); };
const sync = () => run('feed', () => invoke('sync_feed'));
const syncMarks = () => run('marks', () => invoke('sync_marks'));
// Asks for a newer version at the start, every 20 minutes, and on coming back to the window. Nothing waits for it and a failure stays quiet.
const EVERY20 = 20 * 6e4, SOON = 5 * 6e4; let asked = 0;
function lookout() { if (got != null) return; asked = Date.now(); return invoke('newer').then(n => { if (n && n !== newer) { newer = n; nav(); } return n; }, () => null); }
setInterval(() => { if (Date.now() - asked >= EVERY20) lookout(); }, 6e4);
addEventListener('focus', () => { if (settled && Date.now() - asked >= SOON) lookout(); });
async function start() {
  const d = await reload(); seenTo = d.newest; version = d.version;
  v.page = look(S, 'start'); dress().catch(() => {});
  // An update restarts the app; it comes back to where the owner was.
  const was = S.resume; if (was) { delete S.resume; save(); Object.assign(v, { page: was.page, q: was.q, tag: was.tag, ex: S.ext.findIndex(x => x.n === was.ex) + 1, dir: folders.some(f => f.id === was.dir) ? was.dir : 0 }); }
  go(); if (was) { $('#view').scrollTop = was.y; paint(); }
  lookout();
  if (was?.page === 'find' && (was.word || was.who)) find(was.word, 1, was.who);
  if (uid) { await sync(); await syncMarks(); }
}
listen('marks', e => { note = `ブックマーク ${e.payload.done}/${e.payload.total}`; nav(); });
listen('older', e => { depth = e.payload; const p = $('#view .reach'); if (p) p.textContent = reach(); });
listen('update', e => { if (got !== e.payload) { got = e.payload; nav(); } });
listen('signin', async e => { if (e.payload === 'ok') { await reload(); draw(); await sync(); await syncMarks(); } else if (e.payload !== 'closed') toast(say(e.payload)); });

const tagMenu = (t, x, y) => menu(mi('only', 'このタグだけ') + mi('w', 'pixiv全体で検索') + S.ext.map((e, i) => e.tags.some(k => norm(k) === norm(t)) ? '' : mi('+' + i, `抽出「${e.n}」に加える`)).join('') + '<hr>' + mi('b', 'タグをブロック', 'red'), x, y, i => {
  if (i === 'only') makeExt(t); else if (i === 'w') seek(t); else if (i === 'b') block('tag', t); else { const e = S.ext[+i.slice(1)]; change(`「${t}」を追加`, () => e.tags.push(t)); }
});
const redo = () => { v.word = $('#word') ? $('#word').value.trim() : v.word; save(); if (v.word) find(v.word); else { v.who = res = null; draw(); } };
const askTag = (x, y, fn) => { const no = new Set([...S.tags, ...S.ext.flatMap(e => e.tags)].map(norm)); menu(`<form><input id="tagin" aria-label="タグ" placeholder="タグ" spellcheck="false"><div class="sug">${allTags().filter(t => !no.has(norm(t))).slice(0, 12).map(t => `<button type="button" class="chip" data-i="${esc(t)}">${esc(t)}</button>`).join('')}</div></form>`, x, y, fn); };

document.addEventListener('click', e => {
  // One menu may have replaced another by now, so ask where the press began.
  const b = e.target.closest('button'); if (e.composedPath().includes($('#menu'))) return; $('#menu').hidden = true;
  if (!b || b.closest('#menu,#toast')) return;
  const d = b.dataset, q = b.getBoundingClientRect(), x = q.left, y = q.bottom + 4, w = byId.get(+b.closest('[data-w]')?.dataset.w), ex = ext();
  if (d.p) { if (d.p === v.page) v.dir = 0; unpick(); Object.assign(v, { page: d.p, q: '' }); go(); if (d.p === 'find' && !res) $('#word').focus(); return; }
  if (d.e) { v.ex = +d.e; empty = 0; go(); return; }
  ({
    login() { invoke('sign_in').catch(fail); }, open() { !cur && (sel.size || e.ctrlKey || e.shiftKey) ? choose(w, e.shiftKey) : big(w.id); }, prev() { step(-1); }, next() { step(1); }, close: shut, link() { const id = +/^https:\/\/www\.pixiv\.net\/(?:en\/)?artworks\/(\d+)/.exec(d.u)?.[1]; if (byId.has(id)) big(id); else invoke('open_link', { url: d.u }).catch(fail); },
    async update() { got = 0; nav(); S.resume = { ...spot(), res: null, y: $('#view').scrollTop }; await save(); try { await invoke('update', { version: newer }); if (phone) { got = null; delete S.resume; save(); nav(); } } catch (e) { got = null; delete S.resume; save(); nav(); toast(e === 'net' ? '更新失敗・GitHubに接続できない' : say(e)); } },
    mark() { mark(w); }, tag() { tagMenu(d.t, x, y); },
    user() { menu(mi('a', '作品一覧') + mi('s', 'この作者だけ') + '<hr>' + mi('b', 'ユーザーをブロック', 'red'), x, y, i => { if (i === 'a') artist(w.uid, w.u); else if (i === 'b') block('user', { id: w.uid, n: w.u }); else { v.q = w.u; if (v.page === 'new') v.ex = 0; shut(); go(); } }); },
    star() { w.star = w.star === +d.n ? 0 : +d.n; invoke('star', { id: w.id, n: w.star }); if (cur === w) side(); if (v.page === 'mark' && S.sort === 'star' && !cur) draw(); else refresh(w); },
    sort() { menu(Object.entries(SORT).map(([k, s]) => mi(k, s[0], k === S.sort ? 'on' : '')).join(''), x, y, k => { S.sort = k; S.desc = !['user', 'title'].includes(k); save(); go(); }); },
    dir() { S.desc = !S.desc; save(); go(); }, bt() { v.tag = v.tag === d.t ? null : d.t; go(); },
    sync() { v.page === 'mark' ? syncMarks() : sync(); }, older() { if (busy) return; empty = 0; hunt = { left: HUNT, from: found(), had: list.length }; older(); }, halt() { hunt = null; empty = DRY; foot(); },
    again() { seek(d.t); }, artist() { artist(+d.u, d.n); }, forget() { S.past = S.past.filter(t => t !== d.t); save(); head(); }, next60: nextPage, wide() { seek(v.q.trim()); }, play() { toggle?.(); },
    target() { menu(Object.entries(FIND).map(([k, t]) => mi(k, t, k === S.target ? 'on' : '')).join(''), x, y, k => { S.target = k; if (k !== 's_tag' && k !== 's_tag_tc') S.many = 0; redo(); }); },
    age() { menu(Object.entries(AGE).map(([k, t]) => mi(k, t, k === S.mode ? 'on' : '')).join(''), x, y, k => { S.mode = k; redo(); }); }, order() { menu(Object.entries(ORDER).filter(([k]) => k !== 'hot' || premium).map(([k, t]) => mi(k, t, k === order() ? 'on' : '')).join(''), x, y, k => { S.order = k; redo(); }); },
    many() { menu([0, ...MANY].map(n => mi(n, n ? `${n}users以上` : '指定なし', n === S.many ? 'on' : '')).join(''), x, y, n => { S.many = +n; if (S.many && S.target !== 's_tag_tc') S.target = 's_tag'; redo(); }); },
    ai() { S.tags = noAi() ? S.tags.filter(t => norm(t) !== norm(AI)) : [...S.tags, AI]; save(); if (v.page === 'find' && res && !v.who) redo(); else draw(); },
    newex() { askTag(x, y, makeExt); }, addtag() { askTag(x, y, t => { if (!ex.tags.some(k => norm(k) === norm(t))) change(`「${t}」を追加`, () => ex.tags.push(t)); }); },
    untag() { change(ex.tags.length > 1 ? `「${d.t}」を外した` : `「${ex.n}」を削除`, () => { ex.tags = ex.tags.filter(t => t !== d.t); ex.just = ex.just?.filter(t => t !== d.t); if (!ex.tags.length) { S.ext.splice(v.ex - 1, 1); v.ex = 0; } }); },
    all() { ex.all = !ex.all; save(); go(); },
    exact() { const j = isJust(ex, d.t); change(`「${d.t}」を${j ? '部分' : '完全'}一致に変更`, () => { ex.just = j ? ex.just.filter(t => norm(t) !== norm(d.t)) : [...(ex.just || []), d.t]; }); $('#view').scrollTop = 0; paint(); },
    look() { S.look = { ...S.look, [d.k]: d.x }; save(); dress().catch(fail); draw(); const now = $(`[data-k="${d.k}"][data-x="${d.k === 'names' ? (d.x === 'on' ? 'off' : 'on') : d.x}"]`); now?.focus({ preventScroll: true }); if (d.k === 'load') arrive(now.querySelector('img'), d.x); },
    async check() { b.disabled = true; const n = await lookout(); b.disabled = false; toast(n ? `${n}あり` : newer ? `${newer}あり` : '更新なし'); },
    cd() { cd(+d.f); }, dirmenu() { dirMenu(+d.f, x, y); }, mkdir() { askName(x, y, '', n => mkdir(v.dir, n).then(draw, fail)); }, deep() { S.deep = !S.deep; save(); go(); },
    selall() { all(); }, takeoff() { takeOff([...sel]).catch(fail); },
    moveto() { move([...sel], x, y); }, keep() { keep([...sel], x, y); }, pick() { choose(w, e.shiftKey); }, unsel() { unpick(); marks(); },
    freeuser() { change('ブロックを解除', () => { S.users = S.users.filter(u => u.id !== +d.t); }); }, freetag() { change('ブロックを解除', () => { S.tags = S.tags.filter(t => t !== d.t); }); },
  })[d.a]?.();
});
document.addEventListener('submit', e => {
  if (e.target.id === 'ask') { e.preventDefault(); const t = $('#word').value.trim(); if (t) find(t); return; }
  const f = e.target.closest('.add'); if (!f) return; e.preventDefault();
  const t = f.querySelector('input').value.trim(); if (!t) return;
  if (f.dataset.k === 'tag') return block('tag', t);
  const m = / #(\d+)$/.exec(t), u = [...allUsers()].find(([i, n]) => m ? i === +m[1] : n === t || String(i) === t);
  u ? block('user', { id: u[0], n: u[1] }) : toast('該当ユーザーなし');
});
document.addEventListener('contextmenu', e => {
  if (e.target.closest('input')) return; e.preventDefault();
  const f = +e.target.closest('.dir,.path [data-f]')?.dataset.f; if (f) return dirMenu(f, e.clientX, e.clientY);
  const w = byId.get(+e.target.closest('[data-w]')?.dataset.w); if (!w) return;
  // A long press starts choosing. What the menu offers is in the opened work and in the row for chosen works.
  if (touch && !cur) { press = null; if (!sel.has(w.id)) choose(w); return; }
  if (sel.has(w.id) && !cur) { const ids = [...sel]; if (v.page !== 'shelf') return menu(mi('k', `${ids.length}個を本棚に入れる`), e.clientX, e.clientY, () => keep(ids, e.clientX, e.clientY)); return menu(mi('m', `${ids.length}個をフォルダに移す`) + mi('off', `${ids.length}個を本棚から外す`), e.clientX, e.clientY, i => i === 'm' ? move(ids, e.clientX, e.clientY) : takeOff(ids).catch(fail)); }
  menu(mi('web', 'pixivで開く') + (w.shelf === 0 ? mi('off', '本棚から外す') : mi('on', '本棚に入れる')) + mi('move', w.shelf === 0 ? 'フォルダに移す' : 'フォルダに入れる') + (!cur ? mi('pick', '選択') : '') + '<hr>' + mi('u', 'ユーザーをブロック', 'red') + '<h3>タグをブロック</h3>' + w.tags.map(t => mi('t' + t, t, 'red')).join(''), e.clientX, e.clientY, i => {
    const set = (on) => { w.shelf = on ? 0 : 1; on ? invoke('shelve', { ids: [w.id], byHand: true }) : invoke('unshelve', { ids: [w.id] }); draw(); };
    if (i === 'web') invoke('open_web', { id: w.id }).catch(fail); else if (i === 'move') move([w.id], e.clientX, e.clientY); else if (i === 'pick') choose(w); else if (i === 'on') { const had = w.shelf; set(true); toast('本棚に入れた', () => had == null ? clear([w.id]).then(draw, fail) : set(false)); } else if (i === 'off') { set(false); toast('本棚から外した', () => set(true)); }
    else if (i === 'u') block('user', { id: w.uid, n: w.u }); else block('tag', i.slice(1));
  });
});
let typing;
document.addEventListener('input', e => {
  if (e.target.id === 'q') { clearTimeout(typing); typing = setTimeout(() => { v.q = e.target.value; if (here) here.q = v.q; if (sel.size) { unpick(); head(); } body(); $('#view').scrollTop = 0; paint(); }, 120); }
  if (e.target.id === 'num') { S.n = +e.target.value; e.target.setAttribute('aria-valuetext', S.n || '自動'); e.target.nextElementSibling.textContent = S.n || '自動'; lay(); save(); }
});
document.addEventListener('keydown', e => {
  if (e.key === 'F5' || (e.ctrlKey && e.key === 'r')) { e.preventDefault(); if (uid) v.page === 'mark' ? syncMarks() : v.page === 'find' ? (v.word || v.who) && find(v.word, 1, v.who) : sync(); return; }
  if (e.ctrlKey && e.key === 'f') { e.preventDefault(); ($('#q') || $('#word'))?.select(); return; }
  if (cur && e.ctrlKey && ['+', ';', '=', '-', '0'].includes(e.key)) { e.preventDefault(); rescale(e.key === '0' ? EASE : scale() * (e.key === '-' ? 1 / 1.2 : 1.2), innerWidth / 2, innerHeight / 2); return; }
  if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); e.key === 'ArrowLeft' ? back() : forward(); return; }
  if (e.key === 'Escape') { if (!$('#menu').hidden) $('#menu').hidden = true; else if (cur) shut(); else if (sel.size) { unpick(); marks(); } return; }
  if (e.ctrlKey && e.key === 'a' && $('.grid') && !cur && !e.target.closest('input')) { e.preventDefault(); all(); return; }
  if (e.key === 'Delete' && v.page === 'shelf' && !cur && sel.size && $('#menu').hidden && !e.target.closest('input')) { takeOff([...sel]).catch(fail); return; }
  if (cur && $('#menu').hidden && !e.target.closest('input')) { if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); if (e.key === ' ' && toggle && !e.target.closest('button')) { e.preventDefault(); toggle(); } }
});
// A picture without the larger size falls back to the small one the list named. That one is already a cut square, so it is shown whole.
document.addEventListener('error', e => { const i = e.target; if (i.tagName === 'IMG' && i.dataset.alt && i.src !== i.dataset.alt) { i.src = i.dataset.alt; delete i.dataset.alt; i.classList.add('whole'); } else i.classList?.remove('wait'); }, true);
document.addEventListener('load', e => {
  const i = e.target; if (i.tagName === 'IMG' && i.style.background) i.style.background = '';   // the small one it lay over
  if (i.tagName !== 'IMG' || !i.classList.contains('wait')) return;
  i.classList.remove('wait'); const k = i.getAttribute('src'), how = look(S, 'load'); if (met.has(k)) return; met.add(k);
  arrive(i, how === 'pixel' && (i.classList.contains('whole') || i.closest('.roll')) ? 'fade' : how);
}, true);
function arrive(i, how) {
  if (how === 'off' || matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  if (how === 'pixel') pixels(i); else i.animate([{ opacity: 0 }, { opacity: 1 }], 260);
}
// The picture sharpens out of coarse blocks, with a few of them out of place.
const BLOCKS = [6, 12, 24, 48], BEAT = 70;
function pixels(i) {
  const box = i.parentElement, w = box.clientWidth, h = box.clientHeight; if (!w || !h) return;
  const c = document.createElement('canvas'), g = c.getContext('2d'), ih = Math.min(i.naturalHeight, i.naturalWidth * h / w), tint = getComputedStyle(box).getPropertyValue('--glitch').trim();
  c.className = 'px'; box.append(c);
  const beat = n => {
    if (!c.isConnected) return;
    if (n === BLOCKS.length) { c.animate([{ opacity: 1 }, { opacity: 0 }], 110).onfinish = () => c.remove(); return; }
    const a = c.width = BLOCKS[n], b = c.height = Math.max(1, Math.round(a * h / w)), any = m => Math.floor(Math.random() * m);
    g.drawImage(i, 0, 0, i.naturalWidth, ih, 0, 0, a, b);
    for (let k = 0; k < 3; k++) { const y = any(b), t = 1 + any(Math.ceil(b / 12)); g.drawImage(i, 0, ih * y / b, i.naturalWidth, ih * t / b, (any(2) ? 1 : -1) * (1 + any(Math.ceil(a / 6))), y, a, t); }
    g.fillStyle = tint; for (let k = 0; k < a / 4; k++) g.fillRect(any(a), any(b), 1 + any(Math.ceil(a / 10)), 1);
    setTimeout(beat, BEAT, n + 1);
  };
  beat(0);
}
// Reaching the end of the results asks for the next page. A failure leaves the button to press instead.
$('#view').addEventListener('scroll', () => { paint(); const t = $('#view'); if (v.page === 'find' && !seeking && !cur && t.scrollTop > 0 && t.scrollTop + t.clientHeight > t.scrollHeight - 300 && !res?.stuck) nextPage(); onward(); }, { passive: true });
let wide = 0; new ResizeObserver(() => { const w = $('#view').clientWidth; if (w !== wide) { wide = w; lay(); } }).observe($('#view'));
start().catch(fail);
