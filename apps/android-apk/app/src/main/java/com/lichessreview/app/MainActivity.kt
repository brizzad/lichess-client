package com.lichessreview.app

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.*
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

class MainActivity : AppCompatActivity() {

    private lateinit var lichessWebView: WebView
    private lateinit var reviewContainer: LinearLayout
    private lateinit var reviewWebView: WebView
    private lateinit var overlayTitleView: TextView
    private lateinit var assetLoader: WebViewAssetLoader
    private var fileChooserCallback: ValueCallback<Array<Uri>>? = null

    private val pluginFilePickerLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val cb = fileChooserCallback
            fileChooserCallback = null
            if (cb == null) return@registerForActivityResult
            val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
            if (uris != null && uris.isNotEmpty()) {
                cb.onReceiveValue(uris)
            } else if (result.resultCode == RESULT_OK && result.data?.data != null) {
                cb.onReceiveValue(arrayOf(result.data!!.data!!))
            } else {
                cb.onReceiveValue(null)
            }
        }

    companion object {
        private const val LICHESS_HOME = "https://lichess.org"
        private const val REVIEW_ORIGIN = "https://appassets.androidplatform.net/assets/review/review.html"
        private const val CLIENT_ORIGIN = "https://appassets.androidplatform.net/assets/review/plugins.html"
        private const val GITHUB_LATEST_RELEASE_API =
            "https://api.github.com/repos/brizzad/lichess-client/releases/latest"
        private const val PLUGIN_REVOCATIONS_URL =
            "https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/revoked.json"
        private const val TRUSTED_APK_DOWNLOAD_PREFIX =
            "https://github.com/brizzad/lichess-client/releases/download/"
        private val NON_GAME_SEGMENTS = setOf(
            "game", "export", "analysis", "white", "black", "login", "signup",
            "inbox", "learn", "practice", "study", "training", "tv", "watch",
            "tournament", "swiss", "simul", "broadcast", "player", "team",
            "forum", "blog", "editor", "paste", "account", "preferences", "api"
        )
        private val GAME_ID_REGEX = Regex("^[a-zA-Z0-9]{8,12}$")

        private const val INJECT_LICHESS_BUTTON_JS = """
            (function() {
              if (window.__lichessReviewAndroidInjected) return;
              window.__lichessReviewAndroidInjected = true;
              var BUTTON_ID = 'lichessreview-apk-btn';
              var DASHER_CLIENT_BTN_ID = 'lichessclient-dasher-btn';
              function syncDasherClientBtn() {
                var links = document.querySelector('#dasher_app .links');
                if (!links) return;
                var prefs = links.querySelector('a[href="/account/profile"]') ||
                  links.querySelector('a[href^="/account/preferences"]');
                if (!prefs) return;
                var existing = document.getElementById(DASHER_CLIENT_BTN_ID);
                if (existing) {
                  if (existing.previousElementSibling !== prefs) {
                    prefs.insertAdjacentElement('afterend', existing);
                  }
                  return;
                }
                var cbtn = document.createElement('button');
                cbtn.id = DASHER_CLIENT_BTN_ID;
                cbtn.type = 'button';
                cbtn.className = 'text';
                cbtn.setAttribute('data-icon', '\ue05b');
                cbtn.textContent = 'Lichess Client';
                cbtn.addEventListener('click', function(ev) {
                  ev.preventDefault();
                  ev.stopPropagation();
                  if (window.LichessReviewBridge && window.LichessReviewBridge.openClient) {
                    window.LichessReviewBridge.openClient();
                  }
                });
                prefs.insertAdjacentElement('afterend', cbtn);
              }
              var NON_GAME = {
                game:1,export:1,analysis:1,white:1,black:1,login:1,signup:1,
                inbox:1,learn:1,practice:1,study:1,training:1,tv:1,watch:1,
                tournament:1,swiss:1,simul:1,broadcast:1,player:1,team:1,
                forum:1,blog:1,editor:1,paste:1,account:1,preferences:1,api:1
              };
              function extractGameId(href) {
                try {
                  var u = new URL(href);
                  var segs = u.pathname.split('/').filter(Boolean);
                  for (var i = 0; i < segs.length; i++) {
                    var s = segs[i];
                    if (s.charAt(0) === '@') return null;
                    if (NON_GAME[s.toLowerCase()]) continue;
                    if (/^[a-zA-Z0-9]{8,12}$/.test(s)) return s.slice(0, 8);
                  }
                } catch(e) {}
                return null;
              }
              function isLive() {
                return Boolean(
                  document.querySelector('.rclock.running') ||
                  document.querySelector('.ricons .resign, .ricons .draw-yes, .ricons .abort')
                );
              }
              function isFinished() {
                if (isLive()) return false;
                var rw = document.querySelector('.result-wrap, .rcontrols .status');
                if (rw && rw.textContent && rw.textContent.trim().length > 0) return true;
                if (document.querySelector('.follow-up, .rematch, .rclock.outoftime')) return true;
                if (document.querySelector('.analyse__tools, .analyse__underboard, .game__meta__infos')) return true;
                if (document.querySelector('a.fbt.analysis, a[href*="/analysis"]')) return true;
                return false;
              }
              var lastUrl = '';
              function syncBtn() {
                if (!document.body) return;
                if (window.location.href !== lastUrl) {
                  lastUrl = window.location.href;
                  var prev = document.getElementById(BUTTON_ID);
                  if (prev) prev.remove();
                }
                var id = extractGameId(window.location.href);
                if (!id || !isFinished()) {
                  var ex = document.getElementById(BUTTON_ID);
                  if (ex) ex.remove();
                  return;
                }
                var followUp = document.querySelector('.follow-up');
                var existingBtn = document.getElementById(BUTTON_ID);
                if (existingBtn) {
                  if (followUp && existingBtn.parentElement !== followUp) {
                    existingBtn.remove();
                  } else {
                    return;
                  }
                }
                var btn = document.createElement('button');
                btn.id = BUTTON_ID;
                btn.type = 'button';
                btn.textContent = 'Game Review';
                btn.addEventListener('click', function(ev) {
                  ev.preventDefault();
                  ev.stopPropagation();
                  if (window.LichessReviewBridge && window.LichessReviewBridge.openReview) {
                    window.LichessReviewBridge.openReview(id);
                  }
                });
                if (followUp) {
                  btn.className = 'fbt';
                  followUp.appendChild(btn);
                } else {
                  btn.className = 'button';
                  btn.style.cssText =
                    'position:fixed;right:14px;bottom:16px;z-index:2147483647;padding:9px 15px;' +
                    'border:1px solid var(--c-border, #403d39);border-radius:3px;' +
                    'background:var(--c-bg-box, #262421);color:var(--c-font-clear, #d8d4ce);' +
                    'font-weight:600;font-size:13px;letter-spacing:0.03em;text-transform:uppercase;' +
                    'box-shadow:0 2px 10px rgba(0,0,0,0.4);font-family:"Noto Sans",system-ui,sans-serif;';
                  document.body.appendChild(btn);
                }
              }
              var t = null;
              function sched() {
                syncDasherClientBtn();
                if (t !== null) return;
                t = setTimeout(function() { t = null; syncBtn(); syncDasherClientBtn(); }, 250);
              }
              new MutationObserver(sched).observe(document.documentElement, { childList: true, subtree: true });
              window.addEventListener('popstate', function() { syncBtn(); syncDasherClientBtn(); });
              syncBtn();
              syncDasherClientBtn();
            })();
        """
    }

    inner class LichessBridge {
        @JavascriptInterface
        fun openReview(gameId: String) {
            runOnUiThread {
                openBuiltInReview(gameId)
            }
        }

        @JavascriptInterface
        fun openClient() {
            runOnUiThread {
                openBuiltInClient()
            }
        }
    }

    inner class AndroidPluginsBridge {
        @JavascriptInterface
        fun syncActiveInjections(payloadJson: String) {
            getSharedPreferences("lichess_client_plugins", MODE_PRIVATE)
                .edit()
                .putString("active_injections_json", payloadJson)
                .apply()
            runOnUiThread {
                applyAndroidPluginInjections(lichessWebView)
            }
        }

        @JavascriptInterface
        fun syncActiveThemeCss(lichessCss: String, clientGuiCss: String) {
            getSharedPreferences("lichess_client_themes", MODE_PRIVATE)
                .edit()
                .putString("lichess_css", lichessCss)
                .putString("client_css", clientGuiCss)
                .apply()
            runOnUiThread {
                applyAndroidThemeCss(lichessWebView, false)
                applyAndroidThemeCss(reviewWebView, true)
            }
        }
    }

    private fun applyAndroidThemeCss(webView: WebView?, isClientGui: Boolean) {
        val wv = webView ?: return
        val prefs = getSharedPreferences("lichess_client_themes", MODE_PRIVATE)
        val css = prefs.getString(if (isClientGui) "client_css" else "lichess_css", "") ?: ""
        val quoted = JSONObject.quote(css)
        val js = """
            (function() {
              try {
                var css = $quoted;
                var id = 'lichessclient-theme-style';
                var el = document.getElementById(id);
                if (!css || !css.trim()) {
                  if (el) el.remove();
                  return;
                }
                if (!el) {
                  el = document.createElement('style');
                  el.id = id;
                  (document.head || document.documentElement).appendChild(el);
                }
                el.textContent = css;
              } catch (e) {}
            })();
        """.trimIndent()
        wv.evaluateJavascript(js, null)
    }

    private fun applyAndroidPluginInjections(webView: WebView?) {
        val wv = webView ?: return
        val prefs = getSharedPreferences("lichess_client_plugins", MODE_PRIVATE)
        // Re-serialise both payloads so only well-formed JSON is ever spliced into the script.
        val items = try {
            JSONArray(prefs.getString("active_injections_json", "[]") ?: "[]").toString()
        } catch (e: Exception) {
            "[]"
        }
        val revoked = try {
            JSONObject(prefs.getString("revoked_json", "{}") ?: "{}").optJSONArray("revoked")?.toString() ?: "[]"
        } catch (e: Exception) {
            "[]"
        }
        // Plugin scripts arrive already wrapped by buildPluginInjectionScript (fair-play gate +
        // per-plugin API); the first item is the shared runtime. Revoked plugins are skipped.
        val js = """
            (function() {
              try {
                var items = $items;
                var revoked = $revoked;
                if (!Array.isArray(items)) return;
                function isRevoked(item) {
                  for (var r = 0; r < revoked.length; r++) {
                    var rv = revoked[r];
                    if (!rv || rv.id !== item.id) continue;
                    var versions = rv.versions;
                    if (!Array.isArray(versions) || versions.indexOf('*') >= 0 || versions.indexOf(item.version) >= 0) return true;
                  }
                  return false;
                }
                var activeIds = {};
                for (var i = 0; i < items.length; i++) {
                  var item = items[i];
                  if (!item || !item.id || isRevoked(item)) continue;
                  activeIds[item.id] = true;
                  var styleId = 'lc-mobile-css-' + item.id;
                  if (item.css) {
                    var st = document.getElementById(styleId);
                    if (!st) {
                      st = document.createElement('style');
                      st.id = styleId;
                      (document.head || document.documentElement).appendChild(st);
                    }
                    st.textContent = item.css;
                  }
                  if (item.script) {
                    window.__lcMobileLoaded = window.__lcMobileLoaded || {};
                    if (!window.__lcMobileLoaded[item.id]) {
                      window.__lcMobileLoaded[item.id] = true;
                      try { new Function(item.script)(); } catch (e) {}
                    }
                  }
                }
                var styles = document.querySelectorAll('style[id^="lc-mobile-css-"]');
                for (var j = 0; j < styles.length; j++) {
                  var sid = styles[j].id.slice('lc-mobile-css-'.length);
                  if (!activeIds[sid]) styles[j].remove();
                }
              } catch (e) {}
            })();
        """.trimIndent()
        wv.evaluateJavascript(js, null)
    }

    /** Downloads the moderation takedown list so revoked plugins stop running even if the Plugins screen is never opened. */
    private fun refreshPluginRevocations() {
        thread(isDaemon = true) {
            try {
                val conn = (URL(PLUGIN_REVOCATIONS_URL).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 8000
                    useCaches = false
                }
                if (conn.responseCode != 200) {
                    conn.disconnect()
                    return@thread
                }
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                conn.disconnect()
                val parsed = JSONObject(body)
                getSharedPreferences("lichess_client_plugins", MODE_PRIVATE)
                    .edit()
                    .putString("revoked_json", parsed.toString())
                    .apply()
            } catch (e: Exception) {
                // offline: keep the last saved list
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        @Suppress("DEPRECATION")
        window.statusBarColor = Color.parseColor("#161512")
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.parseColor("#161512")
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#161512"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        // Android 15 (targetSdk 35) enforces edge-to-edge by default; pad root by system bars + display cutout
        // so neither Lichess nor Game Review buttons are ever cut off by the status bar or home/back bar.
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, windowInsets ->
            val insets = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            view.setPadding(insets.left, insets.top, insets.right, insets.bottom)
            WindowInsetsCompat.CONSUMED
        }

        // 1. Full-screen Lichess WebView with persistent cookies + injected Game Review button
        lichessWebView = WebView(this).apply {
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            setBackgroundColor(Color.parseColor("#161512"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            CookieManager.getInstance().setAcceptCookie(true)
            CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
            addJavascriptInterface(LichessBridge(), "LichessReviewBridge")
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView?,
                    request: WebResourceRequest?
                ): Boolean {
                    val uri = request?.url ?: return false
                    val host = uri.host?.lowercase() ?: ""
                    val scheme = uri.scheme?.lowercase() ?: ""
                    if (scheme == "https" && (host == "lichess.org" || host.endsWith(".lichess.org"))) {
                        return false
                    }
                    if (scheme == "https" || scheme == "http") {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri))
                        } catch (_: Exception) {
                            // No browser installed
                        }
                        return true
                    }
                    return true
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (url != null && url.startsWith("https://lichess.org")) {
                        view?.evaluateJavascript(INJECT_LICHESS_BUTTON_JS, null)
                        applyAndroidPluginInjections(view)
                        applyAndroidThemeCss(view, false)
                    }
                }

                override fun onReceivedError(
                    view: WebView?,
                    request: WebResourceRequest?,
                    error: WebResourceError?
                ) {
                    super.onReceivedError(view, request, error)
                    if (request?.isForMainFrame == true) {
                        val offlineHtml = """
                            <!doctype html>
                            <html><body style="margin:0;background:#161512 linear-gradient(to bottom,#2e2a24,#161512 116px) no-repeat;color:#bababa;font-family:'Noto Sans',system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;text-align:center;">
                              <div style="max-width:340px;background:#262421;border:1px solid #383838;border-radius:3px;padding:24px;box-shadow:0 2px 6px rgba(0,0,0,0.35);">
                                <svg width="42" height="42" viewBox="0 0 50 50" fill="#e3e3e3" stroke="#e3e3e3" stroke-linejoin="round" style="margin-bottom:10px;"><path d="M38.956.5c-3.53.418-6.452.902-9.286 2.984C5.534 1.786-.692 18.533.68 29.364 3.493 50.214 31.918 55.785 41.329 41.7c-7.444 7.696-19.276 8.752-28.323 3.084S-.506 27.392 4.683 17.567C9.873 7.742 18.996 4.535 29.03 6.405c2.43-1.418 5.225-3.22 7.655-3.187l-1.694 4.86 12.752 21.37c-.439 5.654-5.459 6.112-5.459 6.112-.574-1.47-1.634-2.942-4.842-6.036-3.207-3.094-17.465-10.177-15.788-16.207-2.001 6.967 10.311 14.152 14.04 17.663 3.73 3.51 5.426 6.04 5.795 6.756 0 0 9.392-2.504 7.838-8.927L37.4 7.171z"/></svg>
                                <h2 style="margin:0 0 8px 0;color:#e3e3e3;font-weight:400;font-size:18px;">Connection Unavailable</h2>
                                <p style="color:#949494;font-size:13.5px;line-height:1.5;margin:0 0 14px 0;">Could not reach lichess.org. Check your internet connection and try again.</p>
                                <button onclick="window.location.href='https://lichess.org'" style="padding:9px 20px;border-radius:3px;border:none;background:#3692e7;color:#fff;font-weight:500;font-size:13.5px;text-transform:uppercase;letter-spacing:0.3px;">Retry</button>
                              </div>
                            </body></html>
                        """.trimIndent()
                        view?.loadDataWithBaseURL(null, offlineHtml, "text/html", "utf-8", null)
                    }
                }
            }
        }

        // 2. Built-in Game Review container (full Stockfish 19 WASM + Chessground + Lichess classic sounds)
        reviewContainer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setBackgroundColor(Color.parseColor("#161512"))
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val density = resources.displayMetrics.density
        fun dp(v: Int): Int = (v * density).toInt()

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#262421"))
            setPadding(dp(8), dp(4), dp(8), dp(4))
            minimumHeight = dp(48)
        }

        val backBtn = Button(this).apply {
            text = "← Lichess"
            textSize = 13f
            setTextColor(Color.parseColor("#bababa"))
            setBackgroundColor(Color.TRANSPARENT)
            isAllCaps = false
            minHeight = dp(36)
            minimumHeight = dp(36)
            minWidth = 0
            minimumWidth = 0
            setPadding(dp(10), dp(4), dp(10), dp(4))
            setOnClickListener { closeBuiltInReview() }
        }

        overlayTitleView = TextView(this).apply {
            text = "lichess.review"
            setTextColor(Color.parseColor("#e3e3e3"))
            textSize = 15.5f
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), 0, dp(8), 0)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        val pluginsBtn = Button(this).apply {
            text = "CLIENT"
            textSize = 12f
            setTextColor(Color.parseColor("#3692e7"))
            setBackgroundColor(Color.TRANSPARENT)
            isAllCaps = true
            minHeight = dp(36)
            minimumHeight = dp(36)
            minWidth = 0
            minimumWidth = 0
            setPadding(dp(10), dp(4), dp(10), dp(4))
            setOnClickListener {
                openBuiltInClient()
            }
        }

        val topBarDivider = View(this).apply {
            setBackgroundColor(Color.parseColor("#383838"))
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                dp(1)
            )
        }

        topBar.addView(backBtn)
        topBar.addView(overlayTitleView)
        topBar.addView(pluginsBtn)

        reviewWebView = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            setBackgroundColor(Color.parseColor("#161512"))
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            addJavascriptInterface(AndroidPluginsBridge(), "LichessClientPluginsAndroid")
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    fileChooserCallback?.onReceiveValue(null)
                    fileChooserCallback = filePathCallback
                    return try {
                        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                        }
                        pluginFilePickerLauncher.launch(intent)
                        true
                    } catch (_: Exception) {
                        fileChooserCallback = null
                        false
                    }
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    val response = assetLoader.shouldInterceptRequest(request.url) ?: return null
                    val p = request.url.path?.lowercase() ?: ""
                    when {
                        p.endsWith(".wasm") -> response.mimeType = "application/wasm"
                        p.endsWith(".js") || p.endsWith(".mjs") -> response.mimeType = "application/javascript"
                        p.endsWith(".css") -> response.mimeType = "text/css"
                        p.endsWith(".mp3") -> response.mimeType = "audio/mpeg"
                    }
                    return response
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (url != null && url.startsWith("https://appassets.androidplatform.net/")) {
                        applyAndroidThemeCss(view, true)
                    }
                }
            }
        }

        reviewContainer.addView(topBar)
        reviewContainer.addView(topBarDivider)
        reviewContainer.addView(reviewWebView)

        root.addView(lichessWebView)
        root.addView(reviewContainer)
        setContentView(root)

        lichessWebView.loadUrl(LICHESS_HOME)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (reviewContainer.visibility == View.VISIBLE) {
                    closeBuiltInReview()
                } else if (lichessWebView.canGoBack()) {
                    lichessWebView.goBack()
                } else {
                    finish()
                }
            }
        })

        handleIncomingIntent(intent)
        checkForAppUpdate()
        refreshPluginRevocations()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        val raw = when (intent.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_VIEW -> intent.dataString
            else -> null
        } ?: return

        val gameId = extractGameIdFromText(raw)
        if (gameId != null) {
            openBuiltInReview(gameId)
        }
    }

    private fun extractGameIdFromText(text: String): String? {
        val match = Regex("https?://lichess\\.org/[^\\s]+").find(text)?.value ?: text.trim()
        return try {
            val uri = Uri.parse(if (match.startsWith("http")) match else "https://lichess.org/$match")
            for (seg in uri.pathSegments) {
                if (seg.startsWith("@")) return null
                if (NON_GAME_SEGMENTS.contains(seg.lowercase())) continue
                if (GAME_ID_REGEX.matches(seg)) return seg.substring(0, 8)
            }
            null
        } catch (_: Exception) {
            null
        }
    }

    private fun openBuiltInReview(gameId: String) {
        if (!Regex("^[a-zA-Z0-9]{8}$").matches(gameId)) return
        overlayTitleView.text = "lichess.review"
        reviewContainer.visibility = View.VISIBLE
        reviewWebView.loadUrl("$REVIEW_ORIGIN?gameId=$gameId&embed=android")
    }

    private fun openBuiltInClient() {
        overlayTitleView.text = "lichess.client"
        reviewContainer.visibility = View.VISIBLE
        reviewWebView.loadUrl(CLIENT_ORIGIN)
    }

    private fun closeBuiltInReview() {
        reviewContainer.visibility = View.GONE
        // Unload review page so Stockfish WASM Web Workers stop immediately and free CPU/RAM
        reviewWebView.loadUrl("about:blank")
    }

    private fun getCurrentVersionName(): String {
        return try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, android.content.pm.PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0)
            }
            info.versionName ?: "0.0.0"
        } catch (_: Exception) {
            "0.0.0"
        }
    }

    private fun isNewerSemver(remote: String, current: String): Boolean {
        val r = remote.removePrefix("v").split(".").map { it.toIntOrNull() ?: 0 }
        val c = current.removePrefix("v").split(".").map { it.toIntOrNull() ?: 0 }
        for (i in 0 until 3) {
            val rv = r.getOrElse(i) { 0 }
            val cv = c.getOrElse(i) { 0 }
            if (rv > cv) return true
            if (rv < cv) return false
        }
        return false
    }

    private fun checkForAppUpdate() {
        val currentVersion = getCurrentVersionName()
        thread(isDaemon = true) {
            try {
                val conn = (URL(GITHUB_LATEST_RELEASE_API).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 8000
                    setRequestProperty("Accept", "application/vnd.github+json")
                    setRequestProperty("User-Agent", "LichessClient-Android/$currentVersion")
                }
                if (conn.responseCode != 200) {
                    conn.disconnect()
                    return@thread
                }
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                conn.disconnect()

                val json = JSONObject(body)
                val tagName = json.optString("tag_name", "").trim()
                if (tagName.isEmpty() || !isNewerSemver(tagName, currentVersion)) return@thread

                val assets = json.optJSONArray("assets") ?: return@thread
                var apkUrl: String? = null
                for (i in 0 until assets.length()) {
                    val asset = assets.optJSONObject(i) ?: continue
                    val name = asset.optString("name", "")
                    val url = asset.optString("browser_download_url", "")
                    if (name.endsWith(".apk", ignoreCase = true) && url.startsWith(TRUSTED_APK_DOWNLOAD_PREFIX)) {
                        apkUrl = url
                        break
                    }
                }
                if (apkUrl == null) return@thread

                val cleanVersion = tagName.removePrefix("v")
                val finalApkUrl = apkUrl
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    AlertDialog.Builder(this)
                        .setTitle("Update Available (v$cleanVersion)")
                        .setMessage("A newer version of Lichess Client is available. Download and install now?")
                        .setPositiveButton("Update Now") { _, _ ->
                            downloadAndInstallApk(finalApkUrl, cleanVersion)
                        }
                        .setNegativeButton("Later", null)
                        .show()
                }
            } catch (_: Exception) {
                // Silent failure when offline or before first GitHub release is published
            }
        }
    }

    private fun downloadAndInstallApk(apkUrl: String, version: String) {
        Toast.makeText(this, "Downloading Lichess Client v$version...", Toast.LENGTH_SHORT).show()
        thread(isDaemon = true) {
            try {
                val updatesDir = File(cacheDir, "updates").apply { mkdirs() }
                val apkFile = File(updatesDir, "LichessClient-$version.apk")
                val conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = true
                    connectTimeout = 15000
                    readTimeout = 30000
                    setRequestProperty("User-Agent", "LichessClient-Android")
                }
                if (conn.responseCode != 200) {
                    conn.disconnect()
                    throw Exception("HTTP ${conn.responseCode}")
                }
                conn.inputStream.use { input ->
                    apkFile.outputStream().use { output ->
                        input.copyTo(output)
                    }
                }
                conn.disconnect()

                val contentUri = FileProvider.getUriForFile(
                    this,
                    "$packageName.fileprovider",
                    apkFile
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(contentUri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        startActivity(installIntent)
                    }
                }
            } catch (_: Exception) {
                // Fallback: open the release APK URL in the system browser
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(apkUrl)))
                        } catch (_: Exception) {
                            Toast.makeText(this, "Could not download update.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            }
        }
    }

    override fun onDestroy() {
        if (::reviewWebView.isInitialized) {
            reviewWebView.loadUrl("about:blank")
            reviewWebView.destroy()
        }
        if (::lichessWebView.isInitialized) {
            lichessWebView.destroy()
        }
        super.onDestroy()
    }
}
