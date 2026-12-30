# pixiv-client（仮の名前）

A personal pixiv viewer for Windows (Tauri 2 + Rust, plain JS UI).

- `src-tauri/src/pipe.rs` keeps a signed-in pixiv page in a hidden window and reads listings through it. One request at a time, 1.5 s apart, and a 10 minute stop after HTTP 429.
- `src-tauri/src/store.rs` is the local ledger (SQLite). `src-tauri/src/img.rs` fetches and caches pictures (1 GB).
- `ui/core.js` holds the filter, sort and layout rules. `ui/app.js` is the screen.
- Bookmarks on pixiv are only made or removed by a press. Bulk download is not implemented.

Data lives in `%LOCALAPPDATA%\dev.tsukineko.pixiv-client`.

## Tests
    node --test test/core.test.mjs
    (cd src-tauri && cargo test)
    (cd src-tauri && cargo build) && xvfb-run -a -s "-screen 0 1400x900x24" node test/e2e.mjs

## Windows build from Linux
    cd src-tauri && cargo build --release --features custom-protocol --target x86_64-pc-windows-gnu
Ship `WebView2Loader.dll` next to the exe.
