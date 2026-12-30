//! Talks to pixiv through a real, signed-in pixiv page kept in a hidden window.
//! The page is given no access to the app: results are read back by evaluating scripts from here.
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::{oneshot, Mutex};

const LABEL: &str = "pixiv";
const COOL_DOWN: Duration = Duration::from_secs(600);

#[derive(Default)]
struct Pace {
    last: Option<Instant>,
    stop_until: Option<Instant>,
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
    "https://www.pixiv.net".into()
}

fn login_url() -> String {
    if base() != "https://www.pixiv.net" {
        return format!("{}/login", base());
    }
    "https://accounts.pixiv.net/login?return_to=https%3A%2F%2Fwww.pixiv.net%2F".into()
}

/// A same-origin page without scripts, images or ads.
fn quiet_url() -> Url {
    format!("{}/robots.txt", base()).parse().unwrap()
}

fn on_site(u: &Url) -> bool {
    let b: Url = base().parse().unwrap();
    u.origin() == b.origin()
}

fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        return Ok(w);
    }
    let h = app.clone();
    let w = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(quiet_url()))
        .title("pixivにログイン")
        .inner_size(520.0, 760.0)
        .visible(false)
        .on_page_load(move |_, p| {
            if p.event() == PageLoadEvent::Finished {
                loaded(&h, p.url());
            }
        })
        .build()
        .map_err(|e| e.to_string())?;
    let (h, w2) = (app.clone(), w.clone());
    w.on_window_event(move |e| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = e {
            api.prevent_close();
            let _ = w2.hide();
            h.state::<Pipe>().signing_in.store(false, Ordering::SeqCst);
            let _ = h.emit("signin", "closed");
        }
    });
    Ok(w)
}

/// While signing in, arriving back on pixiv itself means the sign-in page is done.
fn loaded(app: &AppHandle, url: &Url) {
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
                if let Ok(w) = window(&app) {
                    let _ = w.hide();
                }
                app.state::<crate::store::Store>().set_user(&me.uid);
                let _ = app.emit("signin", "ok");
            }
            Err(e) => {
                let _ = app.emit("signin", e);
            }
        }
    });
}

async fn eval(w: &WebviewWindow, js: String) -> Result<String, String> {
    let (tx, rx) = oneshot::channel();
    let tx = std::sync::Mutex::new(Some(tx));
    w.eval_with_callback(js, move |v| {
        if let Some(t) = tx.lock().unwrap().take() {
            let _ = t.send(v);
        }
    })
    .map_err(|e| e.to_string())?;
    match tokio::time::timeout(Duration::from_secs(5), rx).await {
        Ok(Ok(v)) => Ok(v),
        _ => Err("net".into()),
    }
}

impl Pipe {
    pub fn sign_in(&self, app: &AppHandle) -> Result<(), String> {
        let w = window(app)?;
        self.signing_in.store(true, Ordering::SeqCst);
        w.navigate(login_url().parse().unwrap()).map_err(|e| e.to_string())?;
        w.show().map_err(|e| e.to_string())?;
        let _ = w.set_focus();
        Ok(())
    }

    /// Brings the hidden page back to the quiet pixiv page when it is anywhere else.
    async fn ready(&self, app: &AppHandle) -> Result<WebviewWindow, String> {
        if self.signing_in.load(Ordering::SeqCst) {
            return Err("login".into());
        }
        let w = window(app)?;
        let quiet = quiet_url();
        let probe = "document.readyState==='complete'?location.href:''".to_string();
        let end = Instant::now() + Duration::from_secs(25);
        let mut sent = false;
        while Instant::now() < end {
            if let Ok(v) = eval(&w, probe.clone()).await {
                let here: String = serde_json::from_str(&v).unwrap_or_default();
                if here == quiet.as_str() {
                    return Ok(w);
                }
                if !sent && !here.is_empty() {
                    sent = true;
                    let _ = w.navigate(quiet.clone());
                }
            }
            tokio::time::sleep(Duration::from_millis(120)).await;
        }
        Err("net".into())
    }

    /// One request at a time, never closer together than `gap`.
    async fn send(&self, app: &AppHandle, path: &str, init: &str, gap: u64) -> Result<Reply, String> {
        let mut pace = self.pace.lock().await;
        if pace.stop_until.is_some_and(|t| t > Instant::now()) {
            return Err("busy".into());
        }
        let w = self.ready(app).await?;
        if let Some(t) = pace.last {
            tokio::time::sleep(Duration::from_millis(gap).saturating_sub(t.elapsed())).await;
        }
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let path = serde_json::to_string(path).unwrap();
        let js = format!(
            "(()=>{{const b=window.__pc=window.__pc||{{}};b[{id}]=0;fetch({path},{init}).then(async r=>{{const t=await r.text();b[{id}]={{s:r.status,b:t,u:r.headers.get('x-userid')}}}}).catch(()=>{{b[{id}]={{s:-1}}}});return 1}})()"
        );
        let sent = eval(&w, js).await;
        pace.last = Some(Instant::now());
        sent?;
        let read = format!("(()=>{{const b=window.__pc;if(!b||!({id} in b))return -1;const v=b[{id}];if(v)delete b[{id}];return v}})()");
        let end = Instant::now() + Duration::from_secs(30);
        while Instant::now() < end {
            tokio::time::sleep(Duration::from_millis(60)).await;
            let v = eval(&w, read.clone()).await?;
            if v == "0" {
                continue;
            }
            let r: Reply = serde_json::from_str(&v).map_err(|_| "net".to_string())?;
            pace.last = Some(Instant::now());
            return match r.s {
                200..=299 => Ok(r),
                429 => {
                    pace.stop_until = Some(Instant::now() + COOL_DOWN);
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
    fn rejects_error_bodies() {
        assert!(body(r#"{"error":true,"message":"x","body":[]}"#).is_err());
        assert!(body("<html>").is_err());
        assert_eq!(body(r#"{"error":false,"body":{"a":1}}"#).unwrap()["a"], 1);
    }
}
