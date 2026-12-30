// Drives the Android test build on a running emulator against the stand-in pixiv. Build it with PC_BASE=http://127.0.0.1:8787.
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import assert from 'node:assert/strict'; import { createRequire } from 'node:module';
import { server, log, PORT, st } from './mock.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = process.env.OUT || '/tmp/android', PKG = 'dev.tsukineko.tixiv', zz = ms => new Promise(r => setTimeout(r, ms)), T = 120000; fs.mkdirSync(OUT, { recursive: true });
const adb = (...a) => execFileSync(process.env.ADB || 'adb', a, { maxBuffer: 1 << 26 }), sh = (...a) => adb('shell', ...a).toString().trim();
const shot = n => fs.writeFileSync(`${OUT}/${n}.png`, adb('exec-out', 'screencap', '-p'));
const step = async (n, f) => { const t = Date.now(); await f(); console.log('ok', n, Date.now() - t + 'ms'); };
await new Promise(r => server.listen(PORT, '127.0.0.1', r)); adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`);
if (process.argv[2]) { adb('install', '-r', process.argv[2]); }
sh('pm', 'clear', PKG); st.release = null;
let b, page; const launch = async () => {
  sh('am', 'start', '-W', '-n', `${PKG}/.MainActivity`);
  for (const end = Date.now() + T; ;) { try { const pid = sh('pidof', PKG); adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`); b = await chromium.connectOverCDP('http://127.0.0.1:9333', { timeout: 20000 }); page = b.contexts()[0].pages().find(p => p.url().includes('tauri.localhost')); if (page) break; } catch (e) { if (Date.now() > end) throw e; } await zz(1000); }
  page.setDefaultTimeout(T);
};
let bad = 0;
try {
  await step('opens and asks to sign in', async () => { await launch(); await page.waitForSelector('.hello .pri'); shot('1-login'); assert.equal(log.length, 0 + log.filter(l => l.p === '/robots.txt').length); });
  await step('signs in over the app, then the feed arrives', async () => { await page.click('.hello .pri'); await zz(1500); shot('2-signin'); await page.waitForFunction(() => document.querySelectorAll('.w').length > 3); await page.waitForFunction(() => !document.querySelector('.spin')); });
  await step('pictures load', async () => { await page.waitForFunction(() => [...document.querySelectorAll('.w img')].every(i => i.naturalWidth > 0)); await zz(2000); shot('3-new'); });
  await step('back closes a work, not the app', async () => { await page.tap('.w [data-a=open]'); await page.waitForFunction(() => document.querySelector('.roll img[loading],.roll canvas')); await zz(1500); shot('4-big'); sh('input', 'keyevent', 'KEYCODE_BACK'); await page.waitForFunction(() => document.querySelector('#big').hidden); assert.ok(sh('pidof', PKG)); });
  await step('the shelf and its menus fit', async () => { await page.tap('[data-p=shelf]'); await page.tap('[data-a=mkdir]'); await zz(1500); shot('5-shelf'); });
  await step('stays signed in after being closed', async () => { await b.close(); sh('am', 'force-stop', PKG); const n = log.length; await launch(); await page.waitForFunction(() => document.querySelectorAll('.w').length > 3); for (let i = 0; i < 60 && !log.slice(n).some(l => l.p.includes('follow_latest')); i++) await zz(1000); assert.ok(log.slice(n).some(l => l.p.includes('follow_latest'))); assert.ok(!log.slice(n).some(l => l.p === '/login')); await zz(1000); shot('6-again'); });
} catch (e) { bad = 1; console.log('FAIL', e.stack); try { shot('fail'); } catch {} }
server.close(); server.closeAllConnections(); process.exit(bad);
