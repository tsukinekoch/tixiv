//! The hidden, signed-in pixiv page. On a PC it is a window of its own. On Android, where a window
//! cannot be hidden, it is a second web view that lies over the screen only while signing in.
//! Either way the page itself gets no access to the app.
pub use os::*;

#[cfg(desktop)]
mod os {
    use crate::pipe;
    use std::time::Duration;
    use tauri::webview::PageLoadEvent;
    use tauri::{AppHandle, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
    use tokio::sync::oneshot;

    const LABEL: &str = "pixiv";

    fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
        if let Some(w) = app.get_webview_window(LABEL) {
            return Ok(w);
        }
        let h = app.clone();
        let w = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External(pipe::quiet_url()))
            .title("pixivにログイン")
            .inner_size(520.0, 760.0)
            .visible(false)
            .on_page_load(move |_, p| {
                if p.event() == PageLoadEvent::Finished {
                    pipe::loaded(&h, p.url());
                }
            })
            .build()
            .map_err(|e| e.to_string())?;
        let (h, w2) = (app.clone(), w.clone());
        w.on_window_event(move |e| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                api.prevent_close();
                let _ = w2.hide();
                pipe::closed(&h);
            }
        });
        Ok(w)
    }

    /// Runs a script in the page and returns its value as JSON.
    pub async fn eval(app: &AppHandle, js: String) -> Result<String, String> {
        let (tx, rx) = oneshot::channel();
        let tx = std::sync::Mutex::new(Some(tx));
        window(app)?
            .eval_with_callback(js, move |v| {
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

    pub async fn go(app: &AppHandle, url: Url) -> Result<(), String> {
        window(app)?.navigate(url).map_err(|e| e.to_string())
    }

    pub async fn show(app: &AppHandle, on: bool) -> Result<(), String> {
        let w = window(app)?;
        if on {
            w.show().map_err(|e| e.to_string())?;
            let _ = w.set_focus();
            return Ok(());
        }
        w.hide().map_err(|e| e.to_string())
    }

    pub async fn hold(_: &AppHandle, _: bool) -> Result<(), String> {
        Ok(())
    }

    /// Opens an address in the user's own browser.
    pub async fn open_out(_: &AppHandle, url: &str) -> Result<(), String> {
        open::that_detached(url).map_err(|e| e.to_string())
    }
}

#[cfg(mobile)]
mod os {
    use crate::pipe;
    use serde::Deserialize;
    use serde_json::{json, Value};
    use std::time::Duration;
    use tauri::ipc::{Channel, InvokeResponseBody};
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
    use tauri::{AppHandle, Manager, Url, Wry};

    struct Page(PluginHandle<Wry>);

    #[derive(Deserialize)]
    struct Note {
        /// The address that finished loading, or nothing when the user went back out of the page.
        url: Option<Url>,
    }

    /// The Kotlin half is PixivPage.kt.
    pub fn plugin() -> TauriPlugin<Wry> {
        Builder::new("pixiv-page")
            .setup(|app, api| {
                let page = api.register_android_plugin("dev.tsukineko.tixiv", "PixivPage")?;
                let h = app.clone();
                let notes = Channel::<Value>::new(move |b| {
                    if let InvokeResponseBody::Json(s) = b {
                        match serde_json::from_str::<Note>(&s) {
                            Ok(Note { url: Some(u) }) => pipe::loaded(&h, &u),
                            Ok(_) => pipe::closed(&h),
                            Err(_) => {}
                        }
                    }
                    Ok(())
                });
                page.run_mobile_plugin::<Value>("open", json!({ "url": pipe::quiet_url(), "notes": notes }))?;
                app.manage(Page(page));
                Ok(())
            })
            .build()
    }

    async fn call(app: &AppHandle, what: &str, args: Value) -> Result<Value, String> {
        let p = app.state::<Page>().0.clone();
        tokio::time::timeout(Duration::from_secs(5), p.run_mobile_plugin_async::<Value>(what, args)).await.map_err(|_| "net")?.map_err(|e| e.to_string())
    }

    pub async fn eval(app: &AppHandle, js: String) -> Result<String, String> {
        Ok(call(app, "eval", json!({ "js": js })).await?["value"].as_str().ok_or("net")?.into())
    }

    pub async fn go(app: &AppHandle, url: Url) -> Result<(), String> {
        call(app, "go", json!({ "url": url })).await.map(drop)
    }

    pub async fn show(app: &AppHandle, on: bool) -> Result<(), String> {
        call(app, "show", json!({ "on": on })).await.map(drop)
    }

    pub async fn hold(app: &AppHandle, on: bool) -> Result<(), String> {
        call(app, "hold", json!({ "on": on })).await.map(drop)
    }

    pub async fn open_out(app: &AppHandle, url: &str) -> Result<(), String> {
        call(app, "openOut", json!({ "url": url })).await.map(drop)
    }
}
