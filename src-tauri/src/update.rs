//! Looks for a newer Tixiv on the Releases page and, when asked, swaps the exe for it.
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

/// Asks a freshly downloaded exe whether it can start on this computer. It answers with CAN_START and does nothing else.
pub const TRY: &str = "--can-start";
const CAN_START: i32 = 42;
/// Given to the new exe, which then waits for the old one to close.
pub const AFTER: &str = "--after-update";
const MOST: u64 = 100 << 20;

fn repo() -> String {
    #[cfg(debug_assertions)]
    if let Ok(b) = std::env::var("PC_BASE") {
        return b;
    }
    "https://github.com/tsukinekoch/tixiv".into()
}

fn agent(redirects: u32, secs: u64) -> ureq::Agent {
    let tls = ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build();
    ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(secs))).max_redirects(redirects).max_redirects_will_error(false)
        .https_only(!cfg!(debug_assertions)).tls_config(tls).build().into()
}

fn parts(v: &str) -> Option<[u32; 3]> {
    let l: Vec<u32> = v.split('.').map(|x| x.parse().ok()).collect::<Option<_>>()?;
    l.try_into().ok()
}

fn sum(version: &str) -> Option<String> {
    let mut r = agent(5, 15).get(format!("{}/releases/download/v{version}/Tixiv.exe.sha256", repo())).call().ok()?;
    let mut s = String::new();
    r.body_mut().as_reader().take(200).read_to_string(&mut s).ok()?;
    let h = s.split_whitespace().next()?.to_ascii_lowercase();
    (h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit())).then_some(h)
}

/// The newer version, if there is one that can be downloaded. The page's redirect names it, which spends no API allowance.
pub fn newer() -> Option<String> {
    let r = agent(0, 15).get(format!("{}/releases/latest", repo())).call().ok()?;
    let v = r.headers().get("location")?.to_str().ok()?.rsplit_once("/releases/tag/v")?.1.to_string();
    (parts(&v)? > parts(env!("CARGO_PKG_VERSION"))? && sum(&v).is_some()).then_some(v)
}

fn beside(exe: &Path, what: &str) -> PathBuf {
    exe.with_file_name(format!("{}.{what}.exe", exe.file_stem().unwrap_or_default().to_string_lossy()))
}

/// Downloads, checks and swaps. The running exe can be renamed but not overwritten, so it steps aside as "….old.exe".
pub fn install(version: &str, tell: impl Fn(u64, u64)) -> Result<(), &'static str> {
    if parts(version).is_none() {
        return Err("net");
    }
    let exe = std::env::current_exe().map_err(|_| "place")?;
    let new = beside(&exe, "new");
    // Learn that the folder is read-only before downloading.
    fs::write(&new, b"").map_err(|_| "place")?;
    let r = fetch(version, &new, tell).and_then(|_| can_start(&new)).and_then(|_| swap(&exe, &new));
    if r.is_err() {
        let _ = fs::remove_file(&new);
    }
    r
}

fn fetch(version: &str, new: &Path, tell: impl Fn(u64, u64)) -> Result<(), &'static str> {
    let want = sum(version).ok_or("net")?;
    let mut r = agent(5, 600).get(format!("{}/releases/download/v{version}/Tixiv.exe", repo())).call().map_err(|_| "net")?;
    let all = r.headers().get("content-length").and_then(|v| v.to_str().ok()?.parse().ok()).unwrap_or(0);
    let (mut from, mut b, mut buf) = (r.body_mut().as_reader().take(MOST), vec![], vec![0; 256 << 10]);
    loop {
        let n = from.read(&mut buf).map_err(|_| "net")?;
        if n == 0 {
            break;
        }
        b.extend_from_slice(&buf[..n]);
        tell(b.len() as u64, all);
    }
    let got: String = Sha256::digest(&b).iter().map(|x| format!("{x:02x}")).collect();
    if got != want {
        return Err("broken");
    }
    fs::write(new, &b).map_err(|_| "place")?;
    #[cfg(unix)]
    fs::set_permissions(new, std::os::unix::fs::PermissionsExt::from_mode(0o755)).map_err(|_| "place")?;
    Ok(())
}

fn can_start(new: &Path) -> Result<(), &'static str> {
    let mut p = Command::new(new).arg(TRY).spawn().map_err(|_| "start")?;
    let end = Instant::now() + Duration::from_secs(20);
    while Instant::now() < end {
        if let Ok(Some(s)) = p.try_wait() {
            return if s.code() == Some(CAN_START) { Ok(()) } else { Err("start") };
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let _ = p.kill();
    let _ = p.wait();
    Err("start")
}

fn swap(exe: &Path, new: &Path) -> Result<(), &'static str> {
    let old = beside(exe, "old");
    let _ = fs::remove_file(&old);
    fs::rename(exe, &old).map_err(|_| "place")?;
    if fs::rename(new, exe).is_err() || Command::new(exe).arg(AFTER).spawn().is_err() {
        let _ = fs::remove_file(exe);
        fs::rename(&old, exe).map_err(|_| "place")?;
        return Err("place");
    }
    Ok(())
}

/// Handles the two arguments above. Call it first thing in main().
pub fn arguments() {
    match std::env::args().nth(1).as_deref() {
        Some(TRY) => std::process::exit(CAN_START),
        Some(AFTER) => {
            let Ok(exe) = std::env::current_exe() else { return };
            let old = beside(&exe, "old");
            // A running exe refuses to be opened for writing.
            for _ in 0..100 {
                if !old.exists() || fs::OpenOptions::new().append(true).open(&old).is_ok() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
        }
        _ => {}
    }
}

/// Once the screen of this version has come up, the one before is no longer needed.
pub fn clean() {
    if let Ok(exe) = std::env::current_exe() {
        let _ = fs::remove_file(beside(&exe, "old"));
        let _ = fs::remove_file(beside(&exe, "new"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versions_compare_as_numbers() {
        assert!(parts("0.10.0") > parts("0.9.9"));
        for v in ["1.0", "1.0.0-beta", "../../x", ""] {
            assert!(parts(v).is_none(), "{v}");
        }
    }
    #[test]
    fn a_failed_swap_puts_the_old_one_back() {
        let d = std::env::temp_dir().join(format!("tixiv-swap-{}", std::process::id()));
        fs::create_dir_all(&d).unwrap();
        let (exe, new) = (d.join("Tixiv (1).exe"), d.join("Tixiv (1).new.exe"));
        fs::write(&exe, "old").unwrap();
        fs::write(&new, "not a program").unwrap();
        assert_eq!(beside(&exe, "new"), new);
        assert!(can_start(&new).is_err());
        assert!(swap(&exe, &new).is_err());
        assert_eq!(fs::read(&exe).unwrap(), b"old");
        fs::remove_dir_all(&d).unwrap();
    }
}
