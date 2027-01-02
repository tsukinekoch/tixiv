// Pure rules shared by the page and the tests.
export const norm = s => String(s).normalize('NFKC').toLowerCase().trim();
export const AI = 'AI生成';

export function prepare(w) {
  if (w.ai === 2 && !w.tags.some(t => norm(t) === norm(AI))) w.tags = [...w.tags, AI];
  w.keys = w.tags.map(norm);
  w.d = Date.parse(w.at) || 0;
  w.r = w.w / w.h;
  w.find = norm([w.t, w.u, ...w.tags].join('\n'));
  return w;
}
export const defaults = () => ({ past: [], target: 's_tag', order: 'new', many: 0, mode: 'all', ext: [], users: [], tags: [], n: 0, sort: 'add', desc: true, look: {} });
// How the app itself looks and starts. The first choice of each is what applies until the owner picks another.
export const LOOK = {
  theme: ['テーマ', { auto: '自動', light: 'ライト', dark: 'ダーク', black: '黒' }],
  color: ['色', { blue: '青', green: '緑', purple: '紫', pink: '桃', orange: '橙' }],
  zoom: ['表示倍率', { 100: '100%', 90: '90%', 110: '110%', 125: '125%', 150: '150%' }],
  load: ['画像の表示', { pixel: 'ピクセル', fade: 'フェード', off: '即時' }],
  names: ['作品名・作者', { off: '非表示', on: '表示' }],
  start: ['起動画面', { new: '新着', find: '検索', shelf: '本棚', mark: 'ブックマーク' }],
};
export const look = (s, k) => (s.look?.[k] in LOOK[k][1] ? s.look[k] : k === 'zoom' ? '100' : Object.keys(LOOK[k][1])[0]);
// A tab shows works with any of its words, or only those with every one when `all` is on. What it puts on the shelf goes by `every` instead.
// A word is found anywhere inside a tag, unless it is listed in `just`. Blocks are always exact, so they never hide too much.
export const isJust = (e, t) => (e.just || []).some(x => norm(x) === norm(t));
export function matcher(e) {
  const l = e.tags.map(t => [norm(t), isJust(e, t)]).filter(x => x[0]);
  return w => l.length > 0 && l[e.all ? 'every' : 'some'](([n, just]) => w.keys.some(k => just ? k === n : k.includes(n)));
}
export const matches = (w, e) => matcher(e)(w);
// Before 0.3.2 exactness belonged to the whole tab. Before 0.4.1 a tab could fill the shelf by itself.
export function upgrade(s) {
  for (const e of s.ext) {
    if (e.exact) e.just = [...e.tags];
    delete e.exact;
    delete e.s; delete e.every; delete e.to;
  }
  // Before 0.6 the order of a search was a switch.
  if (s.old) s.order = 'old';
  delete s.old;
  return s;
}
export const blocker = s => {
  const u = new Set(s.users.map(x => x.id)), t = new Set(s.tags.map(norm));
  return w => u.has(w.uid) || w.keys.some(k => t.has(k));
};
export const SORT = {
  add: ['追加した順', w => w.bid], date: ['投稿日', w => w.d], user: ['作者', w => w.u], title: ['タイトル', w => w.t], star: ['評価', w => w.star],
};
export const FIND = { s_tag: 'タグ', s_tag_full: 'タグと完全一致', s_tc: 'タイトル・説明', s_tag_tc: 'すべて', user: 'ユーザー' };
export const ORDER = { new: '新しい順', old: '古い順', hot: '人気順' };
// Popular works carry a tag like 1000users入り. A work that went further may have only the later tag, so every step from the chosen one counts.
export const MANY = [100, 500, 1000, 5000, 10000];
const STEPS = [100, 300, 500, 1000, 3000, 5000, 10000, 20000, 30000, 50000, 100000];
export const crowd = (word, n) => n ? `${/\sOR\s/.test(word) ? `(${word})` : word} (${STEPS.filter(x => x >= n).map(x => `${x}users入り`).join(' OR ')})` : word;
export const AGE = { all: '全年齢とR-18', safe: '全年齢', r18: 'R-18' };
// Folders of the shelf. 0 is the shelf itself.
const byName = (a, b) => a.n.localeCompare(b.n, 'ja', { numeric: true }) || a.id - b.id;
export const inside = (folders, up) => folders.filter(f => f.up === up).sort(byName);
export const tree = (folders, up = 0, deep = 0) => inside(folders, up).flatMap(f => [{ ...f, deep }, ...tree(folders, f.id, deep + 1)]);
export const under = (folders, id) => new Set([id, ...tree(folders, id).map(f => f.id)]);
export const path = (folders, id) => { const p = []; for (let f; (f = folders.find(x => x.id === id)); id = f.up) p.unshift(f); return p; };
export function freeName(folders, up, name, self) {
  const used = new Set(folders.filter(f => f.up === up && f.id !== self).map(f => norm(f.n)));
  let n = name, i = 2; while (used.has(norm(n))) n = `${name} (${i++})`;
  return n;
}
export function pick(works, s, v) {
  const no = blocker(s), q = norm(v.q || '').split(/\s+/).filter(Boolean);
  let a;
  if (v.page === 'find') return works.filter(w => !w.gone && !no(w));
  if (v.page === 'mark') {
    const f = SORT[s.sort][1], dir = s.desc ? -1 : 1;
    a = works.filter(w => w.bid != null && (!v.tag || w.keys.includes(norm(v.tag))));
    a.sort((x, y) => { const p = f(x), o = f(y); return (typeof p === 'string' ? p.localeCompare(o, 'ja') : p - o) * dir || y.bid - x.bid; });
  } else {
    const on = v.ext && matcher(v.ext);
    a = works.filter(w => !w.gone && !no(w) && (v.page === 'shelf' ? w.shelf === 0 && (!v.dirs || v.dirs.has(w.dir || 0)) : w.feed && (!on || on(w))));
  }
  return q.length ? a.filter(w => q.every(x => w.find.includes(x))) : a;
}
// Same width for every work; each goes to the shortest column, left first on a tie.
export const TALL = 2.6;
export function place(list, width, n, meta, cut = -1) {
  const gap = 8, k = n || Math.max(2, Math.round(width / 220)), w = (width - gap * (k - 1)) / k, col = Array(k).fill(0);
  let line = null;
  const at = list.map((x, i) => {
    if (i === cut && i > 0) { line = Math.max(...col) + 4; col.fill(line + 40); }
    const low = Math.min(...col), c = col.findIndex(y => y - low < 2), h = Math.min(w / x.r, w * TALL), p = { x: c * (w + gap), y: col[c], w, h };
    col[c] += h + meta;
    return p;
  });
  return { at, line, height: Math.max(0, ...col), k };
}
// The list only names a small square. This is the uncropped picture of the same work.
// Some works carry a long code after their number.
export function thumb(u) {
  const m = /\/img\/((?:\d+\/){6}\d+(?:-\w+)?(?:_p\d+)?)_(?:square|custom|master)1200\.jpg/.exec(u);
  return m && u.startsWith('https://i.pximg.net/') ? `https://i.pximg.net/c/540x540_70/img-master/img/${m[1]}_master1200.jpg` : u;
}

// Where a link in a caption leads. pixiv wraps outside addresses in a page of its own.
export function goal(href) {
  try {
    let u = new URL(href, 'https://www.pixiv.net');
    if (u.hostname.endsWith('pixiv.net') && u.pathname === '/jump.php') u = new URL(u.searchParams.get('url') || decodeURIComponent(u.search.slice(1)));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch { return ''; }
}
