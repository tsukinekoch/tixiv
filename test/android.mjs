// Drives the Android test build on a running emulator against the stand-in pixiv. Build it with PC_BASE=http://127.0.0.1:8787.
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import assert from 'node:assert/strict';
import { server, log, PORT, st } from './mock.mjs';
const OUT = process.env.OUT || '/tmp/android', PKG = 'dev.tsukineko.tixiv', zz = ms => new Promise(r => setTimeout(r, ms)); fs.mkdirSync(OUT, { recursive: true });
const adb = (...a) => execFileSync(process.env.ADB || 'adb', a, { maxBuffer: 1 << 26 }), sh = (...a) => adb('shell', ...a).toString().trim();
const shot = n => fs.writeFileSync(`${OUT}/${n}.png`, adb('exec-out', 'screencap', '-p'));
let bad = 0;
// A failed step does not hide what the later ones would say.
const step = async (n, f) => { const t = Date.now(); try { await f(); console.log('ok', n, Date.now() - t + 'ms'); } catch (e) { bad++; console.log('FAIL', n, e.stack); try { shot('fail-' + bad); } catch {} } };
await new Promise(r => server.listen(PORT, '127.0.0.1', r)); adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
if (process.argv[2]) { adb('install', '-r', process.argv[2]); }
sh('pm', 'clear', PKG); st.release = null;
// Talks to the app's own page over the debugging port every test build has. Presses are real touches.
async function connect() {
  const pid = sh('pidof', PKG); adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
  const all = await (await fetch('http://127.0.0.1:9333/json/list')).json(), t = all.find(x => x.url.includes('tauri.localhost')); if (!t) throw Error('pages: ' + all.map(x => `${x.type} ${x.url}`).join(', '));
  const ws = new WebSocket(t.webSocketDebuggerUrl), wait = new Map(); let n = 0; await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(Error('socket')); });
  ws.onmessage = e => { const m = JSON.parse(e.data), f = wait.get(m.id); if (f) { wait.delete(m.id); m.error ? f[1](Error(m.error.message)) : f[0](m.result); } }; ws.onclose = () => { for (const f of wait.values()) f[1](Error('closed')); };
  const send = (method, params = {}) => new Promise((ok, no) => { wait.set(++n, [ok, no]); ws.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async (f, x) => { const v = await send('Runtime.evaluate', { expression: `(${f})(${JSON.stringify(x) ?? ''})`, awaitPromise: true, returnByValue: true, userGesture: true }); if (v.exceptionDetails) throw Error(v.exceptionDetails.exception?.description || v.exceptionDetails.text); return v.result.value; };
  const waitForFunction = async (f, x, ms = 60000) => { for (const end = Date.now() + ms; ;) { if (await evaluate(f, x)) return; if (Date.now() > end) throw Error('never: ' + f); await zz(150); } };
  const waitForSelector = q => waitForFunction(q => !!document.querySelector(q), q);
  const tap = async q => { await waitForSelector(q); const p = await evaluate(q => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, q); await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] }); await zz(60); await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await zz(200); };
  return { send, evaluate, waitForFunction, waitForSelector, tap, close: () => ws.close() };
}
let page; const launch = async () => {
  sh('am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  for (const end = Date.now() + 60000; ;) { try { page = await connect(); return; } catch (e) { if (Date.now() > end) throw e; } await zz(1000); }
};
try {
  await step('opens and asks to sign in', async () => { await launch(); await page.waitForSelector('.hello .pri'); await zz(2000); shot('1-login'); assert.deepEqual(log.map(l => l.p).filter(p => p !== '/robots.txt' && p !== '/favicon.ico'), []); });
  await step('signs in over the app, then the feed arrives', async () => { st.slow = 15000; await page.tap('.hello .pri'); await zz(5000); shot('2-signin'); sh('uiautomator', 'dump', '/sdcard/u.xml'); assert.match(sh('cat', '/sdcard/u.xml'), /stand-in sign-in/); await page.waitForFunction(() => document.querySelectorAll('.w').length > 3); await page.waitForFunction(() => !document.querySelector('.spin')); });
  await step('pictures load', async () => { await page.waitForFunction(() => [...document.querySelectorAll('.w img')].every(i => i.naturalWidth > 0)); await zz(2000); shot('3-new'); });
  await step('back closes a work, not the app', async () => { await page.tap('.w [data-a=open]'); await page.waitForFunction(() => document.querySelector('.roll img[loading],.roll canvas')); await zz(1500); shot('4-big'); sh('input', 'keyevent', 'KEYCODE_BACK'); await page.waitForFunction(() => document.querySelector('#big').hidden); assert.ok(sh('pidof', PKG)); });
  await step('two fingers size the opened picture', async () => {
    await page.tap('.w [data-a=open]'); await page.waitForFunction(() => document.querySelector('.roll img[loading],.roll canvas')); await zz(800);
    const wide = () => page.evaluate(() => document.querySelector('.roll').firstElementChild.getBoundingClientRect().width), was = await wide(), cdp = page, two = d => [{ x: 180 - d, y: 300, id: 1 }, { x: 180 + d, y: 300, id: 2 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: two(40) }); for (const d of [50, 60, 70, 80]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: two(d) }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await zz(500); const now = await wide(); assert.ok(now > was * 1.7 && now < was * 2.3, `${was} -> ${now}`); assert.equal(await page.evaluate(() => visualViewport.scale), 1); shot('4b-pinch'); sh('input', 'keyevent', 'KEYCODE_BACK'); await page.waitForFunction(() => document.querySelector('#big').hidden); });
  await step('a long press starts choosing, a tap goes on, back ends it', async () => {
    const at = await page.evaluate(() => { const r = document.querySelector('.w .pic').getBoundingClientRect(), t = document.documentElement.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height, 200) / 2, k: devicePixelRatio, h: innerHeight, t: t.top }; });
    const full = +/(\d+)x(\d+)/.exec(sh('wm', 'size'))[2], bar = +(/statusBars[^\n]*?\[0,0\]\[\d+,(\d+)\]/.exec(sh('dumpsys', 'window', 'insets') || '')?.[1] || Math.round(24 * at.k)), x = Math.round(at.x * at.k), y = Math.round(at.y * at.k) + bar; assert.ok(y < full);
    sh('input', 'swipe', x, y, x, y, 900); await page.waitForFunction(() => document.querySelectorAll('.w.sel').length === 1); await zz(500); assert.ok(await page.evaluate(() => document.querySelector('#big').hidden && document.querySelector('#menu').hidden));
    await page.evaluate(() => document.querySelector('.w:not(.sel) .pic').click()); await page.waitForFunction(() => document.querySelectorAll('.w.sel').length === 2); await zz(300); shot('4c-choose'); sh('input', 'keyevent', 'KEYCODE_BACK'); await page.waitForFunction(() => !document.querySelector('.w.sel')); });
  await step('the search and its choices fit', async () => { await page.tap('[data-p=find]'); await page.evaluate(() => { document.querySelector('#word').value = 'ねこ'; }); await page.evaluate(() => document.querySelector('#ask').requestSubmit()); await page.waitForFunction(() => document.querySelectorAll('.w').length > 3); await page.evaluate(() => document.activeElement.blur()); await zz(2500); shot('4d-find'); });
  await step('the shelf and its menus fit', async () => { await page.tap('[data-p=shelf]'); await page.tap('[data-a=mkdir]'); await zz(1500); shot('5-shelf'); });
  await step('back walks through the pages, then leaves the app', async () => {
    const on = () => /mCurrentFocus.*tixiv/.test(sh('dumpsys', 'window')), here = () => page.evaluate(() => document.querySelector('nav [aria-current]')?.dataset.p); await page.evaluate(() => { document.activeElement.blur(); document.body.click(); }); await zz(1000); assert.equal(await here(), 'shelf'); sh('input', 'keyevent', 'KEYCODE_BACK'); await page.waitForFunction(() => document.querySelector('nav [aria-current]')?.dataset.p === 'find'); sh('input', 'keyevent', 'KEYCODE_BACK'); await page.waitForFunction(() => document.querySelector('nav [aria-current]')?.dataset.p === 'new');
    await page.evaluate(() => document.activeElement.blur()); await zz(500); assert.ok(on()); sh('input', 'keyevent', 'KEYCODE_BACK'); await zz(2500); assert.ok(!on()); });
  await step('settings fit, and a newer version is offered', async () => { page.close(); sh('am', 'force-stop', PKG); st.release = { v: '9.0.0', sum: '0'.repeat(64) }; await launch(); await page.waitForSelector('.upd'); await page.tap('.side [data-p=set]'); await zz(1500); assert.equal(await page.evaluate(() => document.querySelectorAll('.seg.zoom').length), 0); assert.equal(await page.evaluate(() => { const l = [...document.querySelectorAll('nav [data-p]')].map(b => b.getBoundingClientRect()); return l.every(r => r.top === l[0].top && r.left >= 0 && r.right <= innerWidth + 1 && r.width > 60); }), true); shot('5b-settings'); st.release = null; });
  await step('stays signed in after being closed', async () => { page.close(); sh('am', 'force-stop', PKG); const n = log.length; await launch(); await page.waitForFunction(() => document.querySelectorAll('.w').length > 3); for (let i = 0; i < 60 && !log.slice(n).some(l => l.p.includes('follow_latest')); i++) await zz(1000); assert.ok(log.slice(n).some(l => l.p.includes('follow_latest'))); assert.ok(!log.slice(n).some(l => l.p === '/login')); await zz(1000); shot('6-again'); });
} catch (e) { bad = 1; console.log('FAIL', e.stack); try { shot('fail'); } catch {} }
server.close(); server.closeAllConnections(); process.exit(bad);
