import test from 'node:test'; import assert from 'node:assert/strict';
import { crowd, prepare, pick, defaults, place, thumb, matches, upgrade, TALL, tree, under, path, freeName, goal } from '../ui/core.js';
const w = (id, o = {}) => prepare({ id, k: 0, t: 't' + id, uid: 1, u: 'a', tags: ['猫'], w: 100, h: 100, n: 1, ai: 1, at: '2026-01-01T00:00:00+09:00', url: '', gone: false, feed: true, bid: null, star: 0, shelf: null, ...o });
const ids = a => a.map(x => x.id);
test('tags match across width and case', () => { assert.ok(matches(w(1, { tags: ['ＣＡＴ'] }), { tags: ['cat'] })); assert.ok(!matches(w(1, { tags: ['cats'] }), { tags: ['cat'], just: ['ＣＡＴ'] })); });
test('any word, or every word', () => {
  const a = [w(1, { tags: ['黒猫', '夜景'] }), w(2, { tags: ['猫'] }), w(3, { tags: ['夜景'] })], f = o => ids(pick(a, defaults(), { page: 'new', ext: { tags: ['猫', '夜景'], ...o } }));
  assert.deepEqual(f({}), [1, 2, 3]); assert.deepEqual(f({ all: true }), [1]); assert.deepEqual(f({ all: true, just: ['猫'] }), []); assert.deepEqual(f({ all: true, just: ['夜景'] }), [1]);
});
test('older settings keep their meaning', () => {
  const s = () => ({ ext: [{ tags: ['猫', '犬'], exact: true, all: true, s: true, to: 5, every: true }, { tags: ['花'], exact: false, s: false }] }), a = upgrade(s());
  assert.deepEqual(a.ext, [{ tags: ['猫', '犬'], just: ['猫', '犬'], all: true }, { tags: ['花'] }]); assert.deepEqual(upgrade(structuredClone(a)), a);
});
test('tabs find part of a tag, blocks do not', () => {
  const a = [w(1, { tags: ['黒猫'] }), w(2, { tags: ['猫'] }), w(3, { tags: ['犬'] })], s = defaults();
  assert.deepEqual(ids(pick(a, s, { page: 'new', ext: { tags: ['猫'] } })), [1, 2]); assert.deepEqual(ids(pick(a, s, { page: 'new', ext: { tags: ['猫'], just: ['猫'] } })), [2]);
  assert.deepEqual(ids(pick(a, { ...s, tags: ['猫'] }, { page: 'new' })), [1, 3]);
});
test('AI flag acts as a tag', () => { const s = { ...defaults(), tags: ['AI生成'] }; assert.deepEqual(ids(pick([w(1, { ai: 2 }), w(2)], s, { page: 'new' })), [2]); });
test('blocks hide the feed and shelf but never own bookmarks', () => {
  const s = { ...defaults(), users: [{ id: 1, n: 'a' }] }, a = [w(1, { bid: 5, shelf: 0 })];
  assert.equal(pick(a, s, { page: 'new' }).length + pick(a, s, { page: 'shelf' }).length, 0); assert.equal(pick(a, s, { page: 'mark' }).length, 1);
});
test('bookmark sorting', () => {
  const a = [w(1, { bid: 10, star: 1, u: 'い' }), w(2, { bid: 30, star: 5, u: 'あ' }), w(3, { bid: 20, star: 1, u: 'う' }), w(4)], s = defaults(), q = { page: 'mark' };
  assert.deepEqual(ids(pick(a, s, q)), [2, 3, 1]); assert.deepEqual(ids(pick(a, { ...s, sort: 'star' }, q)), [2, 3, 1]); assert.deepEqual(ids(pick(a, { ...s, sort: 'user', desc: false }, q)), [2, 1, 3]);
});
test('folders', () => {
  const f = [{ id: 1, up: 0, n: '夜 10' }, { id: 2, up: 0, n: '夜 2' }, { id: 3, up: 1, n: '海' }, { id: 4, up: 3, n: '船' }];
  assert.deepEqual(tree(f).map(x => [x.id, x.deep]), [[2, 0], [1, 0], [3, 1], [4, 2]]); assert.deepEqual([...under(f, 1)], [1, 3, 4]); assert.deepEqual(path(f, 4).map(x => x.id), [1, 3, 4]);
  assert.equal(freeName(f, 0, '夜 2'), '夜 2 (2)'); assert.equal(freeName(f, 0, '夜 2', 2), '夜 2'); assert.equal(freeName(f, 1, '夜 2'), '夜 2');
});
test('columns share one width, nothing overlaps, long strips are capped', () => {
  const a = Array.from({ length: 80 }, (_, i) => w(i, { w: 100, h: 30 + (i * 97) % 300 })); a.push(w(99, { w: 100, h: 9000 }));
  for (const n of [0, 1, 3, 10]) { const p = place(a, 1000, n, 66, 7); assert.equal(new Set(p.at.map(x => x.w)).size, 1);
    p.at.forEach((x, i) => p.at.forEach((y, j) => { if (i < j && x.x === y.x) assert.ok(y.y >= x.y + x.h + 65.9); })); assert.ok(p.at.at(-1).h <= p.at[0].w * TALL + .01); assert.ok(p.at.slice(7).every(x => x.y > p.line)); }
});
test('thumbnails', () => {
  assert.equal(thumb('https://i.pximg.net/c/250x250_80_a2/custom-thumb/img/2021/03/03/06/29/53/88179809_p0_custom1200.jpg'), 'https://i.pximg.net/c/540x540_70/img-master/img/2021/03/03/06/29/53/88179809_p0_master1200.jpg');
  assert.equal(thumb('https://i.pximg.net/c/250x250_80_a2/img-master/img/2026/05/07/13/11/47/144478544_square1200.jpg'), 'https://i.pximg.net/c/540x540_70/img-master/img/2026/05/07/13/11/47/144478544_master1200.jpg');
  assert.equal(thumb('https://i.pximg.net/c/250x250_80_a2/custom-thumb/img/2026/03/01/07/35/25/141762848-0123456789abcdef0123456789abcdef_p0_custom1200.jpg'), 'https://i.pximg.net/c/540x540_70/img-master/img/2026/03/01/07/35/25/141762848-0123456789abcdef0123456789abcdef_p0_master1200.jpg');
  assert.equal(thumb('https://s.pximg.net/common/x.png'), 'https://s.pximg.net/common/x.png');
});

test('caption links lead to web addresses only', () => {
  assert.equal(goal('/jump.php?https%3A%2F%2Fexample.com%2Fa%3Fb%3D1%26c%3D2'), 'https://example.com/a?b=1&c=2');
  assert.equal(goal('/jump.php?url=https%3A%2F%2Fexample.com%2F'), 'https://example.com/');
  assert.equal(goal('https://www.pixiv.net/artworks/123'), 'https://www.pixiv.net/artworks/123');
  for (const x of ['javascript:alert(1)', '/jump.php?javascript%3Aalert(1)', 'file:///c:/x.exe', '/jump.php?%zz']) assert.equal(goal(x), '');
});

test('popularity steps reach works that went further', () => {
  assert.equal(crowd('ねこ', 0), 'ねこ'); assert.match(crowd('ねこ', 5000), /^ねこ \(5000users入り OR 10000users入り OR .*100000users入り\)$/); assert.ok(crowd('a OR b', 100).startsWith('(a OR b) (100users入り'));
  assert.equal(upgrade({ ext: [], old: true }).order, 'old');
});
