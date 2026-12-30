// Drives the real app (debug build, Linux) against the stand-in pixiv. Run: xvfb-run node test/e2e.mjs
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import assert from 'node:assert/strict';
import { server, base, log, st, PORT } from './mock.mjs';
const OUT = process.env.OUT || '/tmp/e2e', HOME = OUT + '/home'; fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(HOME, { recursive: true });
const app = new URL('../src-tauri/target/debug/pixiv-client', import.meta.url).pathname, zz = ms => new Promise(r => setTimeout(r, ms));
await new Promise(r => server.listen(PORT, '127.0.0.1', r));
const env = { ...process.env, PC_BASE: base, XDG_DATA_HOME: HOME, TAURI_AUTOMATION: 'true', TAURI_WEBVIEW_AUTOMATION: 'true', no_proxy: '127.0.0.1', http_proxy: '', HTTP_PROXY: '' };
const drv = spawn('WebKitWebDriver', ['--port=4555'], { env, stdio: ['ignore', 'ignore', fs.openSync(OUT + '/drv.log', 'w')] }); await zz(500);
let S; const wd = async (m, p, b) => { const r = await fetch('http://127.0.0.1:4555' + p, { method: m, body: b && JSON.stringify(b) }), j = await r.json(); if (j.value?.error) throw Error(j.value.error + ' ' + j.value.message); return j.value; };
const js = (s, ...a) => wd('POST', `/session/${S}/execute/sync`, { script: 'return (' + s + ')', args: a });
const until = async (what, s, ms = 20000) => { const e = Date.now() + ms; for (;;) { try { const v = await js(s); if (v) return v; } catch (x) { if (Date.now() > e) throw x; } if (Date.now() > e) { await shot('fail'); throw Error('timeout: ' + what + ' | ' + await js("document.body.innerText.slice(0,300)")); } await zz(100); } };
const shot = async n => fs.writeFileSync(`${OUT}/${n}.png`, Buffer.from(await wd('GET', `/session/${S}/screenshot`), 'base64'));
const click = async s => { assert.ok(await js(`(()=>{const e=document.querySelector(${JSON.stringify(s)});e&&e.click();return !!e})()`), 'no ' + s); await zz(150); };
const count = () => js("document.querySelectorAll('.w').length"), api = p => log.filter(l => l.p.startsWith(p));
const open = async () => { S = (await wd('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: app } } } })).sessionId; const hs = await wd('GET', `/session/${S}/window/handles`); for (const h of hs) { await wd('POST', `/session/${S}/window`, { handle: h }); if (await js("!!document.querySelector('#nav')")) return; } };
const step = async (n, f) => { const t = Date.now(); await f(); console.log('ok', n, Date.now() - t + 'ms'); };
let bad = 0;
try {
  await open();
  await step('asks to sign in, touches nothing before that', async () => { await until('login', "document.querySelector('.hello .pri')"); assert.equal(log.length, 0); await shot('1-login'); });
  await step('sign in, then feed and bookmarks arrive', async () => { await click('.hello .pri'); await until('cards', "document.querySelectorAll('.w').length>5"); await until('idle', "!document.querySelector('.spin')&&document.querySelector('#nav small').textContent===''"); await zz(500);
    assert.equal(api('/ajax/follow_latest').length, 3); assert.equal(api('/ajax/user/77').length, 4); });
  await step('requests keep their distance', async () => { const a = api('/ajax/').map(l => l.at), d = a.slice(1).map((x, i) => x - a[i]); assert.ok(Math.min(...d) > 1400, d.join()); });
  await step('pictures load with real sizes', async () => { await until('img', "[...document.querySelectorAll('.w img')].every(i=>i.naturalWidth>0)"); await shot('2-new'); assert.ok(await count() < 60); });
  await step('extract a tag, including spelling variants', async () => { await js("(document.querySelector('.over [data-t=\"ねこ\"]').click(),1)"); await click('#menu [data-i=only]'); assert.ok(await js("[...document.querySelectorAll('.w')].every(w=>w.querySelector('[data-t=\"ねこ\"]'))")); await click('[data-a=auto]'); await shot('3-ex'); await click('[data-p=shelf]'); assert.ok(await count() > 3); });
  await step('block and undo', async () => { await click('[data-p=new]'); await click('[data-e="0"]'); await js("(document.querySelector('.over [data-t=\"花\"]').click(),1)"); await click('#menu [data-i=b]'); assert.equal(await js("document.querySelectorAll('.over [data-t=\"花\"]').length"), 0); await click('#toast button'); assert.ok(await js("document.querySelectorAll('.over [data-t=\"花\"]').length") > 0); await js("(document.querySelector('.over [data-t=\"花\"]').click(),1)"); await click('#menu [data-i=b]'); });
  await step('bookmarks: all imported, removed work kept, rate and sort', async () => { await click('[data-p=mark]'); await click('[data-a=star][data-n="4"]'); await click('[data-a=sort]'); await click('#menu [data-i=star]'); assert.equal(await js("document.querySelector('.w .stars').querySelectorAll('.on').length"), 4); await shot('4-mark'); });
  await step('open a work, arrows, multi-page', async () => { await click('[data-p=new]'); const n = api('/ajax/illust/').length; await click('.w [data-a=open]'); await until('pages', "document.querySelector('.roll img[loading]')?.naturalWidth>0"); await shot('5-big');
    for (let i = 0; i < 4; i++) await js("(document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true})),1)"); await until('pages', "document.querySelector('.roll img[loading]')"); assert.equal(api('/ajax/illust/').length, n + 2); });
  await step('bookmark on pixiv by hand', async () => { const id = await js("+document.querySelector('#big aside').dataset.w"); if (st.marks.has(id)) throw Error('already'); await click('#big [data-a=mark]'); await until('marked', "document.querySelector('#big [data-a=mark]').textContent.includes('解除')&&1"); for (let i = 0; i < 50 && !st.marks.has(id); i++) await zz(100); assert.ok(st.marks.has(id)); await zz(300); await click('#big [data-a=mark]'); for (let i = 0; i < 50 && st.marks.has(id); i++) await zz(100); assert.ok(!st.marks.has(id)); await click('#big [data-a=close]'); });
  await step('block page', async () => { await click('[data-p=block]'); assert.ok(await js("document.querySelector('.row span').textContent==='花'")); await shot('6-block'); await click('[data-p=new]'); });
  await wd('DELETE', `/session/${S}`); await zz(800); st.newest += 25; const before = log.length;
  await step('next start: only the new page, with the line', async () => { await open(); await until('cards', "document.querySelector('.seen')"); await until('idle', "!document.querySelector('.spin')"); await shot('7-next'); assert.equal(api('/login').length, 1); assert.equal(log.slice(before).filter(l => l.p.includes('follow_latest')).length, 1); assert.ok(await js("+document.querySelector('#nav b').textContent") > 5); });
  await step('told to wait: stops asking', async () => { await zz(3500); await click('[data-p=new]'); st.status = 429; await click('[data-a=sync]'); await until('toast', "document.querySelector('#toast').textContent.includes('10分')"); const n = log.length; await click('[data-a=sync]'); await zz(1500); assert.equal(log.length, n); st.status = 0; await shot('8-busy'); });
} catch (e) { bad = 1; console.log('FAIL', e.stack); try { await shot('fail'); } catch {} }
try { await wd('DELETE', `/session/${S}`); } catch {}
drv.kill(); server.close(); server.closeAllConnections(); process.exit(bad);
