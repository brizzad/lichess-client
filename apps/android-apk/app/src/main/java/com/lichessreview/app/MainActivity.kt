package com.lichessreview.app

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.*
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewAssetLoader

class MainActivity : AppCompatActivity() {

    private lateinit var lichessWebView: WebView
    private lateinit var reviewContainer: LinearLayout
    private lateinit var reviewWebView: WebView
    private lateinit var assetLoader: WebViewAssetLoader

    companion object {
        private const val LICHESS_HOME = "https://lichess.org"
        private const val REVIEW_ORIGIN = "https://appassets.androidplatform.net/assets/review/review.html"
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
                if (document.getElementById(BUTTON_ID)) return;
                var btn = document.createElement('button');
                btn.id = BUTTON_ID;
                btn.type = 'button';
                var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                svg.setAttribute('width', '16');
                svg.setAttribute('height', '16');
                svg.setAttribute('viewBox', '0 0 24 24');
                svg.setAttribute('fill', 'currentColor');
                var poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
                poly.setAttribute('points', '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2');
                svg.appendChild(poly);
                btn.appendChild(svg);
                btn.appendChild(document.createTextNode('Game Review'));
                btn.addEventListener('click', function() {
                  if (window.LichessReviewBridge && window.LichessReviewBridge.openReview) {
                    window.LichessReviewBridge.openReview(id);
                  }
                });
                btn.style.cssText =
                  'position:fixed;right:14px;bottom:20px;z-index:2147483647;padding:12px 18px;' +
                  'border:2px solid #c7f09b;border-radius:999px;background:#81b64c;color:#111;' +
                  'font-weight:900;font-size:15px;box-shadow:0 6px 20px rgba(0,0,0,0.5);' +
                  'display:inline-flex;align-items:center;gap:7px;font-family:system-ui,sans-serif;';
                document.body.appendChild(btn);
              }
              var t = null;
              function sched() {
                if (t !== null) return;
                t = setTimeout(function() { t = null; syncBtn(); }, 250);
              }
              new MutationObserver(sched).observe(document.documentElement, { childList: true, subtree: true });
              window.addEventListener('popstate', syncBtn);
              syncBtn();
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
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        window.statusBarColor = Color.parseColor("#161512")
        window.navigationBarColor = Color.parseColor("#161512")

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
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (url != null && url.startsWith("https://lichess.org")) {
                        view?.evaluateJavascript(INJECT_LICHESS_BUTTON_JS, null)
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

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#1f1d1a"))
            setPadding(24, 18, 24, 18)
        }

        val backBtn = Button(this).apply {
            text = "← Back to Lichess"
            setTextColor(Color.parseColor("#ececec"))
            setBackgroundColor(Color.parseColor("#302e2b"))
            isAllCaps = false
            setOnClickListener { closeBuiltInReview() }
        }

        val titleView = TextView(this).apply {
            text = "  Game Review"
            setTextColor(Color.parseColor("#ececec"))
            textSize = 16f
        }

        topBar.addView(backBtn)
        topBar.addView(titleView)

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
            webChromeClient = WebChromeClient()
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
            }
        }

        reviewContainer.addView(topBar)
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
        reviewContainer.visibility = View.VISIBLE
        reviewWebView.loadUrl("$REVIEW_ORIGIN?gameId=$gameId")
    }

    private fun closeBuiltInReview() {
        reviewContainer.visibility = View.GONE
    }
}
