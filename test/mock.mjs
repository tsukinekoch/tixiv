// A stand-in for pixiv that speaks the same shapes. It logs every request it gets.
import http from 'node:http'; import { deflateSync, crc32 } from 'node:zlib';
export const PORT = 8787, base = `http://127.0.0.1:${PORT}`, log = [];
export const st = { in: false, newest: 1000, status: 0, marks: new Map() };
const TOKEN = '83332ba3da54d99b56e925728c295b28', TAGS = [['夜景', '背景'], ['メカ', 'オリジナル'], ['ねこ'], ['花', '植物'], ['女の子']], U = ['凪いろ', 'とても長い名前のイラストレーター', 'ao'];
export const work = i => ({ id: String(i), title: `作品${i}`, illustType: i % 17 ? 0 : 2, userId: String(10 + i % 3), userName: U[i % 3], tags: TAGS[i % 5], width: 800, height: [600, 1100, 800, 1200, 9000][i % 11 === 0 ? 4 : i % 4], pageCount: i % 6 ? 1 : 3, aiType: i % 9 ? 1 : 2, createDate: new Date(Date.UTC(2026, 0, 1) + i * 36e5).toISOString(), url: `${base}/img/${i}.png`, isMasked: false, bookmarkData: st.marks.has(i) ? { id: String(st.marks.get(i).b), private: st.marks.get(i).p } : null });
for (let i = 0; i < 230; i++) st.marks.set(400 + i, { b: 5000 + i, p: i % 10 === 0 });
function png(i) { const W = 40, H = [30, 55, 40, 60][i % 4], c = [[21, 42, 85], [230, 90, 60], [240, 190, 60], [230, 120, 150], [120, 170, 190]][i % 5], raw = Buffer.alloc((W * 3 + 1) * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3, k = (x * 3 + y * 2 + i * 7) % 40 < 14 ? 50 : 0; c.forEach((v, j) => raw[o + j] = Math.min(255, v + k)); }
  const ch = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), r = Buffer.alloc(4); l.writeUInt32BE(d.length); r.writeUInt32BE(crc32(b)); return Buffer.concat([l, b, r]); }, h = Buffer.alloc(13); h.writeUInt32BE(W, 0); h.writeUInt32BE(H, 4); h[8] = 8; h[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), ch('IHDR', h), ch('IDAT', deflateSync(raw)), ch('IEND', Buffer.alloc(0))]); }
export const server = http.createServer(async (q, r) => {
  let data = ''; for await (const c of q) data += c;
  const u = new URL(q.url, base), p = u.pathname; log.push({ at: Date.now(), m: q.method, p: q.url, ref: q.headers.referer, tok: q.headers['x-csrf-token'], data });
  const me = /sid=1/.test(q.headers.cookie || ''), json = (b, s = 200) => { r.writeHead(s, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(b)); }, ok = b => json({ error: false, message: '', body: b });
  if (p === '/robots.txt') { r.writeHead(200, { 'Content-Type': 'text/plain' }); return r.end('User-agent: *'); }
  if (p.startsWith('/img/')) { if (q.headers.referer !== 'https://www.pixiv.net/') { r.writeHead(403); return r.end(); } r.writeHead(200, { 'Content-Type': 'image/png' }); return r.end(png(+p.match(/\d+/)[0])); }
  if (p === '/login') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end('<script>setTimeout(()=>{document.cookie="sid=1;path=/;max-age=9999";location.href="/"},1200)</script>login'); }
  if (p === '/') { r.writeHead(200, { 'Content-Type': 'text/html' }); return r.end(me ? `<script id="__NEXT_DATA__" type="application/json">{"s":"{\\"api\\":{\\"token\\":\\"${TOKEN}\\"}}"}</script><script>x={user_id:'77'}</script>` : `<script>x={user_id:''}</script>`); }
  if (st.status) return json({ error: true }, st.status);
  if (!me) return json({ error: true, message: 'login', body: [] }, 401);
  if (p === '/ajax/follow_latest/illust') { const g = +u.searchParams.get('p'), a = []; for (let i = st.newest - (g - 1) * 60; a.length < 60 && i > 600; i--) a.push(work(i)); return ok({ page: { ids: a.map(x => x.id) }, thumbnails: { illust: a } }); }
  if (p === '/ajax/user/77/illusts/bookmarks') { const h = u.searchParams.get('rest') === 'hide', o = +u.searchParams.get('offset'), a = [...st.marks].filter(x => x[1].p === h).sort((x, y) => y[1].b - x[1].b); return ok({ total: a.length, works: a.slice(o, o + 100).map(([i, m]) => i === 405 ? { id: i, isMasked: true, title: '-----', userId: '0', tags: [], bookmarkData: { id: String(m.b), private: h } } : work(i)) }); }
  if (p.endsWith('/pages')) { const i = +p.split('/')[3], w = work(i); return ok(Array.from({ length: w.pageCount }, () => ({ urls: { regular: w.url }, width: w.width, height: w.height }))); }
  if (p.startsWith('/ajax/illusts/bookmarks/')) { if (q.headers['x-csrf-token'] !== TOKEN) return json({ error: true }, 400); if (p.endsWith('add')) { const i = +JSON.parse(data).illust_id, b = 9000 + st.marks.size; st.marks.set(i, { b, p: false }); return ok({ last_bookmark_id: String(b) }); } const b = +new URLSearchParams(data).get('bookmark_id'); for (const [i, m] of st.marks) if (m.b === b) st.marks.delete(i); return ok([]); }
  r.writeHead(404); r.end();
});
