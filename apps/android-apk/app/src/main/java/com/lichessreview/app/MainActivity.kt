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
import java.security.MessageDigest
import kotlin.concurrent.thread

class MainActivity : AppCompatActivity() {

    private lateinit var lichessWebView: WebView
    private lateinit var reviewContainer: LinearLayout
    private lateinit var reviewWebView: WebView
    private lateinit var overlayTitleView: TextView
    private lateinit var rootLayout: FrameLayout
    private lateinit var reviewTopBar: LinearLayout
    private lateinit var reviewTopBarDivider: View
    private lateinit var reviewBackBtn: Button
    private lateinit var reviewClientBtn: Button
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

        /** Reports the background Lichess is showing (its <body data-theme>), and again when it changes. */
        private val REPORT_LICHESS_BG_JS = """
            (function() {
              if (window.__outpostBgReporter) { window.__outpostBgReporter(); return; }
              var last = null;
              function report() {
                try {
                  var t = (document.body && document.body.dataset.theme) || '';
                  var mode = t.indexOf('light') >= 0 ? 'light'
                    : t.indexOf('dark') >= 0 ? 'dark'
                    : t.indexOf('system') >= 0
                      ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
                      : null;
                  if (!mode || mode === last) return;
                  last = mode;
                  window.LichessReviewBridge && window.LichessReviewBridge.reportLichessBg(mode);
                } catch (e) {}
              }
              window.__outpostBgReporter = report;
              report();
              try {
                new MutationObserver(report).observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
                window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', report);
              } catch (e) {}
            })();
        """.trimIndent()
        private const val REVIEW_ORIGIN = "https://appassets.androidplatform.net/assets/review/review.html"
        private const val CLIENT_ORIGIN = "https://appassets.androidplatform.net/assets/review/plugins.html"
        private const val GITHUB_LATEST_RELEASE_API =
            "https://api.github.com/repos/brizzad/lichess-client/releases/latest"
        /** All recent releases: an update is found even when the newest release has no APK (e.g. Windows-only). */
        private const val GITHUB_RELEASES_API =
            "https://api.github.com/repos/brizzad/lichess-client/releases?per_page=30"
        private const val PLUGIN_REVOCATIONS_URL =
            "https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/revoked.json"
        private const val PLUGIN_REGISTRY_URL =
            "https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/registry.json"
        private const val APP_ASSETS_HOST = "appassets.androidplatform.net"
        private val PLUGIN_ID_REGEX = Regex("^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$")
        private const val MAX_PLUGIN_TEXT = 2 * 1024 * 1024
        private const val AVATAR_SERVICE_URL = "https://lichess-client-avatars.brizzad.workers.dev"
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
                cbtn.textContent = 'Outpost';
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
                  if (segs.length === 0) return null;
                  var first = segs[0];
                  if (first.charAt(0) === '@') return null;
                  if (first.toLowerCase() === 'game' && segs[1] && segs[1].toLowerCase() === 'export' && segs[2]) {
                    return /^[a-zA-Z0-9]{8,12}$/.test(segs[2]) ? segs[2].slice(0, 8) : null;
                  }
                  if (NON_GAME[first.toLowerCase()]) return null;
                  if (/^[a-zA-Z0-9]{8,12}$/.test(first)) return first.slice(0, 8);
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
                if (document.querySelector('.follow-up a[href*="/analysis"], .round__underboard a[href*="/analysis"], a.fbt.analysis')) return true;
                return false;
              }
              var lastUrl = '';
              var WRAP_CLASS = 'outpost-review-bar';
              function removeBtn() {
                var el = document.getElementById(BUTTON_ID);
                if (!el) return;
                var w = el.parentElement;
                if (w && w.classList.contains(WRAP_CLASS)) w.remove(); else el.remove();
              }
              function makeBtn(id) {
                var btn = document.createElement('button');
                btn.id = BUTTON_ID;
                btn.type = 'button';
                btn.className = 'button button-metal text';
                btn.setAttribute('data-icon', '');
                btn.textContent = 'Game Review';
                btn.addEventListener('click', function(ev) {
                  ev.preventDefault();
                  ev.stopPropagation();
                  if (window.LichessReviewBridge && window.LichessReviewBridge.openReview) {
                    window.LichessReviewBridge.openReview(id);
                  }
                });
                return btn;
              }
              // Same placement as packages/review-core/src/gameReviewButton.ts: directly below the board.
              function syncBtn() {
                if (!document.body) return;
                if (window.location.href !== lastUrl) {
                  lastUrl = window.location.href;
                  removeBtn();
                }
                var id = extractGameId(window.location.href);
                if (!id || !isFinished()) { removeBtn(); return; }
                var existing = document.getElementById(BUTTON_ID);
                var under = document.querySelector('.analyse__underboard') || document.querySelector('.round__underboard');
                if (under) {
                  var wrap = existing && existing.parentElement;
                  if (existing && wrap && wrap.classList.contains(WRAP_CLASS) && wrap.parentElement === under) {
                    if (under.firstElementChild !== wrap) under.insertBefore(wrap, under.firstChild);
                    return;
                  }
                  removeBtn();
                  var bar = document.createElement('div');
                  bar.className = WRAP_CLASS;
                  bar.style.cssText = 'display:flex;margin:0 0 1em;';
                  var b = makeBtn(id);
                  b.style.cssText = 'flex:1 1 auto;';
                  bar.appendChild(b);
                  under.insertBefore(bar, under.firstChild);
                  return;
                }
                var followUp = document.querySelector('.follow-up');
                if (followUp) {
                  if (existing && existing.parentElement === followUp) return;
                  removeBtn();
                  var fb = makeBtn(id);
                  fb.className = 'fbt';
                  fb.removeAttribute('data-icon');
                  followUp.appendChild(fb);
                  return;
                }
                removeBtn();
              }
              var t = null;
              function sched() {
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

        /** The Lichess page reports which background (light / dark) it is showing. */
        @JavascriptInterface
        fun reportLichessBg(mode: String) {
            if (!isLichessUrl(lichessPageUrl)) return
            if (mode != "light" && mode != "dark") return
            runOnUiThread { setLichessMode(mode) }
        }
    }

    // ---- Follow the user's Lichess light / dark background in Outpost's own UI ----

    private fun lichessMode(): String =
        getSharedPreferences("lichess_client_themes", MODE_PRIVATE).getString("lichess_bg_mode", null)
            ?: if ((resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
                android.content.res.Configuration.UI_MODE_NIGHT_NO
            ) "light" else "dark"

    private fun setLichessMode(mode: String) {
        val prefs = getSharedPreferences("lichess_client_themes", MODE_PRIVATE)
        if (prefs.getString("lichess_bg_mode", null) == mode) return
        prefs.edit().putString("lichess_bg_mode", mode).apply()
        applyNativeLichessMode()
        pushLichessModeToReview(if (::reviewWebView.isInitialized) reviewWebView else null)
    }

    /** Colours from Lichess's own light / dark themes (lila _theme.light.scss / _theme.default.scss). */
    private fun applyNativeLichessMode() {
        val light = lichessMode() == "light"
        val page = Color.parseColor(if (light) "#edebe9" else "#161512")
        val bar = Color.parseColor(if (light) "#ffffff" else "#1a1917")
        @Suppress("DEPRECATION")
        window.statusBarColor = page
        @Suppress("DEPRECATION")
        window.navigationBarColor = page
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = light
            isAppearanceLightNavigationBars = light
        }
        if (::rootLayout.isInitialized) rootLayout.setBackgroundColor(page)
        if (::lichessWebView.isInitialized) lichessWebView.setBackgroundColor(page)
        if (::reviewContainer.isInitialized) reviewContainer.setBackgroundColor(page)
        if (::reviewWebView.isInitialized) reviewWebView.setBackgroundColor(page)
        if (::reviewTopBar.isInitialized) reviewTopBar.setBackgroundColor(bar)
        if (::reviewTopBarDivider.isInitialized) {
            reviewTopBarDivider.setBackgroundColor(Color.parseColor(if (light) "#d9d9d9" else "#363636"))
        }
        if (::reviewBackBtn.isInitialized) reviewBackBtn.setTextColor(Color.parseColor(if (light) "#4d4d4d" else "#bababa"))
        if (::overlayTitleView.isInitialized) overlayTitleView.setTextColor(Color.parseColor(if (light) "#1f1f1f" else "#e3e3e3"))
        if (::reviewClientBtn.isInitialized) reviewClientBtn.setTextColor(Color.parseColor(if (light) "#1b78d0" else "#3692e7"))
    }

    private fun pushLichessModeToReview(webView: WebView?) {
        val wv = webView ?: return
        if (!isAppAssetsUrl(reviewPageUrl)) return
        val mode = lichessMode()
        wv.evaluateJavascript("window.__outpostSetLichessBg && window.__outpostSetLichessBg('$mode');", null)
    }

    /** URL of the page currently loaded in the review WebView (bridge calls are only honoured from app pages). */
    @Volatile
    private var reviewPageUrl: String? = null

    private fun isAppAssetsUrl(url: String?): Boolean {
        if (url == null) return false
        val uri = Uri.parse(url)
        return uri.scheme == "https" && uri.host == APP_ASSETS_HOST
    }

    private fun isLichessUrl(url: String?): Boolean {
        if (url == null) return false
        val uri = Uri.parse(url)
        val host = uri.host?.lowercase() ?: return false
        return uri.scheme == "https" && (host == "lichess.org" || host.endsWith(".lichess.org"))
    }

    inner class AndroidPluginsBridge {
        /**
         * Receives the user's enabled plugins as RAW files ({id, version, css, script, permissions}).
         * Only well-formed fields are kept; any pre-wrapped script, runtime or "allowed during live
         * games" flag the page might send is ignored. Kotlin builds the gated scripts itself.
         */
        @JavascriptInterface
        fun syncActiveInjections(payloadJson: String) {
            if (!isAppAssetsUrl(reviewPageUrl)) return
            val clean = JSONArray()
            try {
                val arr = JSONArray(payloadJson)
                for (i in 0 until minOf(arr.length(), 64)) {
                    val o = arr.optJSONObject(i) ?: continue
                    val id = o.optString("id", "")
                    if (!PLUGIN_ID_REGEX.matches(id)) continue
                    val item = JSONObject()
                    item.put("id", id)
                    item.put("version", o.optString("version", "").take(32))
                    val css = o.optString("css", "")
                    if (css.isNotEmpty() && css.length <= MAX_PLUGIN_TEXT) item.put("css", css)
                    val script = o.optString("script", "")
                    if (script.isNotEmpty() && script.length <= MAX_PLUGIN_TEXT) item.put("script", script)
                    val perms = JSONArray()
                    val rawPerms = o.optJSONArray("permissions")
                    if (rawPerms != null) {
                        for (j in 0 until minOf(rawPerms.length(), 16)) {
                            val perm = rawPerms.optString(j, "")
                            if (Regex("^[a-z-]{1,32}$").matches(perm)) perms.put(perm)
                        }
                    }
                    item.put("permissions", perms)
                    val hosts = JSONArray()
                    val rawHosts = o.optJSONArray("hosts")
                    if (rawHosts != null) {
                        for (j in 0 until minOf(rawHosts.length(), 32)) {
                            val h = rawHosts.optString(j, "")
                            if (PluginHost.isValidHostPattern(h)) hosts.put(h.trim().lowercase())
                        }
                    }
                    item.put("hosts", hosts)
                    clean.put(item)
                }
            } catch (e: Exception) {
                return
            }
            getSharedPreferences("lichess_client_plugins", MODE_PRIVATE)
                .edit()
                .putString("active_injections_json", clean.toString())
                .apply()
            runOnUiThread {
                if (!isFinishing && !isDestroyed && ::lichessWebView.isInitialized) {
                    applyAndroidPluginInjections(lichessWebView)
                }
            }
        }

        /**
         * Shares a file made by an app page (for example a Game Review GIF) through the Android
         * share sheet. Only images, only from app pages, and at most 25 MB.
         */
        @JavascriptInterface
        fun shareFile(base64Data: String, mimeType: String, fileName: String) {
            if (!isAppAssetsUrl(reviewPageUrl)) return
            if (mimeType != "image/gif" && mimeType != "image/png") return
            if (base64Data.length > 34_000_000) return
            val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_").take(80).ifEmpty { "outpost" }
            val bytes = try {
                android.util.Base64.decode(base64Data, android.util.Base64.DEFAULT)
            } catch (_: IllegalArgumentException) {
                return
            }
            val dir = File(cacheDir, "shared").apply { mkdirs() }
            dir.listFiles()?.forEach { it.delete() }
            val file = File(dir, safeName)
            file.writeBytes(bytes)
            val uri = FileProvider.getUriForFile(this@MainActivity, "$packageName.fileprovider", file)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            runOnUiThread {
                startActivity(Intent.createChooser(send, "Share"))
            }
        }

        @JavascriptInterface
        fun syncActiveThemeCss(lichessCss: String, clientGuiCss: String) {
            if (!isAppAssetsUrl(reviewPageUrl)) return
            val safeLichessCss = lichessCss.take(MAX_PLUGIN_TEXT)
            val safeClientCss = clientGuiCss.take(MAX_PLUGIN_TEXT)
            getSharedPreferences("lichess_client_themes", MODE_PRIVATE)
                .edit()
                .putString("lichess_css", safeLichessCss)
                .putString("client_css", safeClientCss)
                .apply()
            runOnUiThread {
                if (!isFinishing && !isDestroyed) {
                    if (::lichessWebView.isInitialized) applyAndroidThemeCss(lichessWebView, false)
                    if (::reviewWebView.isInitialized) applyAndroidThemeCss(reviewWebView, true)
                }
            }
        }
    }

    private var cachedAvatarRuntimeJs: String? = null

    /** The Lichess page URL, readable from JavaScript-interface threads (WebView.url is UI-thread only). */
    @Volatile private var lichessPageUrl: String? = null
    private val pluginHost by lazy { PluginHost(applicationContext) }

    /**
     * Outpost.net / .data / .notify / .openUrl for plugin scripts on lichess.org. Every call is
     * checked in PluginHost against the plugin's synced manifest (permissions, hosts).
     */
    inner class AndroidPluginHostBridge {
        @JavascriptInterface
        fun capabilities(): String = PluginHost.CAPABILITIES_JSON

        @JavascriptInterface
        fun call(reqId: String, pluginId: String, method: String, argsJson: String) {
            if (!isLichessUrl(lichessPageUrl) || reqId.length > 64 || argsJson.length > 8 * 1024 * 1024) return
            thread(name = "outpost-plugin-host") {
                var ok = true
                val json = try {
                    val args = JSONObject(argsJson)
                    val result = if (method == "avatars.batch") {
                        pluginHost.avatarBatch(AVATAR_SERVICE_URL, args)
                    } else {
                        val plugin = findActivePlugin(pluginId)
                            ?: throw Exception("Plugin \"$pluginId\" is not installed and enabled.")
                        pluginHost.handle(
                            plugin, method, args,
                            showToast = { msg -> runOnUiThread { Toast.makeText(this@MainActivity, msg, Toast.LENGTH_LONG).show() } },
                            openUrl = { url ->
                                runOnUiThread {
                                    try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) } catch (_: Exception) { }
                                }
                            }
                        )
                    }
                    PluginHost.toJson(result)
                } catch (e: Exception) {
                    ok = false
                    JSONObject.quote(e.message ?: "Request failed")
                }
                runOnUiThread {
                    if (!isFinishing && !isDestroyed && ::lichessWebView.isInitialized) {
                        lichessWebView.evaluateJavascript(
                            "window.__outpostAndroidHost && window.__outpostAndroidHost.resolve(${jsString(reqId)}, $ok, ${jsString(json)})",
                            null
                        )
                    }
                }
            }
        }
    }

    /** An enabled, non-revoked plugin with a Lichess script, from the copy Kotlin keeps. */
    private fun findActivePlugin(pluginId: String): JSONObject? {
        if (!PLUGIN_ID_REGEX.matches(pluginId)) return null
        val prefs = getSharedPreferences("lichess_client_plugins", MODE_PRIVATE)
        val items = try { JSONArray(prefs.getString("active_injections_json", "[]") ?: "[]") } catch (e: Exception) { return null }
        val revoked = try {
            JSONObject(prefs.getString("revoked_json", "{}") ?: "{}").optJSONArray("revoked")
        } catch (e: Exception) {
            null
        }
        for (i in 0 until items.length()) {
            val item = items.optJSONObject(i) ?: continue
            if (item.optString("id") != pluginId) continue
            if (item.optString("script", "").isEmpty() || isRevoked(item, revoked)) return null
            return item
        }
        return null
    }

    // Plugin scripts are embedded as code (lichess.org forbids eval), which is only safe for source
    // that parses ON ITS OWN as a function body: it then can't close the gate wrapper early. A blank
    // WebView (no security policy) does the parsing; results are cached by SHA-256.
    private var scriptValidator: WebView? = null
    private val validScriptHashes = HashSet<String>()
    private val invalidScriptHashes = HashSet<String>()
    private var validationInFlight = false

    private fun validatePluginScripts(scripts: List<String>, done: () -> Unit) {
        if (validationInFlight || scripts.isEmpty()) return
        validationInFlight = true
        val wv = scriptValidator ?: WebView(this).also {
            it.settings.javaScriptEnabled = true
            it.loadUrl("about:blank")
            scriptValidator = it
        }
        var remaining = scripts.size
        for (script in scripts) {
            val hash = sha256Hex(script)
            val js = "(function(){try{new Function('Outpost','LC','LichessPlugin','window','document',${jsString(script)});return 'ok';}catch(e){return 'bad';}})()"
            wv.evaluateJavascript(js) { result ->
                if (result == "\"ok\"") validScriptHashes.add(hash) else invalidScriptHashes.add(hash)
                remaining--
                if (remaining == 0) {
                    validationInFlight = false
                    done()
                }
            }
        }
    }

    private fun applyAndroidAvatarInjection(webView: WebView?) {
        val wv = webView ?: return
        val script = cachedAvatarRuntimeJs ?: try {
            assets.open("review/avatar-runtime.js").bufferedReader().use { it.readText() }.also {
                cachedAvatarRuntimeJs = it
            }
        } catch (_: Exception) {
            return
        }
        // lichess.org's security policy blocks the page from calling the avatar service, so the
        // app looks avatars up (AndroidPluginHostBridge "avatars.batch"); the runtime provides the transport.
        pluginRuntimeJs()?.let { wv.evaluateJavascript(it, null) }
        wv.evaluateJavascript(
            "window.__outpostAvatarBatch = function(users) { var h = window.__outpostGetPluginHost && window.__outpostGetPluginHost(); return h ? h.call('', 'avatars.batch', { users: users }) : Promise.reject(new Error('no host')); };",
            null
        )
        wv.evaluateJavascript(script, null)
    }

    private var cachedPluginRuntimeJs: String? = null

    private fun pluginRuntimeJs(): String? = cachedPluginRuntimeJs ?: try {
        assets.open("review/plugin-runtime.js").bufferedReader().use { it.readText() }.also { cachedPluginRuntimeJs = it }
    } catch (e: Exception) {
        null
    }

    private fun applyAndroidThemeCss(webView: WebView?, isClientGui: Boolean) {
        val wv = webView ?: return
        val prefs = getSharedPreferences("lichess_client_themes", MODE_PRIVATE)
        val css = prefs.getString(if (isClientGui) "client_css" else "lichess_css", "") ?: ""
        val quoted = jsString(css)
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

    private fun sha256Hex(text: String): String =
        MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02x".format(it) }

    /** A JS string literal for arbitrary text. */
    private fun jsString(text: String): String =
        JSONObject.quote(text).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")

    /**
     * A plugin may run during live games only if the plugin directory this app downloaded itself
     * says a maintainer approved it for live games, and the script is byte-for-byte the reviewed
     * version (SHA-256 match). Nothing the web page stores or sends can grant this.
     */
    private fun isLiveGameAllowed(item: JSONObject, registry: JSONArray?): Boolean {
        val script = item.optString("script", "")
        if (registry == null || script.isEmpty()) return false
        for (i in 0 until registry.length()) {
            val entry = registry.optJSONObject(i) ?: continue
            val manifest = entry.optJSONObject("manifest") ?: continue
            if (manifest.optString("id") != item.optString("id")) continue
            val by = entry.optJSONObject("moderation")?.optString("by", "") ?: ""
            if (by != "maintainer" && !by.startsWith("maintainer:")) return false
            val perms = manifest.optJSONArray("permissions") ?: return false
            if ((0 until perms.length()).none { perms.optString(it) == "live-game-qol" }) return false
            if (manifest.optString("version") != item.optString("version")) return false
            val scriptPath = manifest.optJSONObject("entry")?.optString("script", "") ?: ""
            val expected = entry.optJSONObject("fileHashes")?.optString(scriptPath, "") ?: ""
            return expected.isNotEmpty() && expected.equals(sha256Hex(script), ignoreCase = true)
        }
        return false
    }

    private fun isRevoked(item: JSONObject, revoked: JSONArray?): Boolean {
        if (revoked == null) return false
        val itemHashes = HashSet<String>()
        val script = item.optString("script", "")
        if (script.isNotEmpty()) itemHashes.add(sha256Hex(script).lowercase())
        val css = item.optString("css", "")
        if (css.isNotEmpty()) itemHashes.add(sha256Hex(css).lowercase())

        for (i in 0 until revoked.length()) {
            val rv = revoked.optJSONObject(i) ?: continue
            if (rv.optString("id") == item.optString("id")) {
                val versions = rv.optJSONArray("versions") ?: return true
                for (j in 0 until versions.length()) {
                    val v = versions.optString(j)
                    if (v == "*" || v == item.optString("version")) return true
                }
            }
            val fileHashes = rv.optJSONObject("fileHashes")
            if (fileHashes != null && itemHashes.isNotEmpty()) {
                val keys = fileHashes.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    if (key == "manifest.json") continue
                    val h = fileHashes.optString(key, "").lowercase()
                    if (h.isNotEmpty() && itemHashes.contains(h)) return true
                }
            }
        }
        return false
    }

    /** Same gate wrapper as buildPluginInjectionScript in review-core: the source is compiled inside the gate. */
    private fun wrapPluginScript(id: String, script: String, permissions: JSONArray, allowLive: Boolean): String {
        val safeId = jsString(id)
        return """
            (() => {
              if (!window.__lichessClientRunWhenSafe) return;
              window.__lichessClientPluginsLoaded = window.__lichessClientPluginsLoaded || {};
              if (window.__lichessClientPluginsLoaded[$safeId]) return;
              window.__lichessClientPluginsLoaded[$safeId] = true;
              window.__lichessClientRunWhenSafe($safeId, ${if (allowLive) "true" else "false"}, () => {
                const LC = window.__lichessClientCreateEasyApi($safeId, $permissions);
                const previousSdk = window.LichessClientSDK;
                const previousOutpostSdk = window.OutpostSDK;
                window.LichessClientSDK = LC.sdk;
                window.OutpostSDK = LC.sdk;
                try {
                  __OUTPOST_PLUGIN_BODY__
                } catch (e) {
                  console.warn('[Outpost] plugin failed', $safeId, e);
                } finally {
                  window.LichessClientSDK = previousSdk;
                  window.OutpostSDK = previousOutpostSdk;
                }
              });
            })();
        """.trimIndent().replace(
            "__OUTPOST_PLUGIN_BODY__",
            // Only called for source that passed validatePluginScripts (a complete function body).
            "(function(Outpost, LC, LichessPlugin, window, document) {\n" + script + "\n}).call(window, LC, LC, LC, window, document);"
        )
    }

    private fun applyAndroidPluginInjections(webView: WebView?) {
        val wv = webView ?: return
        val prefs = getSharedPreferences("lichess_client_plugins", MODE_PRIVATE)
        val items = try {
            JSONArray(prefs.getString("active_injections_json", "[]") ?: "[]")
        } catch (e: Exception) {
            JSONArray()
        }
        val revoked = try {
            JSONObject(prefs.getString("revoked_json", "{}") ?: "{}").optJSONArray("revoked")
        } catch (e: Exception) {
            null
        }
        val registry = try {
            JSONObject(prefs.getString("registry_json", "{}") ?: "{}").optJSONArray("plugins")
        } catch (e: Exception) {
            null
        }
        // The fair-play gate runtime ships inside the APK; without it no script runs at all.
        val runtime = pluginRuntimeJs()
        val needValidation = ArrayList<String>()

        val cssItems = JSONArray()
        val scripts = StringBuilder()
        for (i in 0 until items.length()) {
            val item = items.optJSONObject(i) ?: continue
            if (isRevoked(item, revoked)) continue
            val id = item.optString("id")
            val css = item.optString("css", "")
            cssItems.put(JSONObject().put("id", id).put("css", css))
            val script = item.optString("script", "")
            if (script.isEmpty() || runtime == null) continue
            val scriptHash = sha256Hex(script)
            if (invalidScriptHashes.contains(scriptHash)) continue
            if (!validScriptHashes.contains(scriptHash)) {
                needValidation.add(script)
                continue
            }
            val allowLive = isLiveGameAllowed(item, registry)
            val perms = JSONArray()
            val rawPerms = item.optJSONArray("permissions") ?: JSONArray()
            for (j in 0 until rawPerms.length()) {
                val perm = rawPerms.optString(j)
                // Live-game hooks are only handed to plugins that are approved for live games.
                if (perm == "live-game-qol" && !allowLive) continue
                perms.put(perm)
            }
            scripts.append("try {\n").append(wrapPluginScript(id, script, perms, allowLive)).append("\n} catch (e) {}\n")
        }

        val cssJs = """
            (function() {
              try {
                var items = $cssItems;
                var activeIds = {};
                for (var i = 0; i < items.length; i++) {
                  var item = items[i];
                  activeIds[item.id] = true;
                  if (!item.css) continue;
                  var styleId = 'lc-mobile-css-' + item.id;
                  var st = document.getElementById(styleId);
                  if (!st) {
                    st = document.createElement('style');
                    st.id = styleId;
                    (document.head || document.documentElement).appendChild(st);
                  }
                  st.textContent = item.css;
                }
                var styles = document.querySelectorAll('style[id^="lc-mobile-css-"]');
                for (var j = 0; j < styles.length; j++) {
                  var sid = styles[j].id.slice('lc-mobile-css-'.length);
                  if (!activeIds[sid]) styles[j].remove();
                }
                var loaded = window.__lichessClientPluginsLoaded;
                if (loaded && typeof loaded === 'object') {
                  var loadedIds = Object.keys(loaded);
                  for (var k = 0; k < loadedIds.length; k++) {
                    var lid = loadedIds[k];
                    if (!activeIds[lid]) {
                      if (typeof window.__lichessClientCleanupEasyApi === 'function') {
                        try { window.__lichessClientCleanupEasyApi(lid); } catch (e) {}
                      }
                      delete loaded[lid];
                    }
                  }
                }
              } catch (e) {}
            })();
        """.trimIndent()
        wv.evaluateJavascript(cssJs, null)
        if (scripts.isNotEmpty() && runtime != null) {
            wv.evaluateJavascript(runtime, null)
            wv.evaluateJavascript(scripts.toString(), null)
        }
        if (needValidation.isNotEmpty()) {
            // Run again once the new scripts are checked (each script is checked once).
            validatePluginScripts(needValidation) {
                if (!isFinishing && !isDestroyed && ::lichessWebView.isInitialized) applyAndroidPluginInjections(lichessWebView)
            }
        }
    }

    /** Downloads the plugin directory so live-game approval is decided from a copy the page can't touch. */
    private fun refreshPluginRegistry() {
        val appCtx = applicationContext
        thread(isDaemon = true) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(PLUGIN_REGISTRY_URL).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 8000
                    useCaches = false
                }
                if (conn.responseCode != 200) return@thread
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val parsed = JSONObject(body)
                appCtx.getSharedPreferences("lichess_client_plugins", MODE_PRIVATE)
                    .edit()
                    .putString("registry_json", parsed.toString())
                    .apply()
            } catch (_: Exception) {
                // offline: keep the last saved copy (no copy = nothing runs during live games)
            } finally {
                conn?.disconnect()
            }
        }
    }

    /** Downloads the moderation takedown list so revoked plugins stop running even if the Plugins screen is never opened. */
    private fun refreshPluginRevocations() {
        val appCtx = applicationContext
        thread(isDaemon = true) {
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(PLUGIN_REVOCATIONS_URL).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8000
                    readTimeout = 8000
                    useCaches = false
                }
                if (conn.responseCode != 200) return@thread
                val body = conn.inputStream.bufferedReader().use { it.readText() }
                val parsed = JSONObject(body)
                appCtx.getSharedPreferences("lichess_client_plugins", MODE_PRIVATE)
                    .edit()
                    .putString("revoked_json", parsed.toString())
                    .apply()
                runOnUiThread {
                    if (!isFinishing && !isDestroyed && ::lichessWebView.isInitialized) {
                        applyAndroidPluginInjections(lichessWebView)
                    }
                }
            } catch (_: Exception) {
                // offline: keep the last saved list
            } finally {
                conn?.disconnect()
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        applyNativeLichessMode()

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        val root = FrameLayout(this).also { rootLayout = it }.apply {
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
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mediaPlaybackRequiresUserGesture = false
            CookieManager.getInstance().setAcceptCookie(true)
            addJavascriptInterface(LichessBridge(), "LichessReviewBridge")
            addJavascriptInterface(AndroidPluginHostBridge(), "OutpostPluginHostAndroid")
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

                override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    lichessPageUrl = url
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    lichessPageUrl = url
                    if (isLichessUrl(url)) {
                        view?.evaluateJavascript(INJECT_LICHESS_BUTTON_JS, null)
                        applyAndroidPluginInjections(view)
                        applyAndroidThemeCss(view, false)
                        applyAndroidAvatarInjection(view)
                        view?.evaluateJavascript(REPORT_LICHESS_BG_JS, null)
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

        val topBar = LinearLayout(this).also { reviewTopBar = it }.apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#262421"))
            setPadding(dp(8), dp(4), dp(8), dp(4))
            minimumHeight = dp(48)
        }

        val backBtn = Button(this).also { reviewBackBtn = it }.apply {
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
            text = "outpost.review"
            setTextColor(Color.parseColor("#e3e3e3"))
            textSize = 15.5f
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(8), 0, dp(8), 0)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        val pluginsBtn = Button(this).also { reviewClientBtn = it }.apply {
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

        val topBarDivider = View(this).also { reviewTopBarDivider = it }.apply {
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
            settings.allowFileAccess = false
            settings.allowContentAccess = false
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
                // The review WebView holds the plugin bridge, so it only ever shows the app's own
                // bundled pages; any other link opens in the browser instead.
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return true
                    if (uri.scheme == "https" && uri.host == APP_ASSETS_HOST) return false
                    if (uri.scheme == "https" || uri.scheme == "http") {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri))
                        } catch (_: Exception) {
                            // No browser installed
                        }
                    }
                    return true
                }

                override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                    super.onPageStarted(view, url, favicon)
                    reviewPageUrl = url
                }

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
                    reviewPageUrl = url
                    if (isAppAssetsUrl(url)) {
                        pushLichessModeToReview(view)
                        applyAndroidThemeCss(view, true)
                    }
                }
            }
        }

        applyNativeLichessMode()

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
        refreshPluginRegistry()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        val raw = when (intent.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_VIEW -> intent.dataString
            else -> null
        } ?: return

        // One-click install link: only opens the directory with the plugin selected. The user
        // confirms there, and only reviewed directory plugins can be installed.
        if (intent.action == Intent.ACTION_VIEW && intent.data?.scheme.equals("outpost", ignoreCase = true)) {
            val pluginId = parseInstallLinkPluginId(intent.data)
            if (pluginId != null) openBuiltInClient(pluginId)
            return
        }

        val gameId = extractGameIdFromText(raw)
        if (gameId != null) {
            openBuiltInReview(gameId)
        }
    }

    private fun extractGameIdFromText(text: String): String? {
        val match = Regex("https?://lichess\\.org/[^\\s]+").find(text)?.value ?: text.trim()
        return try {
            val uri = Uri.parse(if (match.startsWith("http")) match else "https://lichess.org/$match")
            val segs = uri.pathSegments
            if (segs.isEmpty()) return null
            val first = segs[0]
            if (first.startsWith("@")) return null
            if (first.equals("game", ignoreCase = true) && segs.size >= 3 && segs[1].equals("export", ignoreCase = true)) {
                val idSeg = segs[2]
                return if (GAME_ID_REGEX.matches(idSeg)) idSeg.substring(0, 8) else null
            }
            if (NON_GAME_SEGMENTS.contains(first.lowercase())) return null
            if (GAME_ID_REGEX.matches(first)) first.substring(0, 8) else null
        } catch (_: Exception) {
            null
        }
    }

    private fun openBuiltInReview(gameId: String) {
        if (!Regex("^[a-zA-Z0-9]{8}$").matches(gameId)) return
        overlayTitleView.text = "outpost.review"
        reviewContainer.visibility = View.VISIBLE
        reviewWebView.loadUrl("$REVIEW_ORIGIN?gameId=$gameId&embed=android")
    }

    private fun openBuiltInClient(installPluginId: String? = null) {
        overlayTitleView.text = "outpost"
        reviewContainer.visibility = View.VISIBLE
        if (installPluginId != null && PLUGIN_ID_REGEX.matches(installPluginId)) {
            reviewWebView.loadUrl("$CLIENT_ORIGIN?section=plugins&tab=directory&install=$installPluginId")
        } else {
            reviewWebView.loadUrl(CLIENT_ORIGIN)
        }
    }

    private fun parseInstallLinkPluginId(uri: Uri?): String? {
        if (uri == null || !uri.host.equals("install", ignoreCase = true)) return null
        val raw = uri.pathSegments.firstOrNull() ?: uri.getQueryParameter("id") ?: return null
        val id = raw.trim().lowercase()
        return if (PLUGIN_ID_REGEX.matches(id)) id else null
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

    private fun isTrustedApkDownloadUrl(rawUrl: String): Boolean {
        if (rawUrl.contains("..")) return false
        return try {
            val normalized = java.net.URI(rawUrl).normalize()
            normalized.scheme.equals("https", ignoreCase = true) &&
                normalized.host.equals("github.com", ignoreCase = true) &&
                (normalized.path ?: "").startsWith("/brizzad/lichess-client/releases/download/")
        } catch (_: Exception) {
            false
        }
    }

    private fun verifyDownloadedApkMatchesApp(apkFile: File): Boolean {
        return try {
            val pm = applicationContext.packageManager
            val archiveInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                @Suppress("DEPRECATION")
                pm.getPackageArchiveInfo(apkFile.absolutePath, android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES)
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageArchiveInfo(apkFile.absolutePath, android.content.pm.PackageManager.GET_SIGNATURES)
            } ?: return false
            if (archiveInfo.packageName != packageName) return false

            val installedInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES)
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(packageName, android.content.pm.PackageManager.GET_SIGNATURES)
            }

            val archiveSigs: Array<android.content.pm.Signature>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                archiveInfo.signingInfo?.apkContentsSigners
            } else {
                @Suppress("DEPRECATION")
                archiveInfo.signatures
            }
            val installedSigs: Array<android.content.pm.Signature>? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                installedInfo.signingInfo?.apkContentsSigners
            } else {
                @Suppress("DEPRECATION")
                installedInfo.signatures
            }
            if (archiveSigs.isNullOrEmpty() || installedSigs.isNullOrEmpty()) return false
            val installedSet = installedSigs.map { it.toCharsString() }.toSet()
            archiveSigs.any { installedSet.contains(it.toCharsString()) }
        } catch (_: Exception) {
            false
        }
    }

    private fun checkForAppUpdate() {
        val currentVersion = getCurrentVersionName()
        thread(isDaemon = true) {
            var conn: HttpURLConnection? = null
            try {
                // Prefer the release list; fall back to "latest" if the list can't be read.
                var body: String? = null
                for (api in listOf(GITHUB_RELEASES_API, GITHUB_LATEST_RELEASE_API)) {
                    conn?.disconnect()
                    conn = (URL(api).openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = 10000
                        readTimeout = 15000
                        setRequestProperty("Accept", "application/vnd.github+json")
                        setRequestProperty("User-Agent", "Outpost-Android/$currentVersion")
                    }
                    if (conn.responseCode == 200) {
                        body = conn.inputStream.bufferedReader().use { it.readText() }
                        break
                    }
                }
                if (body == null) return@thread

                val releases = if (body.trimStart().startsWith("[")) JSONArray(body) else JSONArray().put(JSONObject(body))
                var cleanVersion = currentVersion
                var apkUrl: String? = null
                for (r in 0 until releases.length()) {
                    val rel = releases.optJSONObject(r) ?: continue
                    if (rel.optBoolean("draft") || rel.optBoolean("prerelease")) continue
                    val tagVersion = Regex("([0-9]+\\.[0-9]+\\.[0-9]+)").find(rel.optString("tag_name", ""))?.groupValues?.get(1)
                        ?: continue
                    if (!isNewerSemver(tagVersion, cleanVersion)) continue
                    val assets = rel.optJSONArray("assets") ?: continue
                    for (i in 0 until assets.length()) {
                        val asset = assets.optJSONObject(i) ?: continue
                        val name = asset.optString("name", "")
                        val url = asset.optString("browser_download_url", "")
                        if (name.endsWith(".apk", ignoreCase = true) && isTrustedApkDownloadUrl(url)) {
                            apkUrl = url
                            cleanVersion = tagVersion
                            break
                        }
                    }
                }
                if (apkUrl == null) return@thread

                val finalApkUrl = apkUrl
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    AlertDialog.Builder(this)
                        .setTitle("Update Available (v$cleanVersion)")
                        .setMessage("A newer version of Outpost is available. Download and install now?")
                        .setPositiveButton("Update Now") { _, _ ->
                            downloadAndInstallApk(finalApkUrl, cleanVersion)
                        }
                        .setNegativeButton("Later", null)
                        .show()
                }
            } catch (_: Exception) {
                // Silent failure when offline or before first GitHub release is published
            } finally {
                conn?.disconnect()
            }
        }
    }

    private fun downloadAndInstallApk(apkUrl: String, version: String) {
        if (!Regex("^[0-9]+\\.[0-9]+\\.[0-9]+$").matches(version) || !isTrustedApkDownloadUrl(apkUrl)) {
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            Toast.makeText(
                this,
                "Allow 'Install unknown apps' for Outpost, then tap Update again.",
                Toast.LENGTH_LONG
            ).show()
            try {
                startActivity(
                    Intent(
                        android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:$packageName")
                    )
                )
            } catch (_: Exception) {
                // Settings activity unavailable
            }
            return
        }
        Toast.makeText(this, "Downloading Outpost v$version...", Toast.LENGTH_SHORT).show()
        val appCtx = applicationContext
        thread(isDaemon = true) {
            var conn: HttpURLConnection? = null
            var tmpFile: File? = null
            try {
                val updatesDir = File(appCtx.cacheDir, "updates").apply { mkdirs() }
                // Prune older cached APKs/temp files so cacheDir doesn't grow unbounded
                updatesDir.listFiles()?.forEach { f ->
                    if (f.name.endsWith(".apk") || f.name.endsWith(".tmp")) {
                        f.delete()
                    }
                }
                val tmp = File(updatesDir, "Outpost-$version.apk.tmp")
                val apkFile = File(updatesDir, "Outpost-$version.apk")
                if (tmp.canonicalFile.parentFile != updatesDir.canonicalFile ||
                    apkFile.canonicalFile.parentFile != updatesDir.canonicalFile
                ) {
                    throw SecurityException("Invalid update file path")
                }
                tmpFile = tmp
                conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = true
                    connectTimeout = 15000
                    readTimeout = 30000
                    setRequestProperty("User-Agent", "Outpost-Android")
                }
                if (conn.responseCode != 200) {
                    throw Exception("HTTP ${conn.responseCode}")
                }
                conn.inputStream.use { input ->
                    tmp.outputStream().use { output ->
                        input.copyTo(output)
                    }
                }
                if (!verifyDownloadedApkMatchesApp(tmp)) {
                    tmp.delete()
                    throw SecurityException("Downloaded APK package or signing certificate does not match.")
                }
                if (!tmp.renameTo(apkFile)) {
                    tmp.copyTo(apkFile, overwrite = true)
                    tmp.delete()
                }

                val contentUri = FileProvider.getUriForFile(
                    appCtx,
                    "$packageName.fileprovider",
                    apkFile
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(contentUri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                runOnUiThread {
                    if (!isFinishing && !isDestroyed) {
                        try {
                            startActivity(installIntent)
                        } catch (_: Exception) {
                            Toast.makeText(this, "Could not launch update installer.", Toast.LENGTH_LONG).show()
                        }
                    }
                }
            } catch (_: Exception) {
                tmpFile?.delete()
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
            } finally {
                conn?.disconnect()
            }
        }
    }

    override fun onPause() {
        super.onPause()
        if (::lichessWebView.isInitialized) lichessWebView.onPause()
        if (::reviewWebView.isInitialized) reviewWebView.onPause()
    }

    override fun onResume() {
        super.onResume()
        if (::lichessWebView.isInitialized) lichessWebView.onResume()
        if (::reviewWebView.isInitialized) reviewWebView.onResume()
    }

    override fun onDestroy() {
        fileChooserCallback?.onReceiveValue(null)
        fileChooserCallback = null
        if (::reviewWebView.isInitialized) {
            (reviewWebView.parent as? ViewGroup)?.removeView(reviewWebView)
            reviewWebView.removeJavascriptInterface("LichessClientPluginsAndroid")
            reviewWebView.loadUrl("about:blank")
            reviewWebView.destroy()
        }
        if (::lichessWebView.isInitialized) {
            (lichessWebView.parent as? ViewGroup)?.removeView(lichessWebView)
            lichessWebView.removeJavascriptInterface("LichessReviewBridge")
            lichessWebView.removeJavascriptInterface("OutpostPluginHostAndroid")
            lichessWebView.destroy()
        }
        scriptValidator?.destroy()
        scriptValidator = null
        super.onDestroy()
    }
}
