package dev.zylo.eye

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Android `specialUse` foreground service keeping active generation SSE streams alive
 * during screen-off / brief backgrounding via a bounded PARTIAL_WAKE_LOCK.
 * Also hosts a quiet Observer-voice notification channel for M3 completion/thermal cues.
 */
class ZyloForegroundService : Service() {
    companion object {
        const val CHANNEL_ID = "zylo_stream_channel"
        const val OBSERVER_CHANNEL_ID = "zylo_observer_channel"
        const val NOTIFICATION_ID = 2041
        const val OBSERVER_NOTIFICATION_ID = 2042
        const val ACTION_START = "dev.zylo.eye.ACTION_START_STREAM"
        const val ACTION_STOP = "dev.zylo.eye.ACTION_STOP_STREAM"
        const val EXTRA_TITLE = "title"
        const val EXTRA_TEXT = "text"
        private const val WAKE_LOCK_TIMEOUT_MS = 15L * 60L * 1000L // 15 min safety cap

        fun postObserverNotice(context: Context, title: String, text: String): Boolean {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
                PackageManager.PERMISSION_GRANTED
            ) {
                return false
            }
            return try {
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                    ?: return false
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                    nm.getNotificationChannel(OBSERVER_CHANNEL_ID) == null
                ) {
                    val ch = NotificationChannel(
                        OBSERVER_CHANNEL_ID,
                        "Ledger status",
                        NotificationManager.IMPORTANCE_LOW,
                    ).apply {
                        description = "Quiet status updates for completed turns, packs, and thermal shifts."
                        setShowBadge(false)
                        enableLights(false)
                        enableVibration(false)
                    }
                    nm.createNotificationChannel(ch)
                }
                val notice = NotificationCompat.Builder(context, OBSERVER_CHANNEL_ID)
                    .setContentTitle(title.take(80))
                    .setContentText(text.take(200))
                    .setSmallIcon(R.drawable.ic_stat_zylo)
                    .setAutoCancel(true)
                    .setSilent(true)
                    .setPriority(NotificationCompat.PRIORITY_LOW)
                    .setCategory(NotificationCompat.CATEGORY_STATUS)
                    .build()
                nm.notify(OBSERVER_NOTIFICATION_ID, notice)
                true
            } catch (_: Throwable) {
                false
            }
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                releaseWakeLock()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            else -> {
                val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Zylo active stream"
                val text = intent?.getStringExtra(EXTRA_TEXT) ?: "Receiving response on device."
                val notification = buildNotification(title, text)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE,
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }
                acquireWakeLock()
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        releaseWakeLock()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val ch = NotificationChannel(
            CHANNEL_ID,
            "Active streams",
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = "Keeps active local or remote generation streams alive while screen is off."
            setShowBadge(false)
            enableLights(false)
            enableVibration(false)
        }
        nm.createNotificationChannel(ch)
    }

    private fun buildNotification(title: String, text: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_stat_zylo)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .build()
    }

    private fun acquireWakeLock() {
        val existing = wakeLock
        if (existing != null && existing.isHeld) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "zylo:stream_wakelock").apply {
            setReferenceCounted(false)
            acquire(WAKE_LOCK_TIMEOUT_MS)
        }
    }

    private fun releaseWakeLock() {
        val wl = wakeLock ?: return
        try {
            if (wl.isHeld) wl.release()
        } catch (_: Throwable) {
            // Ignore double-release.
        }
        wakeLock = null
    }
}
