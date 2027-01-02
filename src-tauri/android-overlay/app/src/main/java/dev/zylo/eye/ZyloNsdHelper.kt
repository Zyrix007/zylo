package dev.zylo.eye

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.os.Build
import app.tauri.plugin.JSObject

/**
 * Android `NsdManager` helper advertising & discovering `_zylo._tcp.` on the local LAN
 * for read-only Zylo Live Broadcast sessions (T2). Zero story semantics.
 */
class ZyloNsdHelper(
    context: Context,
    private val onPeerEvent: (String, JSObject) -> Unit,
) {
    companion object {
        const val SERVICE_TYPE = "_zylo._tcp."
    }

    private val nsd: NsdManager? = try {
        context.getSystemService(Context.NSD_SERVICE) as? NsdManager
    } catch (_: Throwable) {
        null
    }

    private var regListener: NsdManager.RegistrationListener? = null
    private var discListener: NsdManager.DiscoveryListener? = null
    private val mainExecutor = androidx.core.content.ContextCompat.getMainExecutor(context)

    fun register(serviceName: String, port: Int): Boolean {
        val mgr = nsd ?: return false
        unregister()
        return try {
            val info = NsdServiceInfo().apply {
                this.serviceName = serviceName.take(48).ifBlank { "Zylo Live" }
                this.serviceType = SERVICE_TYPE
                this.port = port
            }
            val listener = object : NsdManager.RegistrationListener {
                override fun onServiceRegistered(serviceInfo: NsdServiceInfo) {
                    onPeerEvent("zylo://lan-peer", JSObject().apply {
                        put("kind", "registered")
                        put("name", serviceInfo.serviceName)
                        put("port", port)
                    })
                }
                override fun onRegistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {
                    onPeerEvent("zylo://lan-peer", JSObject().apply {
                        put("kind", "error")
                        put("message", "NSD registration failed (code $errorCode).")
                    })
                }
                override fun onServiceUnregistered(serviceInfo: NsdServiceInfo) {
                    onPeerEvent("zylo://lan-peer", JSObject().apply {
                        put("kind", "unregistered")
                        put("name", serviceInfo.serviceName)
                    })
                }
                override fun onUnregistrationFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
            }
            regListener = listener
            mgr.registerService(info, NsdManager.PROTOCOL_DNS_SD, listener)
            true
        } catch (_: Throwable) {
            regListener = null
            false
        }
    }

    fun unregister() {
        val mgr = nsd ?: return
        val listener = regListener ?: return
        regListener = null
        try {
            mgr.unregisterService(listener)
        } catch (_: Throwable) {
        }
    }

    fun startDiscovery(): Boolean {
        val mgr = nsd ?: return false
        stopDiscovery()
        return try {
            val listener = object : NsdManager.DiscoveryListener {
                override fun onDiscoveryStarted(regType: String) {}
                override fun onServiceFound(service: NsdServiceInfo) {
                    if (!service.serviceType.contains("_zylo._tcp")) return
                    onPeerEvent("zylo://lan-peer", JSObject().apply {
                        put("status", "found")
                        put("name", service.serviceName)
                    })
                    resolvePeer(mgr, service)
                }
                override fun onServiceLost(service: NsdServiceInfo) {
                    onPeerEvent("zylo://lan-peer", JSObject().apply {
                        put("status", "lost")
                        put("name", service.serviceName)
                    })
                }
                override fun onDiscoveryStopped(serviceType: String) {}
                override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {
                    stopDiscovery()
                }
                override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
            }
            discListener = listener
            mgr.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, listener)
            true
        } catch (_: Throwable) {
            discListener = null
            false
        }
    }

    private fun resolvePeer(mgr: NsdManager, service: NsdServiceInfo) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                mgr.registerServiceInfoCallback(
                    service,
                    mainExecutor,
                    object : NsdManager.ServiceInfoCallback {
                        override fun onServiceInfoCallbackRegistrationFailed(errorCode: Int) {}
                        override fun onServiceUpdated(serviceInfo: NsdServiceInfo) {
                            val host = serviceInfo.hostAddresses.firstOrNull()?.hostAddress ?: return
                            onPeerEvent("zylo://lan-peer", JSObject().apply {
                                put("status", "resolved")
                                put("name", serviceInfo.serviceName)
                                put("host", host)
                                put("port", serviceInfo.port)
                            })
                            try { mgr.unregisterServiceInfoCallback(this) } catch (_: Throwable) {}
                        }
                        override fun onServiceLost() {}
                        override fun onServiceInfoCallbackUnregistered() {}
                    },
                )
            } else {
                @Suppress("DEPRECATION")
                mgr.resolveService(service, object : NsdManager.ResolveListener {
                    override fun onResolveFailed(serviceInfo: NsdServiceInfo, errorCode: Int) {}
                    override fun onServiceResolved(serviceInfo: NsdServiceInfo) {
                        @Suppress("DEPRECATION")
                        val host = serviceInfo.host?.hostAddress ?: return
                        onPeerEvent("zylo://lan-peer", JSObject().apply {
                            put("status", "resolved")
                            put("name", serviceInfo.serviceName)
                            put("host", host)
                            put("port", serviceInfo.port)
                        })
                    }
                })
            }
        } catch (_: Throwable) {
        }
    }

    fun stopDiscovery() {
        val mgr = nsd ?: return
        val listener = discListener ?: return
        discListener = null
        try {
            mgr.stopServiceDiscovery(listener)
        } catch (_: Throwable) {
        }
    }

    fun shutdown() {
        unregister()
        stopDiscovery()
    }
}
