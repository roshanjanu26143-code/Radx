package com.radx.busdevice

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONException
import org.json.JSONObject

/** Shows the bus device page of RADX. The page draws the screens; the GPS and the sending are done by [TrackerService]. */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var camera: PermissionRequest? = null
    private var files: ValueCallback<Array<Uri>>? = null
    private val home: Uri = Uri.parse(BuildConfig.START_URL)

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        web = WebView(this); setContentView(web)
        web.setOnApplyWindowInsetsListener { v, i -> if (Build.VERSION.SDK_INT >= 30) { val b = i.getInsets(android.view.WindowInsets.Type.systemBars() or android.view.WindowInsets.Type.ime()); v.setPadding(b.left, b.top, b.right, b.bottom) }; i }
        web.settings.apply { javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false; mediaPlaybackRequiresUserGesture = false }
        web.addJavascriptInterface(Bridge(), "RadxBus")
        web.webViewClient = object : WebViewClient() {
            // Only the page of this app may open here, because it can talk to the bridge below.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (ours(request.url)) return false
                try { startActivity(Intent(if (request.url.scheme == "tel") Intent.ACTION_DIAL else Intent.ACTION_VIEW, request.url)) } catch (_: ActivityNotFoundException) { }
                return true
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: android.webkit.WebResourceError) {
                if (request.isForMainFrame) view.loadDataWithBaseURL(null, "<meta name=viewport content='width=device-width'><body style='background:#FFB627;color:#26150a;font:18px sans-serif;padding:32px'><h1>No internet</h1><p>Tracking goes on. This screen opens again by itself.</p>", "text/html", "utf-8", null).also { view.postDelayed({ open(null) }, 15_000) }
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                if (!ours(request.origin, false) || request.resources.none { it == PermissionRequest.RESOURCE_VIDEO_CAPTURE }) { request.deny(); return }
                if (granted(Manifest.permission.CAMERA)) request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else { camera = request; requestPermissions(arrayOf(Manifest.permission.CAMERA), CAMERA) }
            }
            override fun onShowFileChooser(view: WebView, done: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                files?.onReceiveValue(null); files = done
                return try { @Suppress("DEPRECATION") startActivityForResult(params.createIntent(), FILES); true } catch (_: ActivityNotFoundException) { files = null; false }
            }
        }
        open(intent)
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); if (intent.data != null) open(intent) }
    override fun onResume() { super.onResume(); TrackerService.start(this) }
    override fun onDestroy() { web.destroy(); super.onDestroy() }
    @Deprecated("the page has no history of its own") override fun onBackPressed() { moveTaskToBack(true) }

    private fun open(intent: Intent?) { val link = intent?.data; web.loadUrl((if (link != null && ours(link)) link else home).toString()) }
    private fun ours(u: Uri, path: Boolean = true) = u.scheme == "https" && u.host == home.host && (!path || u.path == home.path)
    private fun granted(p: String) = checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    /** Asks for one thing at a time, in the order Android wants it. */
    private fun askNext() {
        val first = buildList { if (!TrackerService.allowed(this@MainActivity)) { add(Manifest.permission.ACCESS_FINE_LOCATION); add(Manifest.permission.ACCESS_COARSE_LOCATION) }; if (Build.VERSION.SDK_INT >= 33 && !granted(Manifest.permission.POST_NOTIFICATIONS)) add(Manifest.permission.POST_NOTIFICATIONS) }
        when {
            first.isNotEmpty() && !askedFirst -> { askedFirst = true; requestPermissions(first.toTypedArray(), LOCATION) }
            !TrackerService.allowed(this) -> startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
            !system<android.location.LocationManager>().isProviderEnabled(android.location.LocationManager.GPS_PROVIDER) -> startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
            Build.VERSION.SDK_INT >= 29 && !TrackerService.backgroundAllowed(this) -> if (!askedAlways) { askedAlways = true; requestPermissions(arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION), ALWAYS) } else startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
            !system<PowerManager>().isIgnoringBatteryOptimizations(packageName) -> try { @SuppressLint("BatteryLife") val i = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", packageName, null)); startActivity(i) } catch (_: ActivityNotFoundException) { }
        }
    }
    private var askedFirst = false
    private var askedAlways = false
    override fun onRequestPermissionsResult(code: Int, names: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, names, results)
        if (code == CAMERA) { camera?.let { if (granted(Manifest.permission.CAMERA)) it.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else it.deny() }; camera = null; return }
        TrackerService.start(this)
        if (TrackerService.allowed(this) && (code == LOCATION || code == ALWAYS)) askNext()
    }
    @Deprecated("enough for one picture") override fun onActivityResult(code: Int, result: Int, data: Intent?) {
        @Suppress("DEPRECATION") super.onActivityResult(code, result, data)
        if (code == FILES) { files?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data)); files = null }
    }

    /** Called by the page (src/transport2/device/tracker.ts) on a thread of the WebView. */
    inner class Bridge {
        @JavascriptInterface fun start(token: String, api: String, config: String) {
            if (!Regex("[0-9a-f]{64}").matches(token) || !Regex("https://[a-z0-9]+\\.supabase\\.co/functions/v1/transport-api").matches(api)) return
            val c = try { JSONObject(config) } catch (_: JSONException) { JSONObject() }
            Store.of(this@MainActivity).register(token, api, c.optInt("moving_seconds", 10), c.optInt("idle_seconds", 60))
            runOnUiThread { if (TrackerService.allowed(this@MainActivity)) TrackerService.start(this@MainActivity) else if (!askedFirst) askNext() }
        }
        @JavascriptInterface fun stop() { val s = Store.of(this@MainActivity); if (s.token != null) s.end(null); runOnUiThread { TrackerService.stop(this@MainActivity) } }
        @JavascriptInterface fun sync() = TrackerService.start(this@MainActivity, TrackerService.SYNC)
        @JavascriptInterface fun fixPermissions() = runOnUiThread { askNext() }
        @JavascriptInterface fun info(): String = JSONObject().put("platform", "Android " + Build.VERSION.RELEASE).put("model", (Build.MANUFACTURER + " " + Build.MODEL).replaceFirstChar { it.uppercase() }).put("version", "android " + BuildConfig.VERSION_NAME).toString()
        @JavascriptInterface fun status(): String {
            val s = Store.of(this@MainActivity); val t = TrackerService.state; val (percent, charging) = TrackerService.battery(this@MainActivity)
            return JSONObject().put("ended", if (s.token == null) s.ended ?: "" else "").put("gps", if (!TrackerService.allowed(this@MainActivity)) "blocked" else t.gps).put("fix", t.fix ?: JSONObject.NULL).put("queued", s.count())
                .put("lastSync", if (s.lastSync > 0) s.lastSync else JSONObject.NULL).put("online", t.online).put("error", t.error).put("battery", percent).put("charging", charging).put("background", TrackerService.backgroundAllowed(this@MainActivity)).put("trip", t.trip ?: JSONObject.NULL).toString()
        }
    }
    private companion object { const val CAMERA = 1; const val LOCATION = 2; const val ALWAYS = 3; const val FILES = 4 }
}
