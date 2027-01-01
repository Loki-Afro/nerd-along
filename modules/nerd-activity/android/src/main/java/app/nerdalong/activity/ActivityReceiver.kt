package app.nerdalong.activity

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.location.ActivityTransition
import com.google.android.gms.location.ActivityTransitionResult
import com.google.android.gms.location.DetectedActivity

internal object ActivityState {
  const val ACTION = "app.nerdalong.ACTIVITY_TRANSITION"
  fun preferences(context: Context) = context.getSharedPreferences("nerd-along-activity", Context.MODE_PRIVATE)
  fun boot(context: Context) = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)
  fun permitted(context: Context) = Build.VERSION.SDK_INT < 29 ||
    ContextCompat.checkSelfPermission(context, Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED
  fun supported(context: Context) =
    GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS

  fun status(context: Context): Map<String, Any> {
    val prefs = preferences(context)
    val permission = permitted(context)
    val supported = supported(context)
    val enabled = prefs.getBoolean("enabled", false) && prefs.getInt("boot", -2) == boot(context) && permission && supported
    return mapOf(
      "permission" to permission, "supported" to supported, "enabled" to enabled,
      "activity" to if (enabled) (prefs.getString("activity", "unknown") ?: "unknown") else "unknown"
    )
  }

  fun name(type: Int) = when (type) {
    DetectedActivity.STILL -> "stationary"
    DetectedActivity.WALKING -> "walking"
    DetectedActivity.RUNNING -> "running"
    DetectedActivity.ON_BICYCLE -> "cycling"
    DetectedActivity.IN_VEHICLE -> "vehicle"
    else -> "unknown"
  }
}

class ActivityReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != ActivityState.ACTION || !ActivityState.permitted(context)) return
    val prefs = ActivityState.preferences(context)
    if (!prefs.getBoolean("enabled", false)) return
    val result = ActivityTransitionResult.extractResult(intent) ?: return
    var activity = prefs.getString("activity", "unknown") ?: "unknown"
    for (event in result.transitionEvents) {
      val next = ActivityState.name(event.activityType)
      if (event.transitionType == ActivityTransition.ACTIVITY_TRANSITION_ENTER) activity = next
      else if (activity == next) activity = "unknown"
    }
    prefs.edit().putString("activity", activity).putInt("boot", ActivityState.boot(context)).apply()
  }
}
