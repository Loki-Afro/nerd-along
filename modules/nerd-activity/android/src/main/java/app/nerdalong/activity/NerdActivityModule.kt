package app.nerdalong.activity

import android.app.PendingIntent
import android.content.Intent
import android.content.SharedPreferences
import android.os.Build
import com.google.android.gms.location.ActivityRecognition
import com.google.android.gms.location.ActivityTransition
import com.google.android.gms.location.ActivityTransitionRequest
import com.google.android.gms.location.DetectedActivity
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class NerdActivityModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext)
  private val changes = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
    if (key == "activity" || key == "enabled") sendEvent("onActivityChanged", ActivityState.status(context))
  }

  private fun pending(): PendingIntent {
    val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
    return PendingIntent.getBroadcast(context, 0,
      Intent(context, ActivityReceiver::class.java).setAction(ActivityState.ACTION),
      PendingIntent.FLAG_UPDATE_CURRENT or mutable)
  }

  override fun definition() = ModuleDefinition {
    Name("NerdActivity")
    Events("onActivityChanged")
    Function("getStatus") { ActivityState.status(context) }
    OnStartObserving { ActivityState.preferences(context).registerOnSharedPreferenceChangeListener(changes) }
    OnStopObserving { ActivityState.preferences(context).unregisterOnSharedPreferenceChangeListener(changes) }
    OnDestroy {
      appContext.reactContext?.let { ActivityState.preferences(it).unregisterOnSharedPreferenceChangeListener(changes) }
    }

    AsyncFunction("start") { promise: Promise ->
      if (!ActivityState.permitted(context)) {
        promise.reject("E_PERMISSION", "Allow physical activity access to enable automatic detection.", null)
        return@AsyncFunction
      }
      if (!ActivityState.supported(context)) {
        promise.reject("E_UNAVAILABLE", "Activity detection requires available Google Play services.", null)
        return@AsyncFunction
      }
      val prefs = ActivityState.preferences(context)
      val edit = prefs.edit().putBoolean("enabled", true).putInt("boot", ActivityState.boot(context))
      if (!prefs.getBoolean("enabled", false) || prefs.getInt("boot", -2) != ActivityState.boot(context)) {
        edit.putString("activity", "unknown")
      }
      edit.apply()
      val types = listOf(DetectedActivity.STILL, DetectedActivity.WALKING, DetectedActivity.RUNNING,
        DetectedActivity.ON_BICYCLE, DetectedActivity.IN_VEHICLE)
      val transitions = types.flatMap { type ->
        listOf(ActivityTransition.ACTIVITY_TRANSITION_ENTER, ActivityTransition.ACTIVITY_TRANSITION_EXIT).map { transition ->
          ActivityTransition.Builder().setActivityType(type).setActivityTransition(transition).build()
        }
      }
      try {
        ActivityRecognition.getClient(context).requestActivityTransitionUpdates(ActivityTransitionRequest(transitions), pending())
          .addOnSuccessListener { promise.resolve(null) }
          .addOnFailureListener { error ->
            prefs.edit().putBoolean("enabled", false).putString("activity", "unknown").apply()
            promise.reject("E_ACTIVITY", error.message ?: "Could not start activity detection.", error)
          }
      } catch (error: Exception) {
        prefs.edit().putBoolean("enabled", false).putString("activity", "unknown").apply()
        promise.reject("E_ACTIVITY", error.message ?: "Could not start activity detection.", error)
      }
    }

    AsyncFunction("stop") { promise: Promise ->
      ActivityState.preferences(context).edit().putBoolean("enabled", false).putString("activity", "unknown").apply()
      val intent = pending()
      try {
        ActivityRecognition.getClient(context).removeActivityTransitionUpdates(intent).addOnCompleteListener {
          intent.cancel()
          promise.resolve(null)
        }
      } catch (_: Exception) {
        intent.cancel()
        promise.resolve(null)
      }
    }
  }
}
