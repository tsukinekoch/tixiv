//! Pictures for the app's own page. pixiv's picture server only answers requests that come from pixiv pages,
//! so the app fetches them itself, keeps them on disk and never fetches the same one twice.
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};
use std::time::{Duration, SystemTime};

const ROOM: u64 = 1024 * 1024 * 1024;
/// Largest single download.
const MOST: u64 = 200 << 20;
const AT_ONCE: usize = 5;

pub struct Pictures {
    dir: PathBuf,
    agent: ureq::Agent,
    running: Mutex<usize>,
    free: Condvar,
}

fn allowed(u: &str) -> bool {
    #[cfg(debug_assertions)]
    if std::env::var("PC_BASE").is_ok_and(|b| u.starts_with(&format!("{b}/img/"))) {
        return true;
    }
    #[cfg(all(debug_assertions, mobile))]
    if option_env!("PC_BASE").is_some_and(|b| u.starts_with(&format!("{b}/img/"))) {
        return true;
    }
    url::Url::parse(u).is_ok_and(|u| u.scheme() == "https" && u.port().is_none() && matches!(u.host_str(), Some("i.pximg.net" | "s.pximg.net")))
}

fn kind(b: &[u8]) -> Option<&'static str> {
    match b {
        [0xff, 0xd8, ..] => Some("image/jpeg"),
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [b'G', b'I', b'F', ..] => Some("image/gif"),
        [b'P', b'K', 3, 4, ..] => Some("application/zip"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

impl Pictures {
    pub fn new(dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&dir);
        #[cfg(desktop)]
        let tls = ureq::tls::TlsConfig::builder().provider(ureq::tls::TlsProvider::NativeTls).root_certs(ureq::tls::RootCerts::PlatformVerifier).build();
        #[cfg(mobile)]
        let tls = ureq::tls::TlsConfig::builder().build();
        let agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(40))).max_redirects(0).tls_config(tls).build().into();
        Self { dir, agent, running: Mutex::new(0), free: Condvar::new() }
    }

    fn file(&self, u: &str) -> PathBuf {
        let name: String = u.trim_start_matches("https://").chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' { c } else { '_' }).collect();
        self.dir.join(name)
    }

    pub fn get(&self, u: &str) -> Result<(Vec<u8>, &'static str), u16> {
        if !allowed(u) || u.len() > 220 {
            return Err(400);
        }
        // "archive.zip!000001.jpg" is one frame of an animated work.
        if let Some((zip, frame)) = u.split_once('!') {
            return self.frame(zip, frame);
        }
        let f = self.file(u);
        if let Some(r) = read(&f) {
            return Ok(r);
        }
        let mut n = self.running.lock().unwrap();
        while *n >= AT_ONCE {
            n = self.free.wait(n).unwrap();
        }
        *n += 1;
        drop(n);
        let r = read(&f).map(Ok).unwrap_or_else(|| self.fetch(u, &f));
        *self.running.lock().unwrap() -= 1;
        self.free.notify_one();
        r
    }

    fn frame(&self, zip: &str, name: &str) -> Result<(Vec<u8>, &'static str), u16> {
        let f = self.file(zip);
        if !f.is_file() {
            self.get(zip)?;
        }
        let one = || {
            let mut z = zip::ZipArchive::new(std::io::BufReader::new(fs::File::open(&f).ok()?)).ok()?;
            let mut b = vec![];
            z.by_name(name).ok()?.take(40 << 20).read_to_end(&mut b).ok()?;
            let k = kind(&b).filter(|k| k.starts_with("image/"))?;
            Some((b, k))
        };
        one().ok_or(404)
    }

    fn fetch(&self, u: &str, f: &Path) -> Result<(Vec<u8>, &'static str), u16> {
        let mut r = self.agent.get(u).header("Referer", "https://www.pixiv.net/").call().map_err(|e| match e {
            ureq::Error::StatusCode(s) => s,
            _ => 502,
        })?;
        let mut b = vec![];
        r.body_mut().as_reader().take(MOST + 1).read_to_end(&mut b).map_err(|_| 502u16)?;
        if b.len() as u64 > MOST {
            return Err(413);
        }
        let k = kind(&b).ok_or(502u16)?;
        let part = f.with_extension(format!("{:?}.part", std::thread::current().id()).replace(['(', ')'], ""));
        if fs::write(&part, &b).is_ok() {
            let _ = fs::rename(&part, f);
        }
        Ok((b, k))
    }

    /// Drops the oldest pictures once the folder outgrows its room.
    pub fn tidy(&self) {
        let mut all: Vec<(SystemTime, u64, PathBuf)> = fs::read_dir(&self.dir).into_iter().flatten().flatten()
            .filter_map(|e| { let m = e.metadata().ok()?; m.is_file().then(|| (m.modified().unwrap_or(SystemTime::UNIX_EPOCH), m.len(), e.path())) }).collect();
        let mut sum: u64 = all.iter().map(|x| x.1).sum();
        all.sort();
        for (_, n, p) in all {
            let part = p.extension().is_some_and(|x| x == "part");
            if sum <= ROOM && !part {
                continue;
            }
            if fs::remove_file(p).is_ok() {
                sum -= n;
            }
        }
    }
}

fn read(f: &Path) -> Option<(Vec<u8>, &'static str)> {
    let b = fs::read(f).ok()?;
    let k = kind(&b)?;
    Some((b, k))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_pixiv_pictures() {
        assert!(allowed("https://i.pximg.net/c/540x540_70/img-master/img/x.jpg"));
        for u in ["http://i.pximg.net/a", "https://i.pximg.net.evil.com/a", "https://evil.com/i.pximg.net", "file:///etc/passwd", "https://i.pximg.net:8080/a", "https://a@evil.com/"] {
            assert!(!allowed(u), "{u}");
        }
    }
}
