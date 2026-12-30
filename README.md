# Tixiv

A personal pixiv viewer for Windows (Tauri 2 + Rust, plain JS UI).

- `src-tauri/src/pipe.rs` keeps a signed-in pixiv page in a hidden window and reads listings through it. One request at a time, 1.5 s apart, and a 10 minute stop after HTTP 429.
- `src-tauri/src/store.rs` is the local ledger (SQLite). `src-tauri/src/img.rs` fetches and caches pictures (1 GB).
- `ui/core.js` holds the filter, sort and layout rules. `ui/app.js` is the screen.
- Bookmarks on pixiv are only made or removed by a press. Bulk download is not implemented.

Data lives in `%LOCALAPPDATA%\dev.tsukineko.pixiv-client` (the name the app had before 0.2.1, kept so nothing is lost).

## Develop
    scripts/setup-linux.sh   # once, on a fresh Ubuntu machine
    scripts/test.sh          # every check

## Windows build
Raise the version in `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` and push to main, or run the `release` workflow by hand. `Tixiv.exe` appears on the Releases page. It is a single file with nothing beside it.

From Linux: `scripts/setup-linux.sh --windows`, then

    cd src-tauri && cargo build --release --features custom-protocol --target x86_64-pc-windows-gnu

and ship `WebView2Loader.dll` next to the exe.
