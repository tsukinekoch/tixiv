package dev.tsukineko.tixiv

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class OpenArgs {
  lateinit var url: String
  lateinit var notes: Channel
}

@InvokeArg
class UrlArgs {
  lateinit var url: String
}

@InvokeArg
class EvalArgs {
  lateinit var js: String
}

@InvokeArg
class ShowArgs {
  var on: Boolean = false
}

/** The signed-in pixiv page. It lies over the app while signing in and is invisible otherwise. See src/page.rs. */
@TauriPlugin
class PixivPage(private val activity: Activity) : Plugin(activity) {
  private var page: WebView? = null
  private var notes: Channel? = null

  /** Goes back inside the page first, then out of it. */
  private val back = object : OnBackPressedCallback(false) {
    override fun handleOnBackPressed() {
      val p = page ?: return
      if (p.canGoBack()) {
        p.goBack()
      } else {
        show(false)
        notes?.send(JSObject())
      }
    }
  }

  private var app: WebView? = null

  /** Back inside the app itself: its own page decides what that means. Off when nothing is left, so that Android leaves the app. */
  private val inner = object : OnBackPressedCallback(false) {
    override fun handleOnBackPressed() {
      app?.evaluateJavascript("dispatchEvent(new Event('phoneback'))", null)
    }
  }

  override fun load(webView: WebView) {
    super.load(webView)
    app = webView
  }

  @Command
  fun hold(invoke: Invoke) {
    val on = invoke.parseArgs(ShowArgs::class.java).on
    activity.runOnUiThread {
      if (on) front(inner)
      inner.isEnabled = on
      // The sign-in page lies on top and is asked first.
      if (back.isEnabled) front(back)
      invoke.resolve()
    }
  }

  /** The app's own web view adds its handler late, and the one added last is asked first. */
  private fun front(c: OnBackPressedCallback) {
    c.remove()
    (activity as ComponentActivity).onBackPressedDispatcher.addCallback(c)
  }

  @SuppressLint("SetJavaScriptEnabled")
  @Command
  fun open(invoke: Invoke) {
    val args = invoke.parseArgs(OpenArgs::class.java)
    activity.runOnUiThread {
      notes = args.notes
      val p = WebView(activity)
      p.settings.javaScriptEnabled = true
      p.settings.domStorageEnabled = true
      p.settings.allowFileAccess = false
      p.settings.allowContentAccess = false
      p.webChromeClient = WebChromeClient()
      p.webViewClient = object : WebViewClient() {
        // Links that belong to other apps stay unopened.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
          request.url.scheme != "https" && request.url.scheme != "http"

        override fun onPageFinished(view: WebView, url: String) {
          // Being signed in must survive the app being closed right after.
          CookieManager.getInstance().flush()
          notes?.send(JSObject().put("url", url) as JSObject)
        }
      }
      p.visibility = View.INVISIBLE
      attach(p)
      page = p
      p.loadUrl(args.url)
      invoke.resolve()
    }
  }

  @Command
  fun eval(invoke: Invoke) {
    val js = invoke.parseArgs(EvalArgs::class.java).js
    withPage(invoke) { p -> p.evaluateJavascript(js) { v -> invoke.resolve(JSObject().put("value", v) as JSObject) } }
  }

  @Command
  fun go(invoke: Invoke) {
    val url = invoke.parseArgs(UrlArgs::class.java).url
    withPage(invoke) { p ->
      p.loadUrl(url)
      invoke.resolve()
    }
  }

  @Command
  fun show(invoke: Invoke) {
    val on = invoke.parseArgs(ShowArgs::class.java).on
    withPage(invoke) {
      show(on)
      invoke.resolve()
    }
  }

  /** Hands an address to the browser, or to the pixiv app if the user has it. */
  @Command
  fun openOut(invoke: Invoke) {
    val url = invoke.parseArgs(UrlArgs::class.java).url
    activity.runOnUiThread {
      try {
        activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        invoke.resolve()
      } catch (e: ActivityNotFoundException) {
        invoke.reject("net")
      }
    }
  }

  private fun withPage(invoke: Invoke, f: (WebView) -> Unit) = activity.runOnUiThread {
    val p = page
    if (p == null) invoke.reject("net") else f(p)
  }

  /** The app's own web view arrives after this page and takes the whole screen, which drops everything that was there. */
  private fun attach(p: WebView) {
    val screen = activity.findViewById<ViewGroup>(android.R.id.content)
    if (p.parent === screen) return
    (p.parent as? ViewGroup)?.removeView(p)
    screen.addView(p, ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
  }

  private fun show(on: Boolean) {
    val p = page ?: return
    if (on) {
      attach(p)
      p.clearHistory()
      front(back)
      p.bringToFront()
      p.requestFocus()
    }
    back.isEnabled = on
    p.visibility = if (on) View.VISIBLE else View.INVISIBLE
  }
}
