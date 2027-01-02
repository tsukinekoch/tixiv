//! Talks to pixiv through a real, signed-in pixiv page that stays hidden (page.rs).
//! The page is given no access to the app: results are read back by evaluating scripts from here.
use crate::page;
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use crate::store::Store;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, Url};
use tokio::sync::Mutex;

/// Seconds without a request after pixiv says 429. Kept in the ledger, so closing the app does not shorten it.
const COOL_DOWN: u64 = 600;

/// A stop further away than COOL_DOWN means the clock was moved, and does not count.
fn stopped(until: u64, now: u64) -> bool {
    until > now && until - now <= COOL_DOWN
}

#[derive(Default)]
struct Pace {
    last: Option<Instant>,
}

#[derive(Default)]
pub struct Pipe {
    pace: Mutex<Pace>,
    next: AtomicU64,
    signing_in: AtomicBool,
    checking: AtomicBool,
}

#[derive(Deserialize)]
struct Reply {
    s: i32,
    #[serde(default)]
    b: String,
    #[serde(default)]
    u: Option<String>,
}

pub struct Me {
    pub uid: String,
    pub token: Option<String>,
}

pub fn base() -> String {
    #[cfg(debug_assertions)]
    if let Ok(b) = std::env::var("PC_BASE") {
        return b;
    }
    // A phone has no environment to read; the test build carries the address.
    #[cfg(all(debug_assertions, mobile))]
    if let Some(b) = option_env!("PC_BASE") {
        return b.into();
    }
    "https://www.pixiv.net".into()
}

fn login_url() -> String {
    if base() != "https://www.pixiv.net" {
        return format!("{}/login", base());
    }
    "https://accounts.pixiv.net/login?return_to=https%3A%2F%2Fwww.pixiv.net%2F".into()
}

/// A same-origin page without scripts, images or ads.
pub fn quiet_url() -> Url {
    format!("{}/robots.txt", base()).parse().unwrap()
}

fn on_site(u: &Url) -> bool {
    let b: Url = base().parse().unwrap();
    u.origin() == b.origin()
}

/// While signing in, arriving back on pixiv itself means the sign-in page is done.
pub fn loaded(app: &AppHandle, url: &Url) {
    let p = app.state::<Pipe>();
    if !p.signing_in.load(Ordering::SeqCst)
        || !on_site(url)
        || url.path() == "/robots.txt"
        || url.path().contains("login")
        || p.checking.swap(true, Ordering::SeqCst)
    {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let p = app.state::<Pipe>();
        p.signing_in.store(false, Ordering::SeqCst);
        let r = p.me(&app).await;
        p.checking.store(false, Ordering::SeqCst);
        match r {
            Ok(me) => {
                let _ = page::show(&app, false).await;
                app.state::<crate::store::Store>().set_user(&me.uid);
                let _ = app.emit("signin", "ok");
            }
            Err(e) => {
                let _ = app.emit("signin", e);
            }
        }
    });
}

/// The user left the sign-in page without finishing.
pub fn closed(app: &AppHandle) {
    app.state::<Pipe>().signing_in.store(false, Ordering::SeqCst);
    let _ = app.emit("signin", "closed");
}

impl Pipe {
    pub async fn sign_in(&self, app: &AppHandle) -> Result<(), String> {
        self.signing_in.store(true, Ordering::SeqCst);
        page::go(app, login_url().parse().unwrap()).await?;
        page::show(app, true).await
    }

    /// Brings the hidden page back to the quiet pixiv page when it is anywhere else.
    async fn ready(&self, app: &AppHandle) -> Result<(), String> {
        if self.signing_in.load(Ordering::SeqCst) {
            return Err("login".into());
        }
        let quiet = quiet_url();
        let probe = "document.readyState==='complete'?location.href:''".to_string();
        let end = Instant::now() + Duration::from_secs(25);
        let mut sent = false;
        while Instant::now() < end {
            if let Ok(v) = page::eval(app, probe.clone()).await {
                let here: String = serde_json::from_str(&v).unwrap_or_default();
                if here == quiet.as_str() {
                    return Ok(());
                }
                if !sent && !here.is_empty() {
                    sent = true;
                    let _ = page::go(app, quiet.clone()).await;
                }
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
        Err("net".into())
    }

    /// One request at a time, never closer together than `gap`.
    async fn send(&self, app: &AppHandle, path: &str, init: &str, gap: u64) -> Result<Reply, String> {
        let mut pace = self.pace.lock().await;
        let store = app.state::<Store>();
        if store.get("stop_until").and_then(|v| v.parse().ok()).is_some_and(|t| stopped(t, crate::now())) {
            return Err("busy".into());
        }
        self.ready(app).await?;
        if let Some(t) = pace.last {
            tokio::time::sleep(Duration::from_millis(gap).saturating_sub(t.elapsed())).await;
        }
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let path = serde_json::to_string(path).unwrap();
        let js = format!(
            "(()=>{{const b=window.__pc=window.__pc||{{}};b[{id}]=0;fetch({path},{init}).then(async r=>{{const t=await r.text();b[{id}]={{s:r.status,b:t,u:r.headers.get('x-userid')}}}}).catch(()=>{{b[{id}]={{s:-1}}}});return 1}})()"
        );
        let sent = page::eval(app, js).await;
        pace.last = Some(Instant::now());
        sent?;
        let read = format!("(()=>{{const b=window.__pc;if(!b||!({id} in b))return -1;const v=b[{id}];if(v)delete b[{id}];return v}})()");
        let end = Instant::now() + Duration::from_secs(30);
        while Instant::now() < end {
            tokio::time::sleep(Duration::from_millis(60)).await;
            let v = page::eval(app, read.clone()).await?;
            if v == "0" {
                continue;
            }
            let r: Reply = serde_json::from_str(&v).map_err(|_| "net".to_string())?;
            pace.last = Some(Instant::now());
            return match r.s {
                200..=299 => Ok(r),
                429 => {
                    store.set("stop_until", &(crate::now() + COOL_DOWN).to_string());
                    Err("busy".into())
                }
                400 | 401 => Err("login".into()),
                403 => Err("refused".into()),
                404 => Err("gone".into()),
                _ => Err("net".into()),
            };
        }
        Err("net".into())
    }

    /// Reads a JSON listing and returns its `body`.
    pub async fn get(&self, app: &AppHandle, path: &str, gap: u64) -> Result<serde_json::Value, String> {
        body(&self.send(app, path, "{credentials:'same-origin'}", gap).await?.b)
    }

    pub async fn post(&self, app: &AppHandle, path: &str, kind: &str, token: &str, data: &str) -> Result<serde_json::Value, String> {
        let init = serde_json::json!({
            "method": "POST", "credentials": "same-origin", "body": data,
            "headers": { "Accept": "application/json", "Content-Type": kind, "x-csrf-token": token }
        });
        body(&self.send(app, path, &init.to_string(), 300).await?.b)
    }

    /// Who is signed in, and the token pixiv wants with a bookmark.
    pub async fn me(&self, app: &AppHandle) -> Result<Me, String> {
        let r = self.send(app, "/", "{credentials:'same-origin'}", 300).await?;
        let uid = r.u.filter(|u| !u.is_empty() && u != "0" && u.bytes().all(|c| c.is_ascii_digit())).or_else(|| find_uid(&r.b));
        let uid = uid.ok_or("login")?;
        // Only a paying member gets an order by popularity.
        let s = app.state::<Store>();
        s.set("premium", if find_premium(&r.b) { "1" } else { "0" });
        s.set("premium_at", &crate::now().to_string());
        Ok(Me { uid, token: find_token(&r.b) })
    }

    pub async fn token(&self, app: &AppHandle) -> Result<String, String> {
        if let Some(t) = self.me(app).await?.token {
            return Ok(t);
        }
        let r = self.send(app, "/artworks/62751951", "{credentials:'same-origin'}", 300).await?;
        find_token(&r.b).ok_or_else(|| "changed".into())
    }
}

fn body(text: &str) -> Result<serde_json::Value, String> {
    let mut v: serde_json::Value = serde_json::from_str(text).map_err(|_| "changed".to_string())?;
    if v["error"].as_bool() != Some(false) {
        return Err("refused".into());
    }
    Ok(v["body"].take())
}

fn find_uid(html: &str) -> Option<String> {
    for p in [r#"user_id['"]?\s*[:,]\s*['"](\d+)['"]"#, r#"pixiv\.user\.id\s*=\s*"(\d+)""#, r#"userData\\*":\s*\{\\*"id\\*":\\*"(\d+)"#] {
        if let Some(c) = regex::Regex::new(p).unwrap().captures(html) {
            return Some(c[1].to_string());
        }
    }
    None
}

fn find_premium(html: &str) -> bool {
    regex::Regex::new(r#"(?:userData|"self|user\s*:)[^<]{0,1500}?premium\\*["']?\s*:\s*(true|false)"#).unwrap().captures(html).is_some_and(|c| &c[1] == "true")
}

fn find_token(html: &str) -> Option<String> {
    let re = regex::Regex::new(r#"token\\*"?\s*[:=]\s*\\*"([0-9a-f]{32})"#).unwrap();
    re.captures(html).map(|c| c[1].to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reads_ids_and_tokens() {
        let t = "83332ba3da54d99b56e925728c295b28";
        assert_eq!(find_uid("x={user_id:'123',a:1}").as_deref(), Some("123"));
        assert_eq!(find_uid("push('user_id', \"42\")").as_deref(), Some("42"));
        assert_eq!(find_uid("user_id:''"), None);
        assert_eq!(find_token(&format!(r#"\"token\":\"{t}\","#)).as_deref(), Some(t));
        assert_eq!(find_token(&format!(r#"pixiv.context.token = "{t}";"#)).as_deref(), Some(t));
        assert_eq!(find_token(r#""token":"""#), None);
    }
    #[test]
    fn knows_a_paying_member() {
        assert!(find_premium(r#"\"userData\":{\"self\":{\"id\":\"1\",\"premium\":true,"#));
        assert!(!find_premium(r#"\"userData\":{\"self\":{\"id\":\"1\",\"premium\":false},\"x\":{\"premium\":true}"#));
        assert!(!find_premium("nothing"));
    }
    #[test]
    fn a_stop_ends_and_survives_a_moved_clock() {
        assert!(stopped(1600, 1000) && stopped(1001, 1000));
        assert!(!stopped(1000, 1000) && !stopped(1601, 1000));
    }
    #[test]
    fn rejects_error_bodies() {
        assert!(body(r#"{"error":true,"message":"x","body":[]}"#).is_err());
        assert!(body("<html>").is_err());
        assert_eq!(body(r#"{"error":false,"body":{"a":1}}"#).unwrap()["a"], 1);
    }
}
