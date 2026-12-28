package com.radx.busdevice

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.format.DateTimeParseException

/** What the phone remembers: the key of this bus, and every position the school has not confirmed yet. Both stay in the private storage of the app. */
class Store private constructor(context: Context) : SQLiteOpenHelper(context, "bus.db", null, 1) {
    private val prefs = context.getSharedPreferences("bus", Context.MODE_PRIVATE)

    var token: String?
        get() = prefs.getString("token", null)
        private set(v) { prefs.edit().putString("token", v).commit() }
    val api: String? get() = prefs.getString("api", null)
    val movingSeconds: Int get() = prefs.getInt("moving", 10)
    val idleSeconds: Int get() = prefs.getInt("idle", 60)
    /** Positions are kept only during a trip, and from shortly before the next planned one. */
    val tracking: Boolean get() { val from = prefs.getLong("from", 0); return prefs.getBoolean("track", true) || (from > 0 && System.currentTimeMillis() + skew >= from) }
    /** Why the school ended this device, until a new one is activated. */
    val ended: String? get() = prefs.getString("ended", null)
    var skew: Long
        get() = prefs.getLong("skew", 0)
        set(v) { prefs.edit().putLong("skew", v).apply() }
    var lastSync: Long
        get() = prefs.getLong("sync", 0)
        set(v) { prefs.edit().putLong("sync", v).apply() }

    fun register(newToken: String, api: String, config: JSONObject) {
        if (newToken != token) { clearQueue(); prefs.edit().remove("ended").remove("sync").commit() }
        prefs.edit().putString("api", api).commit()
        configure(config)
        token = newToken
    }
    fun configure(c: JSONObject) {
        val from = if (c.isNull("from")) 0L else try { instant(c.getString("from")).toEpochMilli() } catch (_: DateTimeParseException) { 0L }
        // a server that does not know about trips says nothing: then every position is kept, as before
        prefs.edit().putInt("moving", c.optInt("moving_seconds", 10).coerceIn(5, 120)).putInt("idle", c.optInt("idle_seconds", 60).coerceIn(15, 600)).putBoolean("track", c.optBoolean("track", true)).putLong("from", from).apply()
    }
    fun end(reason: String?) { clearQueue(); prefs.edit().remove("token").remove("sync").putString("ended", reason).commit() }

    override fun onCreate(db: SQLiteDatabase) = db.execSQL("create table points(id integer primary key autoincrement, body text not null)")
    override fun onUpgrade(db: SQLiteDatabase, from: Int, to: Int) = Unit

    @Synchronized fun add(point: JSONObject) {
        writableDatabase.insert("points", null, ContentValues().apply { put("body", point.toString()) })
        // about four days of driving; the oldest go first
        writableDatabase.execSQL("delete from points where id <= (select max(id) from points) - 40000")
    }
    @Synchronized fun take(max: Int): Pair<Long, JSONArray> {
        var last = 0L; val list = JSONArray()
        readableDatabase.rawQuery("select id, body from points order by id limit $max", null).use { while (it.moveToNext()) { last = it.getLong(0); list.put(JSONObject(it.getString(1))) } }
        return last to list
    }
    @Synchronized fun drop(upTo: Long) { writableDatabase.delete("points", "id <= ?", arrayOf(upTo.toString())) }
    @Synchronized fun count(): Int = readableDatabase.rawQuery("select count(*) from points", null).use { it.moveToFirst(); it.getInt(0) }
    @Synchronized private fun clearQueue() { writableDatabase.delete("points", null, null) }

    companion object {
        /** The times of the server always end in +00:00, which older Androids cannot read. */
        fun instant(s: String): Instant = Instant.parse(s.replace(Regex("([+-]\\d\\d:?\\d\\d)$"), "Z"))
        @Volatile private var one: Store? = null
        fun of(context: Context): Store = one ?: synchronized(this) { one ?: Store(context.applicationContext).also { one = it } }
    }
}

inline fun <reified T : Any> Context.system(): T = checkNotNull(getSystemService(T::class.java))
