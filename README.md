# Tixiv

A personal pixiv viewer for Windows (Tauri 2 + Rust, plain JS UI).

- `src-tauri/src/pipe.rs` keeps a signed-in pixiv page in a hidden window and reads listings through it. One request at a time, 1.5 s apart, and a 10 minute stop after HTTP 429.
- `src-tauri/src/store.rs` is the local ledger (SQLite). `src-tauri/src/img.rs` fetches and caches pictures (1 GB).
- `src-tauri/src/update.rs` looks for a newer release at start and swaps the exe on a press.
- `ui/core.js` holds the filter, sort and layout rules. `ui/app.js` is the screen.
- Bookmarks on pixiv are only made or removed by a press. Bulk download is not implemented.

Data lives in `%LOCALAPPDATA%\dev.tsukineko.pixiv-client` (the name the app had before 0.2.1, kept so nothing is lost).

## Develop
    scripts/setup-linux.sh   # once, on a fresh Ubuntu machine
    scripts/test.sh          # every check

## Windows build
Raise the version in `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` and push to main, or run the `release` workflow by hand. `Tixiv.exe` appears on the Releases page. It is a single file with nothing beside it.

From Linux, for when GitHub's Windows machines are not available: `scripts/setup-linux.sh --windows`, then `scripts/build-windows.sh`. It also makes a single exe.
