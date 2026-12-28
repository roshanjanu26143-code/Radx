package com.radx.busdevice

import android.Manifest
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Follows the GPS also while the screen is off, keeps every position, and sends them in batches. It runs as long as this phone belongs to a bus. */
class TrackerService : Service(), LocationListener {
    private lateinit var store: Store
    private lateinit var locations: LocationManager
    private var worker: ScheduledExecutorService? = null
    private var wake: PowerManager.WakeLock? = null
    private var network: ConnectivityManager.NetworkCallback? = null
    private var kept: Location? = null
    private var keptAt = 0L
    private var pause = 0L
    private var following: Boolean? = null
    @Volatile private var nextTry = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        store = Store.of(this)
        if (store.token == null || !allowed(this)) { stopSelf(); return START_NOT_STICKY }
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(1, notice(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION) else startForeground(1, notice())
        } catch (e: RuntimeException) { // the system refuses a start from the background without "Allow all the time"
            Log.w(TAG, "start refused", e); stopSelf(); return START_NOT_STICKY
        }
        if (worker == null) begin()
        if (intent?.action == SYNC) { nextTry = 0; worker?.execute(::send) }
        return START_STICKY
    }

    @SuppressLint("MissingPermission", "WakelockTimeout")
    private fun begin() {
        state.running = true
        locations = system<LocationManager>()
        wake = system<PowerManager>().newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "radx:bus").apply { acquire() }
        state.gps = if (locations.isProviderEnabled(LocationManager.GPS_PROVIDER)) "starting" else "off"
        // The satellite receiver only: a guess from the mobile network is not a place on a road.
        follow()
        network = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(n: Network) { state.online = true; nextTry = 0; worker?.execute(::send) }
            override fun onLost(n: Network) { state.online = online() }
        }.also { system<ConnectivityManager>().registerDefaultNetworkCallback(it) }
        state.online = online()
        worker = Executors.newSingleThreadScheduledExecutor().apply { scheduleWithFixedDelay(::beat, 1, 5, TimeUnit.SECONDS) }
    }

    /** Between trips the receiver rests most of the time: it only has to show that it works. */
    @SuppressLint("MissingPermission")
    private fun follow() {
        val now = store.tracking
        if (now != following) { following = now; locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, if (now) 2000L else 30_000L, 0f, this, Looper.getMainLooper()) }
    }

    override fun onDestroy() {
        if (worker != null) {
            worker?.shutdownNow(); worker = null
            locations.removeUpdates(this)
            network?.let { system<ConnectivityManager>().unregisterNetworkCallback(it) }
            wake?.release()
        }
        state.running = false
        super.onDestroy()
    }

    // ---- GPS ----
    override fun onLocationChanged(l: Location) {
        val now = System.currentTimeMillis(); val accuracy = if (l.hasAccuracy()) l.accuracy else 50f
        val speed = if (l.hasSpeed()) (l.speed * 36).roundToInt() / 10.0 else null
        state.gps = if (accuracy > 100) "weak" else "ok"
        state.fix = JSONObject().put("lat", l.latitude).put("lng", l.longitude).put("accuracy", accuracy.roundToInt()).put("speed", speed ?: JSONObject.NULL).put("at", now); state.fixAt = now
        if (accuracy > 200 || (Build.VERSION.SDK_INT >= 31 && l.isMock) || (Build.VERSION.SDK_INT < 31 && @Suppress("DEPRECATION") l.isFromMockProvider)) return
        if (!store.tracking) return // no trip: where the bus is stays on this phone
        val before = kept; val moving = (speed ?: 0.0) >= 5 || before == null || before.distanceTo(l) > max(40f, accuracy)
        if (before != null && now - keptAt < (if (moving) store.movingSeconds else store.idleSeconds) * 1000L - 500) return
        kept = l; keptAt = now
        val point = JSONObject().put("lat", l.latitude).put("lng", l.longitude).put("speed", speed ?: JSONObject.NULL).put("heading", if (l.hasBearing()) l.bearing.roundToInt() % 360 else JSONObject.NULL).put("accuracy", accuracy.roundToInt()).put("t", now + store.skew)
        worker?.execute { store.add(point); send() }
    }
    override fun onProviderEnabled(provider: String) { state.gps = "searching" }
    override fun onProviderDisabled(provider: String) { state.gps = "off" }
    @Deprecated("needed below Android 10") override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) = Unit

    // ---- sending ----
    private fun beat() {
        try {
            if (store.tracking != following) Handler(Looper.getMainLooper()).post { if (worker != null) follow() }
            if (state.gps == "ok" && System.currentTimeMillis() - state.fixAt > 90_000) state.gps = "searching"
            if (state.gps == "starting" && System.currentTimeMillis() - state.startedAt > 30_000) state.gps = "searching"
            if (System.currentTimeMillis() - store.lastSync > store.idleSeconds * 1000L || store.count() > 0) send()
            system<NotificationManager>().notify(1, notice())
        } catch (e: Exception) { Log.w(TAG, "beat", e) } // one failure must not end the schedule
    }

    /** Positions leave the phone's memory only after the school confirmed them. */
    private fun send() {
        if (System.currentTimeMillis() < nextTry) return
        val token = store.token ?: return; val api = store.api ?: return
        try {
            do {
                val (last, points) = store.take(200); val waiting = store.count()
                val body = JSONObject().put("action", "device_sync").put("points", points).put("status", health(max(0, waiting - points.length())))
                val (status, answer) = post(api, token, body)
                if (status == 401) { end(answer.optString("error", "This device is not registered.")); return }
                if (status != 200) throw IOException("$status ${answer.optString("error")}")
                if (points.length() > 0) store.drop(last)
                val now = System.currentTimeMillis(); val off = Store.instant(answer.getString("now")).toEpochMilli() - now
                store.skew = if (abs(off) > 20_000) off else 0; store.lastSync = now; pause = 0; nextTry = now + 4000; state.online = true; state.error = ""
                state.trip = answer.optJSONObject("trip")
                answer.optJSONObject("config")?.let(store::configure)
            } while (points.length() == 200)
        } catch (e: IOException) {
            pause = min(120_000L, max(5000L, pause * 2)); nextTry = System.currentTimeMillis() + pause; state.online = online()
            state.error = if (state.online) "The school's server cannot be reached. The phone keeps trying." else ""
        }
    }
    private fun post(api: String, token: String, body: JSONObject): Pair<Int, JSONObject> {
        val c = URL(api).openConnection() as HttpURLConnection
        try {
            c.requestMethod = "POST"; c.connectTimeout = 15_000; c.readTimeout = 25_000; c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json"); c.setRequestProperty("x-transport-token", token)
            c.outputStream.use { it.write(body.toString().toByteArray()) }
            val status = c.responseCode; val text = (if (status < 400) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: "{}"
            return status to try { JSONObject(text) } catch (e: org.json.JSONException) { throw IOException("unreadable answer", e) }
        } finally { c.disconnect() }
    }
    private fun health(queued: Int): JSONObject {
        val (percent, charging) = battery(this)
        return JSONObject().put("battery", percent).put("charging", charging).put("queued", queued).put("gps", state.gps).put("network", if (state.online) "online" else "offline").put("background", backgroundAllowed(this)).put("version", "android " + BuildConfig.VERSION_NAME)
    }
    /** The school revoked or replaced this phone: its key and everything still waiting are removed. */
    private fun end(reason: String) { store.end(reason); state.trip = null; stopSelf() }

    private fun online(): Boolean { val m = system<ConnectivityManager>(); return m.getNetworkCapabilities(m.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true }

    private fun notice(): Notification {
        val m = system<NotificationManager>()
        m.createNotificationChannel(NotificationChannel("location", getString(R.string.channel), NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val text = getString(if (state.gps == "off" || state.gps == "searching") R.string.no_gps else if (!state.online) R.string.offline else R.string.running)
        return Notification.Builder(this, "location").setSmallIcon(R.drawable.notify).setContentTitle(getString(R.string.app_name)).setContentText(text).setContentIntent(open).setOngoing(true).setOnlyAlertOnce(true).build()
    }

    /** Shown by the page inside the app. */
    class State {
        @Volatile var running = false
        @Volatile var gps = "starting"
        @Volatile var fix: JSONObject? = null
        @Volatile var fixAt = 0L
        @Volatile var online = true
        @Volatile var error = ""
        @Volatile var trip: JSONObject? = null
        val startedAt = System.currentTimeMillis()
    }

    companion object {
        private const val TAG = "RadxBus"
        const val SYNC = "com.radx.busdevice.SYNC"
        val state = State()

        fun allowed(c: Context) = c.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        fun backgroundAllowed(c: Context) = allowed(c) && (Build.VERSION.SDK_INT < 29 || c.checkSelfPermission(Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED)
        fun battery(c: Context): Pair<Int, Boolean> {
            val i = c.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return 0 to false
            return i.getIntExtra(BatteryManager.EXTRA_LEVEL, 0) * 100 / max(1, i.getIntExtra(BatteryManager.EXTRA_SCALE, 100)) to (i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0)
        }
        fun start(c: Context, action: String? = null) {
            if (Store.of(c).token == null || !allowed(c)) return
            try { c.startForegroundService(Intent(c, TrackerService::class.java).setAction(action)) } catch (e: RuntimeException) { Log.w(TAG, "service not started", e) }
        }
        fun stop(c: Context) { c.stopService(Intent(c, TrackerService::class.java)) }
    }
}
