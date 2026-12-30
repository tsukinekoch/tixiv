#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/// Unpacks the carried WebView2 loader and loads it before anything asks for it (GNU build only, see scripts/build-windows.sh).
#[cfg(all(windows, target_env = "gnu"))]
fn carry_loader() {
    use std::os::windows::ffi::OsStrExt;
    extern "system" {
        fn LoadLibraryW(name: *const u16) -> *mut std::ffi::c_void;
    }
    const DLL: &[u8] = include_bytes!(env!("TIXIV_LOADER", "build with scripts/build-windows.sh"));
    let Some(base) = std::env::var_os("LOCALAPPDATA") else { return };
    let dir = std::path::Path::new(&base).join("dev.tsukineko.pixiv-client");
    let f = dir.join("WebView2Loader.dll");
    let _ = std::fs::create_dir_all(&dir);
    if std::fs::read(&f).ok().as_deref() != Some(DLL) {
        let _ = std::fs::write(&f, DLL);
    }
    let wide: Vec<u16> = f.as_os_str().encode_wide().chain([0]).collect();
    unsafe { LoadLibraryW(wide.as_ptr()) };
}

fn main() {
    #[cfg(all(windows, target_env = "gnu"))]
    carry_loader();
    tixiv_lib::update::arguments();
    tixiv_lib::run();
}
