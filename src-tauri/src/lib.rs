mod img;
mod page;
mod pipe;
mod store;
pub mod update;

use pipe::Pipe;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use store::Store;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

/// Space between listing requests, in milliseconds.
const GAP: u64 = 1500;
const FIRST_PAGES: u32 = 3;
const MOST_PAGES: u32 = 10;

#[derive(Default)]
struct Turn(tokio::sync::Mutex<()>);

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

#[tauri::command]
async fn load(s: State<'_, Store>) -> Result<Value, String> {
    Ok(json!({ "works": s.dump().map_err(|e| e.to_string())?, "folders": s.folders().map_err(|e| e.to_string())?, "settings": s.get("settings").and_then(|v| serde_json::from_str::<Value>(&v).ok()),
        "uid": s.get("uid"), "phone": cfg!(mobile), "premium": s.get("premium").as_deref() == Some("1"), "newest": s.newest(), "end": s.get("feed_end").is_some(), "version": env!("CARGO_PKG_VERSION") }))
}

#[tauri::command]
fn save(s: State<Store>, settings: Value) {
    s.set("settings", &settings.to_string());
}

/// The window's own frame follows the theme, and the zoom covers everything in it.
#[cfg(desktop)]
fn dress(w: &tauri::WebviewWindow, theme: &str, zoom: f64) -> tauri::Result<()> {
    w.set_theme(frame(theme))?;
    w.set_zoom(zoom.clamp(50.0, 200.0) / 100.0)
}

#[cfg(desktop)]
fn frame(theme: &str) -> Option<tauri::Theme> {
    match theme {
        "light" => Some(tauri::Theme::Light),
        "dark" | "black" => Some(tauri::Theme::Dark),
        _ => None,
    }
}

#[cfg(desktop)]
#[tauri::command]
fn look(window: tauri::WebviewWindow, theme: String, zoom: f64) -> Result<(), String> {
    dress(&window, &theme, zoom).map_err(|e| e.to_string())
}

#[cfg(mobile)]
#[tauri::command]
fn look() {}

#[tauri::command]
async fn sign_in(app: AppHandle, p: State<'_, Pipe>) -> Result<(), String> {
    p.sign_in(&app).await
}

async fn feed_page(app: &AppHandle, page: u32) -> Result<(Vec<i64>, usize), String> {
    let b = app.state::<Pipe>().get(app, &format!("/ajax/follow_latest/illust?p={page}&tag=&mode=all&lang=ja"), GAP).await?;
    let list = b["thumbnails"]["illust"].as_array().ok_or("changed")?;
    let (ids, fresh) = app.state::<Store>().put(list, store::From::Feed).map_err(|e| e.to_string())?;
    Ok((ids, fresh))
}

/// Reads the followed artists' newest works until it meets one already in the ledger.
#[tauri::command]
async fn sync_feed(app: AppHandle, s: State<'_, Store>, t: State<'_, Turn>) -> Result<usize, String> {
    let _turn = t.0.lock().await;
    let first = s.newest() == 0;
    let mut sum = 0;
    let (depth, end) = (s.get("feed_page"), s.get("feed_end"));
    for page in 1..=if first { FIRST_PAGES } else { MOST_PAGES } {
        let (ids, fresh) = feed_page(&app, page).await?;
        sum += fresh;
        if ids.is_empty() {
            s.set("feed_end", "1");
            break;
        }
        if fresh < ids.len() {
            if let Some(d) = depth {
                s.set("feed_page", &d);
            }
            if end.is_some() {
                s.set("feed_end", "1");
            }
            return Ok(sum);
        }
        // Until this joins the known part, older reading must continue from here, even after a failure.
        s.set("feed_page", &page.to_string());
        s.unset("feed_end");
    }
    Ok(sum)
}

/// Reads further back. New works push old ones to later pages, so pages with nothing new are skipped.
#[tauri::command]
async fn older(app: AppHandle, s: State<'_, Store>, t: State<'_, Turn>) -> Result<usize, String> {
    let _turn = t.0.lock().await;
    let mut page: u32 = s.get("feed_page").and_then(|v| v.parse().ok()).unwrap_or(0);
    let mut last = Vec::new();
    for _ in 0..5 {
        page += 1;
        let _ = app.emit("older", page);
        let (ids, fresh) = feed_page(&app, page).await?;
        // The same page again also means that pixiv goes no further back.
        if ids.is_empty() || ids == last {
            s.set("feed_end", "1");
            return Ok(0);
        }
        s.set("feed_page", &page.to_string());
        if fresh > 0 {
            return Ok(fresh);
        }
        last = ids;
    }
    Ok(0)
}

/// Reads bookmarks. A complete pass runs the first time, and when the count no longer matches (at most once a day).
#[tauri::command]
async fn sync_marks(app: AppHandle, s: State<'_, Store>, t: State<'_, Turn>) -> Result<(), String> {
    let _turn = t.0.lock().await;
    let uid = match s.get("uid") {
        Some(u) => u,
        None => {
            let me = app.state::<Pipe>().me(&app).await?;
            s.set_user(&me.uid);
            me.uid
        }
    };
    // Whether the owner is a paying member is looked at once a day.
    if s.get("premium_at").and_then(|v| v.parse::<u64>().ok()).is_none_or(|t| now().abs_diff(t) > 86400) {
        let _ = app.state::<Pipe>().me(&app).await;
    }
    let mut full = s.get("marks_done").is_none();
    loop {
        let mut off = false;
        for hidden in [false, true] {
            let (mut seen, mut offset, mut total) = (HashSet::new(), 0, i64::MAX);
            while (offset as i64) < total {
                let path = format!("/ajax/user/{uid}/illusts/bookmarks?tag=&offset={offset}&limit=100&rest={}&lang=ja", if hidden { "hide" } else { "show" });
                let b = app.state::<Pipe>().get(&app, &path, GAP).await?;
                let list = b["works"].as_array().ok_or("changed")?;
                total = b["total"].as_i64().unwrap_or(0);
                let (ids, fresh) = s.put_marks(list, hidden).map_err(|e| e.to_string())?;
                let n = ids.len();
                seen.extend(ids);
                offset += 100;
                if full {
                    let _ = app.emit("marks", json!({ "done": (offset as i64).min(total), "total": total }));
                }
                if list.is_empty() || (!full && fresh < n) {
                    break;
                }
            }
            if full && (offset as i64) >= total {
                s.keep_marks(hidden, &seen).map_err(|e| e.to_string())?;
            }
            off |= s.mark_count(hidden) != total;
        }
        if full {
            s.set("marks_done", "1");
            s.set("marks_full_at", &now().to_string());
            return Ok(());
        }
        let last: u64 = s.get("marks_full_at").and_then(|v| v.parse().ok()).unwrap_or(0);
        if !off || now().saturating_sub(last) < 86400 {
            return Ok(());
        }
        full = true;
    }
}

/// One press, one bookmark on pixiv, private if `hidden`. Nothing in the app calls this on its own.
#[tauri::command]
async fn mark(app: AppHandle, s: State<'_, Store>, p: State<'_, Pipe>, id: i64, on: bool, hidden: bool) -> Result<Option<i64>, String> {
    let token = p.token(&app).await?;
    if on {
        let data = json!({ "illust_id": id.to_string(), "restrict": hidden as i32, "comment": "", "tags": [] }).to_string();
        let b = p.post(&app, "/ajax/illusts/bookmarks/add", "application/json; charset=utf-8", &token, &data).await?;
        let bid = store::id(&b["last_bookmark_id"]).ok_or("changed")?;
        s.mark(id, Some(bid), hidden);
        return Ok(Some(bid));
    }
    if let Some(bid) = s.bid(id) {
        p.post(&app, "/ajax/illusts/bookmarks/delete", "application/x-www-form-urlencoded; charset=utf-8", &token, &format!("bookmark_id={bid}")).await?;
        s.mark(id, None, false);
    }
    Ok(None)
}

#[tauri::command]
fn star(s: State<Store>, id: i64, n: i64) {
    s.star(id, n)
}

#[tauri::command]
fn shelve(s: State<Store>, ids: Vec<i64>, by_hand: bool, folder: Option<i64>) -> Result<(), String> {
    s.shelve(&ids, by_hand, folder).map_err(|e| e.to_string())
}

#[tauri::command]
fn folder(s: State<Store>, id: Option<i64>, parent: i64, name: String) -> Result<Option<i64>, String> {
    s.folder(id, parent, &name).map_err(|e| e.to_string())
}

#[tauri::command]
fn drop_folder(s: State<Store>, id: i64) -> Result<(), String> {
    s.drop_folder(id).map_err(|e| e.to_string())
}

#[tauri::command]
fn unshelve(s: State<Store>, ids: Vec<i64>) -> Result<(), String> {
    s.unshelve(&ids).map_err(|e| e.to_string())
}

#[tauri::command]
fn undo_shelve(s: State<Store>, ids: Vec<i64>) -> Result<(), String> {
    s.undo_shelve(&ids).map_err(|e| e.to_string())
}

/// The pictures of one work, asked for only when it is opened.
#[tauri::command]
async fn pages(app: AppHandle, p: State<'_, Pipe>, id: i64) -> Result<Value, String> {
    let b = p.get(&app, &format!("/ajax/illust/{id}/pages?lang=ja"), 400).await?;
    let l = b.as_array().ok_or("changed")?;
    Ok(l.iter().map(|x| json!({ "url": x["urls"]["regular"], "w": x["width"], "h": x["height"] })).collect())
}

/// What the artist wrote under a work, as pixiv's HTML. The page turns it into plain text and links.
#[tauri::command]
async fn about(app: AppHandle, p: State<'_, Pipe>, id: i64) -> Result<Value, String> {
    let b = p.get(&app, &format!("/ajax/illust/{id}?lang=ja"), 400).await?;
    Ok(b["description"].clone())
}

/// The artist's own picture.
#[tauri::command]
async fn face(app: AppHandle, p: State<'_, Pipe>, uid: i64) -> Result<Value, String> {
    let b = p.get(&app, &format!("/ajax/user/{uid}?full=0&lang=ja"), 400).await?;
    Ok(b["imageBig"].as_str().or(b["image"].as_str()).into())
}

/// A link in a caption, for the owner's own browser. Nothing but web addresses gets through.
#[tauri::command]
async fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    let u = tauri::Url::parse(&url).map_err(|_| "refused")?;
    if !matches!(u.scheme(), "https" | "http") {
        return Err("refused".into());
    }
    page::open_out(&app, u.as_str()).await
}

/// One page of pixiv's own search.
#[tauri::command]
async fn search(app: AppHandle, s: State<'_, Store>, p: State<'_, Pipe>, word: String, target: String, order: String, mode: String, no_ai: bool, page: u32) -> Result<Value, String> {
    if !matches!(target.as_str(), "s_tag" | "s_tag_full" | "s_tc" | "s_tag_tc") || !matches!(mode.as_str(), "all" | "safe" | "r18") {
        return Err("refused".into());
    }
    let order = match order.as_str() {
        "old" => "&order=date",
        "hot" => "&order=popular_d",
        _ => "",
    };
    let w = percent_encoding::utf8_percent_encode(&word, percent_encoding::NON_ALPHANUMERIC);
    let path = format!("/ajax/search/artworks/{w}?q={w}&p={page}&s_mode={target}&mode={mode}{order}{}&lang=ja", if no_ai { "&ai_type=1" } else { "" });
    let b = p.get(&app, &path, GAP).await?;
    let list = b["illustManga"]["data"].as_array().ok_or("changed")?;
    let (ids, _) = s.put(list, store::From::Search).map_err(|e| e.to_string())?;
    // pixiv adds a few popular works to the first page for everyone.
    let best: Vec<Value> = ["recent", "permanent"].iter().filter_map(|k| b["popular"][*k].as_array()).flatten().cloned().collect();
    let (mut top, _) = s.put(&best, store::From::Search).map_err(|e| e.to_string())?;
    let mut once = HashSet::new();
    top.retain(|i| once.insert(*i));
    let all: Vec<i64> = ids.iter().copied().chain(top.iter().copied().filter(|i| !ids.contains(i))).collect();
    Ok(json!({ "works": s.some(&all).map_err(|e| e.to_string())?, "ids": ids, "top": top, "total": b["illustManga"]["total"].as_i64().unwrap_or(0) }))
}

/// Users by name. Only pixiv's page for phones offers this as data; it gives ten at a time.
#[tauri::command]
async fn people(app: AppHandle, p: State<'_, Pipe>, word: String, page: u32) -> Result<Value, String> {
    let w = percent_encoding::utf8_percent_encode(&word, percent_encoding::NON_ALPHANUMERIC);
    let b = p.get(&app, &format!("/touch/ajax/search/users?nick={w}&s_mode=s_usr&p={page}&lang=ja"), GAP).await?;
    Ok(b["users"].as_array().ok_or("changed")?.iter()
        .filter_map(|u| Some(json!({ "id": store::id(&u["user_id"])?, "n": u["user_name"].as_str()?, "face": u["profile_img"]["main"].as_str() }))).collect())
}

/// Every illustration and manga of one artist, newest first, as numbers only.
#[tauri::command]
async fn works_of(app: AppHandle, p: State<'_, Pipe>, uid: i64) -> Result<Vec<i64>, String> {
    let b = p.get(&app, &format!("/ajax/user/{uid}/profile/all?lang=ja"), GAP).await?;
    if b.get("illusts").is_none() {
        return Err("changed".into());
    }
    // An artist without any has an empty list there instead of a map.
    let mut ids: Vec<i64> = ["illusts", "manga"].iter().filter_map(|k| b[*k].as_object()).flat_map(|m| m.keys().filter_map(|k| k.parse().ok())).collect();
    ids.sort_unstable_by(|a, b| b.cmp(a));
    ids.dedup();
    Ok(ids)
}

/// A page of them in full.
#[tauri::command]
async fn artist(app: AppHandle, s: State<'_, Store>, p: State<'_, Pipe>, uid: i64, ids: Vec<i64>) -> Result<Value, String> {
    let q: String = ids.iter().take(48).map(|i| format!("ids%5B%5D={i}&")).collect();
    let b = p.get(&app, &format!("/ajax/user/{uid}/profile/illusts?{q}work_category=illustManga&is_first_page=0&lang=ja"), GAP).await?;
    let list: Vec<Value> = b["works"].as_object().ok_or("changed")?.values().cloned().collect();
    let (mut ids, _) = s.put(&list, store::From::Search).map_err(|e| e.to_string())?;
    ids.sort_unstable_by(|a, b| b.cmp(a));
    Ok(json!({ "works": s.some(&ids).map_err(|e| e.to_string())?, "ids": ids }))
}

/// Frames of an animated work. Its archive is on disk before this returns, so frames come up at once.
#[tauri::command]
async fn ugoira(app: AppHandle, p: State<'_, Pipe>, pics: State<'_, Arc<img::Pictures>>, id: i64) -> Result<Value, String> {
    let b = p.get(&app, &format!("/ajax/illust/{id}/ugoira_meta?lang=ja"), 400).await?;
    let src = b["src"].as_str().ok_or("changed")?.to_string();
    let frames: Vec<Value> = b["frames"].as_array().ok_or("changed")?.iter()
        .filter_map(|f| Some(json!({ "url": format!("{src}!{}", f["file"].as_str()?), "ms": f["delay"].as_u64()?.max(10) }))).collect();
    let pics = pics.inner().clone();
    tauri::async_runtime::spawn_blocking(move || pics.get(&src)).await.map_err(|e| e.to_string())?.map_err(|_| "net")?;
    Ok(json!(frames))
}

#[tauri::command]
async fn open_web(app: AppHandle, id: i64) -> Result<(), String> {
    page::open_out(&app, &format!("https://www.pixiv.net/artworks/{id}")).await
}

/// Asked for once the screen is up.
#[cfg(desktop)]
#[tauri::command]
async fn newer() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| {
        // Only once: later checks must not touch files that an update is writing.
        static ONCE: std::sync::Once = std::sync::Once::new();
        ONCE.call_once(update::clean);
        update::newer()
    }).await.ok().flatten()
}

/// Swaps the exe and starts the new one. Runs only on a press.
#[cfg(desktop)]
#[tauri::command]
async fn update(app: AppHandle, version: String) -> Result<(), String> {
    let h = app.clone();
    tauri::async_runtime::spawn_blocking(move || update::install(&version, |done, all| {
        let _ = h.emit("update", (done * 100).checked_div(all).unwrap_or(0));
    })).await.map_err(|e| e.to_string())??;
    app.exit(0);
    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
async fn newer() -> Option<String> {
    tauri::async_runtime::spawn_blocking(update::newer).await.ok().flatten()
}

/// An Android app cannot swap itself: the browser fetches the package and Android installs it over this one.
#[cfg(mobile)]
#[tauri::command]
async fn update(app: AppHandle, version: String) -> Result<(), String> {
    page::open_out(&app, &update::package(&version).ok_or("net")?).await
}

/// Whether the phone's back button belongs to the app's own pages right now.
#[tauri::command]
async fn hold_back(app: AppHandle, on: bool) -> Result<(), String> {
    page::hold(&app, on).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let b = tauri::Builder::default();
    #[cfg(mobile)]
    let b = b.plugin(page::plugin());
    b
        .manage(Pipe::default())
        .manage(Turn::default())
        .register_asynchronous_uri_scheme_protocol("pximg", |ctx, req, done| {
            let pics = ctx.app_handle().state::<Arc<img::Pictures>>().inner().clone();
            let u = percent_encoding::percent_decode_str(req.uri().path().trim_start_matches('/')).decode_utf8_lossy().into_owned();
            std::thread::spawn(move || {
                let r = tauri::http::Response::builder();
                done.respond(match pics.get(&u) {
                    Ok((b, k)) => r.header("Content-Type", k).header("Cache-Control", "max-age=86400").body(b).unwrap(),
                    Err(s) => r.status(s).body(vec![]).unwrap(),
                })
            });
        })
        .invoke_handler(tauri::generate_handler![load, save, look, sign_in, sync_feed, older, sync_marks, mark, star, shelve, unshelve, undo_shelve, folder, drop_folder, pages, search, ugoira, people, works_of, artist, about, face, open_web, open_link, newer, update, hold_back])
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            app.manage(Store::open(&dir.join("ledger.db"))?);
            let pics = Arc::new(img::Pictures::new(dir.join("pictures")));
            app.manage(pics.clone());
            std::thread::spawn(move || pics.tidy());
            let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::default());
            #[cfg(mobile)]
            w.build()?;
            #[cfg(desktop)]
            let theme = app.state::<Store>().get("settings").and_then(|v| serde_json::from_str::<Value>(&v).ok()).and_then(|v| v["look"]["theme"].as_str().map(String::from)).unwrap_or_default();
            // A dark choice starts dark, without a white flash before the page is there.
            #[cfg(desktop)]
            let w = if frame(&theme) == Some(tauri::Theme::Dark) { w.background_color(tauri::window::Color(32, 34, 37, 255)) } else { w };
            #[cfg(desktop)]
            w.title("Tixiv")
                .theme(frame(&theme))
                .inner_size(1280.0, 820.0)
                .min_inner_size(520.0, 420.0)
                // Lets the page receive its own drags on Windows.
                .disable_drag_drop_handler()
                .build()?
                .on_window_event({
                    let h = app.handle().clone();
                    // The hidden pixiv window must not keep the app running.
                    move |e| if let tauri::WindowEvent::Destroyed = e { h.exit(0) }
                });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("start");
}
