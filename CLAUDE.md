# Tixiv

A personal pixiv viewer for one person's Windows PC. Tauri 2 + Rust, plain JS with no build step.

## Working without the owner's PC
- `scripts/setup-linux.sh` prepares a fresh Ubuntu machine. `scripts/test.sh` runs every check.
- The end-to-end test drives the real app against `test/mock.mjs`, a stand-in for pixiv. Tests must never contact the real pixiv.
- Cloud sessions cannot sign in to pixiv. Behaviour against the real site is only confirmed by the owner on their PC.
- To ship: set the same version in `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`, run `cargo build` so `Cargo.lock` follows, push to main. The release workflow builds on Windows and puts a single `Tixiv.exe` on Releases (the owner wants an exe, not a zip). This repository is public: anything pushed can be read by anyone.
- Android: `android.yml` builds the app and drives it on an emulator with `test/android.mjs`; small copies of its screens are in the job's log (`SCREEN` lines). The release job adds `Tixiv.apk` with `Tixiv.apk.sha256` once the secrets `TIXIV_KEYSTORE_BASE64` and `TIXIV_KEY_PASSWORD` exist. The key belongs to the owner and is never in the repository; another key would force a reinstall and lose the data on the phone.

## Rules that must hold
- Listing requests go one at a time, at least 1.5 s apart, and stop for 10 minutes after HTTP 429, also across restarts (`pipe.rs`).
- Bookmarks on pixiv change only when the owner presses the button. Works enter the local shelf only when the owner puts them there; nothing fills it by itself.
- A private bookmark never turns public by undoing or pressing again.
- No bulk download until the owner has decided its scope.
- The pixiv window gets no permission to call into the app (`capabilities/main.json` lists only `main`).
- The app identifier `dev.tsukineko.pixiv-client` names the data folder. It keeps the old name on purpose. Changing it loses the sign-in and the ledger.
- Updating: the check (at start, every 20 minutes, on coming back to the window) is automatic and quiet, the swap needs a press. `release.yml` must keep publishing `Tixiv.exe` together with `Tixiv.exe.sha256`.
- Folder ids are random and `changed` notes every row's last change, for a later sync between devices. Versions before 0.3 can open the same ledger: add tables, do not reshape old ones.
- Never commit cookies, tokens, `ledger.db` or real works. Test data is invented.

## Screen
- UI text is short plain Japanese (常体). No explanatory sentences on screen: name the state or the action in a word or two (閲覧済み, 追加済み, さらに読み込む).
- Every work has the same width; the height follows the picture. Blocks never hide the owner's own bookmarks.
- The look comes from the tiles of the icon: what is chosen is a solid tile, controls have hard corners, pictures soft ones. Settings show their result instead of naming it. No outlined pill buttons, no hairline rows, no words joined with middle dots.
