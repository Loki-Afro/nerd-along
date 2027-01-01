package app.nerdalong.tests

import android.Manifest
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Parcel
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Configurator
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.google.android.gms.location.ActivityTransitionEvent
import com.google.android.gms.location.ActivityTransitionResult
import java.io.Closeable
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.regex.Pattern
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.FixMethodOrder
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters

/** Exercises the installed release APK. Fixtures exist only in this test APK. */
@RunWith(AndroidJUnit4::class)
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class NerdAlongAndroidTest {
  private val app = "app.placecompanion.prototype"
  private val title = "CI test station"
  private val hintId = "en:900001"
  private val timeout = 30_000L
  private lateinit var context: Context
  private lateinit var device: UiDevice
  private lateinit var notifications: NotificationManager

  @Before fun setUp() {
    context = InstrumentationRegistry.getInstrumentation().targetContext
    device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
    Configurator.getInstance().waitForIdleTimeout = 500
    notifications = context.getSystemService(NotificationManager::class.java)
    device.wakeUp()
    device.executeShellCommand("wm dismiss-keyguard")
    launch()
    notifications.cancelAll()
  }

  @After fun restoreDevice() {
    device.executeShellCommand("cmd deviceidle unforce")
    device.executeShellCommand("dumpsys battery reset")
    device.executeShellCommand("cmd statusbar collapse")
    device.wakeUp()
    device.executeShellCommand("wm dismiss-keyguard")
    notifications.cancelAll()
  }

  @Test fun test01_permissionIsRequestedOnlyAfterOptInAndDenialLeavesItOff() {
    assertEquals(PackageManager.PERMISSION_DENIED, context.checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION))
    openActivitySettings()
    assertFalse(toggle("Automatic detection").isChecked)
    assertFalse(device.hasObject(By.res(Pattern.compile(".*:id/permission_message"))))
    toggle("Automatic detection").click()
    find(By.res(Pattern.compile(".*:id/permission_deny_button"))).click()
    find(By.res("android", "button1")).click()
    await("denial leaves detection off") { !toggle("Automatic detection").isChecked }
    toggle("Automatic detection").click()
    find(By.res(Pattern.compile(".*:id/permission_allow_button"))).click()
    await("permission enables detection") { toggle("Automatic detection").isChecked }
    for (label in listOf("Stationary", "Walking", "Unknown")) assertTrue(label, toggle(label).isChecked)
    for (label in listOf("Running", "Cycling", "In a vehicle")) assertFalse(label, toggle(label).isChecked)
  }

  @Test fun test02_nativeTransitionsUpdateLiveUIAndAreIgnoredAfterOptOut() {
    device.executeShellCommand("pm grant $app android.permission.ACTIVITY_RECOGNITION")
    openActivitySettings()
    if (!toggle("Automatic detection").isChecked) toggle("Automatic detection").click()
    await("detection enabled") { toggle("Automatic detection").isChecked }
    val activities = listOf(Triple(3, "stationary", "Stationary"), Triple(7, "walking", "Walking"),
      Triple(8, "running", "Running"), Triple(1, "cycling", "Cycling"), Triple(0, "vehicle", "In a vehicle"))
    for ((kind, stored, label) in activities) {
      transition(kind to 0)
      await("$stored persisted") { activityPreferences().getString("activity", "") == stored }
      await("$label displayed") { activityLabel(label) }
    }
    transition(0 to 1)
    await("exit restores Unknown") { activityLabel("Unknown") }
    transition(7 to 0, 1 to 1)
    await("unrelated exit preserves walking") { activityLabel("Walking") }
    toggle("Automatic detection").click()
    await("opt-out completed") { !toggle("Automatic detection").isChecked }
    transition(1 to 0)
    assertEquals("unknown", activityPreferences().getString("activity", ""))
  }

  @Test fun test03_nativeBackReturnsThroughSubpagesAndTabs() {
    listOf("Nerd Along", "Downloads", "History", "Settings").forEach(::tab)
    for (label in listOf("History", "Downloads", "Nerd Along")) {
      device.pressBack()
      await("Back to $label") { find(By.desc(label)).isSelected }
    }
    openActivitySettings()
    device.pressBack()
    find(By.desc("Activity detection").clazz("android.widget.Button"))
  }

  @Test fun test04_sensitivityActionOpensSettingsAndLeavesHintUnread() {
    seedHint()
    device.pressHome()
    postHint()
    notificationAction("Sensitivity")
    await("Sensitivity opens Settings") { find(By.desc("Settings")).isSelected }
    assertTrue(isUnread())
  }

  @Test fun test05_snoozeActionPersistsIntervalAndLeavesHintUnread() {
    seedHint()
    device.pressHome()
    postHint()
    val before = System.currentTimeMillis()
    notificationAction("Snooze")
    await("snooze persisted") { stateNumber("snoozeUntil") > before }
    val until = stateNumber("snoozeUntil")
    assertTrue(until >= before + 29 * 60_000)
    assertTrue(until <= System.currentTimeMillis() + 30 * 60_000)
    assertTrue(isUnread())
    launch()
    assertEquals(until, stateNumber("snoozeUntil"))
  }

  @Test fun test06_swipingNotificationLeavesHintUnread() {
    seedHint()
    device.pressHome()
    postHint()
    device.openNotification()
    val bounds = find(By.text(title)).visibleBounds
    device.swipe(30, bounds.centerY(), device.displayWidth - 5, bounds.centerY(), 20)
    await("notification dismissed by swipe") { activeHint() == null }
    assertTrue(isUnread())
    device.pressBack()
  }

  @Test fun test07_openingNotificationMarksHintRead() {
    seedHint()
    device.pressHome()
    postHint()
    device.openNotification()
    find(By.text(title)).click()
    await("opening marks the hint read") { !isUnread() }
    find(By.text(title))
    device.pressBack()
  }

  @Test fun test08_backgroundHintSurvivesScreenOffAndForcedDoze() {
    seedHint()
    device.pressHome()
    postHint()
    device.sleep()
    device.executeShellCommand("dumpsys battery unplug")
    val result = device.executeShellCommand("cmd deviceidle force-idle")
    assertEquals("Doze must actually be entered: $result", "IDLE", device.executeShellCommand("cmd deviceidle get deep").trim())
    assertNotNull(activeHint())
    assertTrue(isUnread())
    device.executeShellCommand("cmd deviceidle unforce")
    device.wakeUp()
    device.executeShellCommand("wm dismiss-keyguard")
    notificationAction("Sensitivity")
    await("notification action after Doze") { find(By.desc("Settings")).isSelected }
    assertTrue(isUnread())
  }

  private fun launch() {
    device.executeShellCommand("cmd statusbar collapse")
    val intent = requireNotNull(context.packageManager.getLaunchIntentForPackage(app))
    context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    find(By.desc("Settings"))
  }

  private fun find(selector: BySelector): UiObject2 {
    val deadline = SystemClock.uptimeMillis() + timeout
    do {
      device.wait(Until.findObject(selector), 500)?.let { return it }
      // Dismiss only unrelated cold-emulator ANRs, never a Nerd Along failure.
      device.findObject(By.text(Pattern.compile("(?s)^(System UI|Digital Wellbeing).*responding.*$")))?.let {
        android.util.Log.w("NerdAlongTests", "Dismissing emulator dialog: ${it.text}")
        device.findObject(By.text("Close app"))?.click()
      }
    } while (SystemClock.uptimeMillis() < deadline)
    throw AssertionError("Missing UI element: $selector")
  }

  private fun tab(name: String) = find(By.desc(name)).click()
  private fun toggle(name: String) = find(By.desc(name).clazz("android.widget.Switch"))
  private fun openActivitySettings() { tab("Settings"); find(By.desc("Activity detection")).click(); toggle("Automatic detection") }
  private fun activityPreferences() = context.getSharedPreferences("nerd-along-activity", Context.MODE_PRIVATE)

  private fun activityLabel(label: String): Boolean {
    val y = device.findObject(By.text("Current activity"))?.visibleBounds?.centerY() ?: return false
    return device.findObjects(By.text(label)).any { kotlin.math.abs(it.visibleBounds.centerY() - y) < 10 }
  }

  private fun transition(vararg pairs: Pair<Int, Int>) {
    val now = SystemClock.elapsedRealtimeNanos()
    val events = pairs.mapIndexed { index, (kind, change) -> ActivityTransitionEvent(kind, change, now + index) }
    val parcel = Parcel.obtain()
    ActivityTransitionResult(events).writeToParcel(parcel, 0)
    val bytes = parcel.marshall()
    parcel.recycle()
    val intent = Intent("app.nerdalong.ACTIVITY_TRANSITION").setClassName(app, "app.nerdalong.activity.ActivityReceiver")
      .putExtra("com.google.android.location.internal.EXTRA_ACTIVITY_TRANSITION_RESULT", bytes)
    val delivered = CountDownLatch(1)
    context.sendOrderedBroadcast(intent, null, object : BroadcastReceiver() {
      override fun onReceive(context: Context, intent: Intent) { delivered.countDown() }
    }, null, 0, null, null)
    assertTrue("Transition broadcast must finish", delivered.await(10, TimeUnit.SECONDS))
  }

  private fun seedHint() {
    device.executeShellCommand("pm grant $app android.permission.POST_NOTIFICATIONS")
    TestDatabase().use { db ->
      val settings = JSONObject().put("snoozeMinutes", 30).put("language", "en").put("activity", JSONObject().put("enabled", false))
      db.exec("INSERT OR REPLACE INTO state VALUES ('settings', ?)", settings.toString())
      db.exec("INSERT OR REPLACE INTO state VALUES ('session', 'null')")
      db.exec("INSERT OR REPLACE INTO state VALUES ('snoozeUntil', '0')")
      val article = JSONObject().put("id", hintId).put("title", title).put("language", "en")
        .put("extract", "A station created for automated testing.").put("url", "https://example.org/station")
        .put("point", JSONObject().put("latitude", 51.68).put("longitude", 11.55))
      val hint = JSONObject().put("id", hintId).put("article", article).put("text", "A station created for automated testing.")
        .put("origin", "offline").put("narrated", false).put("distance", 0).put("timestamp", System.currentTimeMillis())
      db.exec("INSERT OR REPLACE INTO hints (id, article_id, fact, created, data, read_at) VALUES (?, ?, ?, ?, ?, NULL)",
        hintId, hintId, "ci test station", System.currentTimeMillis(), hint.toString())
    }
    device.pressHome()
    launch() // Reload real persisted settings before background notification tests.
    tab("Nerd Along")
  }

  private fun isUnread() = TestDatabase().use { requireNotNull(it.first("SELECT read_at FROM hints WHERE id = ?", hintId))[0] == null }
  private fun stateNumber(key: String) = TestDatabase().use { it.first("SELECT value FROM state WHERE key = ?", key)?.get(0)?.toString()?.toLong() ?: 0L }
  private fun activeHint() = notifications.activeNotifications.firstOrNull { it.tag == "hint-$hintId" }

  private fun notificationAction(label: String) {
    device.openNotification()
    find(By.text(title))
    val action = By.text(Pattern.compile("(?i)$label"))
    if (!device.hasObject(action)) device.findObject(By.res("android", "expand_button"))?.click()
    find(action).click()
  }

  // Test-only adapters use classes from the installed APK, avoiding production test hooks.
  private fun expo(name: String) = context.classLoader.loadClass(name)
  private fun Class<*>.construct(vararg args: Any?): Any = requireNotNull(constructors.singleOrNull { it.parameterCount == args.size }) {
    "Expected one $name constructor with ${args.size} arguments in the installed APK"
  }.newInstance(*args)
  private fun Any.call(name: String, vararg args: Any?): Any? = requireNotNull(javaClass.methods
    .singleOrNull { it.name == name && it.parameterCount == args.size }) {
      "Expected one ${javaClass.name}.$name method with ${args.size} arguments in the installed APK"
    }.invoke(this, *args)

  private fun postHint() {
    val action = expo("expo.modules.notifications.notifications.model.NotificationAction")
    val actions = listOf(action.construct("play-place-hint", "Play hint", true),
      action.construct("snooze-place-hints", "Snooze", false), action.construct("place-settings", "Sensitivity", true))
    val category = expo("expo.modules.notifications.notifications.model.NotificationCategory").construct("place-audio", actions)
    expo("expo.modules.notifications.service.delegates.SharedPreferencesNotificationCategoriesStore")
      .construct(context).call("saveNotificationCategory", category)
    val builder = expo("expo.modules.notifications.notifications.model.NotificationContent\$Builder").construct()
    builder.call("setTitle", title)
    builder.call("setText", "A station created for automated testing.")
    builder.call("setBody", JSONObject().put("hintId", hintId))
    builder.call("setCategoryId", "place-audio")
    builder.call("setAutoDismiss", true)
    val request = expo("expo.modules.notifications.notifications.model.NotificationRequest").construct("hint-$hintId", builder.call("build"), null)
    val notification = expo("expo.modules.notifications.notifications.model.Notification").construct(request)
    val companion = requireNotNull(expo("expo.modules.notifications.service.NotificationsService").getField("Companion").get(null))
    companion.call("present", context, notification, null, null)
    await("Expo notification posted") { activeHint() != null }
    val posted = requireNotNull(activeHint()).notification
    assertEquals(3, posted.actions.size)
    val glasses = context.resources.getIdentifier("notification_icon", "drawable", app)
    assertNotEquals(0, glasses)
    assertEquals(glasses, posted.smallIcon.resId)
  }

  /** Use Expo's SQLite engine. A second SQLite engine in the same process can break file locking. */
  private inner class TestDatabase : Closeable {
    private val binding = expo("expo.modules.sqlite.NativeDatabaseBinding").construct()
    init {
      assertEquals(0, binding.call("sqlite3_open", File(context.filesDir, "SQLite/place-companion.db").path))
      assertEquals(0, binding.call("sqlite3_exec", "PRAGMA busy_timeout = 5000"))
    }
    fun exec(sql: String, vararg args: Any?) { query(sql, *args) }
    fun first(sql: String, vararg args: Any?) = query(sql, *args)
    private fun query(sql: String, vararg args: Any?): List<*>? {
      val statement = expo("expo.modules.sqlite.NativeStatementBinding").construct()
      try {
        assertEquals(0, binding.call("sqlite3_prepare_v2", sql, statement))
        args.forEachIndexed { index, value -> assertEquals(0, statement.call("bindStatementParam", index + 1, value)) }
        val result = statement.call("sqlite3_step") as Int
        assertTrue("SQLite step must succeed: $result", result == 100 || result == 101)
        return if (result == 100) statement.call("getColumnValues") as List<*> else null
      } finally { statement.call("sqlite3_finalize"); statement.call("close") }
    }
    override fun close() { assertEquals(0, binding.call("sqlite3_close")); binding.call("close") }
  }

  private fun await(message: String, condition: () -> Boolean) {
    val deadline = SystemClock.uptimeMillis() + timeout
    do { if (condition()) return; SystemClock.sleep(100) } while (SystemClock.uptimeMillis() < deadline)
    fail("Timed out: $message")
  }
}
