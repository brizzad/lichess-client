package com.lichessreview.app

import android.content.Context
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap

/**
 * Android side of Outpost.net / Outpost.data / Outpost.notify / Outpost.openUrl for plugin scripts
 * on lichess.org. Mirrors apps/desktop/src/pluginHostService.ts and review-core pluginHost.ts:
 * the plugin must be installed and enabled, must declare the permission, and network requests may
 * only reach its manifest "hosts" (https for public servers; http only for localhost / IPs).
 */
class PluginHost(private val context: Context) {

    class RawJson(val text: String)

    companion object {
        private val HOST_PATTERN = Regex("^(\\*\\.)?([^:/\\s]+)(?::(\\d{1,5}))?$")
        private val IPV4 = Regex("^(25[0-5]|2[0-4]\\d|1?\\d?\\d)(\\.(25[0-5]|2[0-4]\\d|1?\\d?\\d)){3}$")
        private val HEADER_NAME = Regex("^[!#$%&'*+.^_`|~0-9a-z-]{1,100}$")
        private val FORBIDDEN_HEADERS = setOf(
            "cookie", "cookie2", "host", "connection", "content-length", "keep-alive",
            "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "origin", "referer", "via"
        )
        private val METHODS = setOf("GET", "POST", "PUT", "DELETE", "HEAD", "OPTIONS")
        private const val MAX_REQUEST_BYTES = 4 * 1024 * 1024
        private const val MAX_RESPONSE_BYTES = 16 * 1024 * 1024
        private const val MAX_DATA_BYTES = 5 * 1024 * 1024
        private const val TIMEOUT_MS = 30_000
        private const val MAX_REDIRECTS = 5
        const val CAPABILITIES_JSON = "[\"net\",\"data\",\"notify\"]"

        fun toJson(value: Any?): String = when (value) {
            null, JSONObject.NULL -> "null"
            is RawJson -> value.text
            is String -> JSONObject.quote(value)
            is JSONObject, is JSONArray -> value.toString()
            is Boolean, is Int, is Long, is Double -> value.toString()
            is Number -> JSONObject.numberToString(value)
            else -> JSONObject.quote(value.toString())
        }

        fun isValidHostPattern(raw: String): Boolean {
            val m = HOST_PATTERN.matchEntire(raw.trim().lowercase()) ?: return false
            val wildcard = m.groupValues[1].isNotEmpty()
            val host = m.groupValues[2]
            if (wildcard && (host == "localhost" || IPV4.matches(host) || !host.contains('.'))) return false
            return host == "localhost" || IPV4.matches(host) || host.contains('.')
        }

        fun allowsUrl(url: URL, hosts: JSONArray?): Boolean {
            if (hosts == null || hosts.length() == 0 || url.userInfo != null) return false
            val scheme = url.protocol.lowercase()
            val secure = scheme == "https"
            if (!secure && scheme != "http") return false
            val host = url.host.lowercase().trim('[', ']')
            val local = host == "localhost" || host == "::1" || IPV4.matches(host)
            if (!secure && !local) return false
            val port = if (url.port == -1) url.defaultPort else url.port
            for (i in 0 until hosts.length()) {
                val raw = hosts.optString(i, "")
                if (!isValidHostPattern(raw)) continue
                val m = HOST_PATTERN.matchEntire(raw.trim().lowercase()) ?: continue
                val pPort = m.groupValues[3]
                if (pPort.isNotEmpty() && pPort.toIntOrNull() != port) continue
                val pHost = m.groupValues[2]
                val matches = if (m.groupValues[1].isNotEmpty()) host.endsWith(".$pHost") else host == pHost
                if (matches) return true
            }
            return false
        }
    }

    private val lastNotify = ConcurrentHashMap<String, Long>()
    private val lastOpen = ConcurrentHashMap<String, Long>()

    /** Runs one call (on a background thread). Returns the result; throws with a message for the plugin. */
    fun handle(
        plugin: JSONObject,
        method: String,
        args: JSONObject,
        showToast: (String) -> Unit,
        openUrl: (String) -> Unit
    ): Any? {
        val id = plugin.optString("id")
        val perms = HashSet<String>()
        plugin.optJSONArray("permissions")?.let { for (i in 0 until it.length()) perms.add(it.optString(i)) }
        return when (method) {
            "net.fetch" -> {
                if (!perms.contains("network")) throw Exception("Outpost.net.fetch needs the \"network\" permission in manifest.json.")
                fetch(id, plugin.optJSONArray("hosts"), args)
            }
            "data.get" -> readData(id).opt(args.optString("key"))?.let { if (it == JSONObject.NULL) null else it }
            "data.all" -> readData(id)
            "data.set" -> writeData(id, args.optString("key"), args.opt("value") ?: JSONObject.NULL, false)
            "data.remove" -> writeData(id, args.optString("key"), null, true)
            "messages.send" -> false
            "notify" -> {
                if (!perms.contains("notifications")) throw Exception("Outpost.notify needs the \"notifications\" permission in manifest.json.")
                val now = System.currentTimeMillis()
                if (now - (lastNotify[id] ?: 0L) < 3000) return false
                lastNotify[id] = now
                val title = args.optString("title").take(100)
                val body = args.optString("body").take(300)
                showToast(if (body.isEmpty()) title else "$title: $body")
                true
            }
            "openUrl" -> {
                val url = try { URL(args.optString("url")) } catch (e: Exception) { throw Exception("openUrl needs a full https:// address.") }
                if (url.protocol != "https") throw Exception("openUrl only opens https:// links.")
                val now = System.currentTimeMillis()
                if (now - (lastOpen[id] ?: 0L) < 2000) return false
                lastOpen[id] = now
                openUrl(url.toString())
                true
            }
            "socket.open", "socket.send", "socket.close" -> throw Exception("Outpost.net.socket is not supported on Android yet.")
            "assets.read" -> throw Exception("Outpost.assets is not supported on Android yet.")
            else -> throw Exception("Unknown Outpost call \"$method\".")
        }
    }

    // ------------------------------------------------------------------ network

    private fun decodeBody(raw: Any?): ByteArray? = when (raw) {
        null, JSONObject.NULL -> null
        is String -> raw.toByteArray(Charsets.UTF_8)
        is JSONObject -> raw.optString("__b64", "").takeIf { it.isNotEmpty() }?.let { Base64.decode(it, Base64.NO_WRAP) }
        else -> null
    }

    private fun fetch(id: String, hosts: JSONArray?, args: JSONObject): JSONObject {
        var url = try { URL(args.optString("url")) } catch (e: Exception) { throw Exception("Invalid URL.") }
        var method = args.optString("method", "GET").uppercase()
        if (!METHODS.contains(method)) throw Exception("Method $method is not supported on Android.")
        var body = decodeBody(args.opt("body"))
        if (body != null && body.size > MAX_REQUEST_BYTES) throw Exception("Request body is too large (4 MB max).")
        val headers = LinkedHashMap<String, String>()
        args.optJSONObject("headers")?.let { h ->
            for (k in h.keys()) {
                val name = k.trim().lowercase()
                val v = h.optString(k)
                if (!HEADER_NAME.matches(name) || FORBIDDEN_HEADERS.contains(name)) continue
                if (name.startsWith("sec-") || name.startsWith("proxy-")) continue
                if (v.length > 8192 || v.contains('\r') || v.contains('\n')) continue
                headers[name] = v
            }
        }
        if (!headers.containsKey("user-agent")) headers["user-agent"] = "Outpost-Plugin/$id"

        var redirects = 0
        while (true) {
            if (!allowsUrl(url, hosts)) {
                throw Exception("$id: ${url.host} isn't in this plugin's \"hosts\" list (or uses plain http:// for a public server). Add it to manifest.json.")
            }
            val conn = url.openConnection() as HttpURLConnection
            try {
                conn.instanceFollowRedirects = false
                conn.connectTimeout = TIMEOUT_MS
                conn.readTimeout = TIMEOUT_MS
                conn.useCaches = false
                conn.requestMethod = method
                for ((k, v) in headers) conn.setRequestProperty(k, v)
                if (body != null && method != "GET" && method != "HEAD") {
                    conn.doOutput = true
                    conn.setFixedLengthStreamingMode(body.size)
                    conn.outputStream.use { it.write(body) }
                }
                val status = conn.responseCode
                val location = conn.getHeaderField("Location")
                if (status in listOf(301, 302, 303, 307, 308) && location != null) {
                    if (redirects >= MAX_REDIRECTS) throw Exception("Too many redirects.")
                    redirects++
                    url = URL(url, location)
                    if (status == 303 || ((status == 301 || status == 302) && method == "POST")) {
                        method = "GET"
                        body = null
                    }
                    continue
                }
                val stream: InputStream? = if (status >= 400) conn.errorStream else try { conn.inputStream } catch (e: Exception) { null }
                val bytes = stream?.use { readLimited(it) } ?: ByteArray(0)
                val headerArr = JSONArray()
                for ((k, values) in conn.headerFields) {
                    if (k == null || k.equals("set-cookie", true)) continue
                    headerArr.put(JSONArray().put(k.lowercase()).put(values.joinToString(", ")))
                }
                return JSONObject()
                    .put("status", status)
                    .put("statusText", conn.responseMessage ?: "")
                    .put("headers", headerArr)
                    .put("body", JSONObject().put("__b64", Base64.encodeToString(bytes, Base64.NO_WRAP)))
                    .put("url", url.toString())
                    .put("redirected", redirects > 0)
            } finally {
                conn.disconnect()
            }
        }
    }

    private fun readLimited(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(16 * 1024)
        while (true) {
            val n = input.read(buf)
            if (n < 0) break
            if (out.size() + n > MAX_RESPONSE_BYTES) throw Exception("Response is too large (16 MB max).")
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    // ------------------------------------------------------------------ data

    private fun prefsFor(id: String) = context.getSharedPreferences("outpost_plugin_data_$id", Context.MODE_PRIVATE)

    private fun readData(id: String): JSONObject {
        val out = JSONObject()
        for ((k, v) in prefsFor(id).all) {
            if (v !is String) continue
            try { out.put(k, JSONTokener(v).nextValue()) } catch (_: Exception) { }
        }
        return out
    }

    @Synchronized
    private fun writeData(id: String, key: String, value: Any?, remove: Boolean): Boolean {
        if (key.isEmpty() || key.length > 200) throw Exception("Data keys must be 1-200 characters.")
        val prefs = prefsFor(id)
        if (remove) {
            prefs.edit().remove(key).apply()
            return true
        }
        val json = toJson(value)
        var total = json.length
        for ((k, v) in prefs.all) if (k != key && v is String) total += v.length
        if (total > MAX_DATA_BYTES) throw Exception("Outpost.data is full (5 MB per plugin).")
        prefs.edit().putString(key, json).apply()
        return true
    }

    // ------------------------------------------------------------------ avatars

    /** Other players' Outpost avatars and badges (lichess.org's page may not call the service itself). */
    fun avatarBatch(serviceUrl: String, args: JSONObject): RawJson {
        val raw = args.optJSONArray("users") ?: JSONArray()
        val users = ArrayList<String>()
        for (i in 0 until minOf(raw.length(), 50)) {
            val u = raw.optString(i, "")
            if (Regex("^[A-Za-z0-9_-]{2,30}$").matches(u)) users.add(u)
        }
        if (users.isEmpty()) return RawJson("{\"avatars\":{},\"badges\":{}}")
        val conn = URL("$serviceUrl/v1/avatars/batch?users=" + java.net.URLEncoder.encode(users.joinToString(","), "UTF-8"))
            .openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 10_000
            conn.readTimeout = 10_000
            if (conn.responseCode != 200) throw Exception("HTTP ${conn.responseCode}")
            val text = conn.inputStream.use { String(readLimited(it), Charsets.UTF_8) }
            if (text.length > 512 * 1024) throw Exception("Response too large")
            JSONObject(text)
            return RawJson(text)
        } finally {
            conn.disconnect()
        }
    }
}
