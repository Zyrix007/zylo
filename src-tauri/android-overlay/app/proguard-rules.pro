# Keep Tauri native plugin classes, constructors, commands, and @InvokeArg DTOs intact under R8
-keep class dev.zylo.eye.MainActivity { *; }
-keep class dev.zylo.eye.ZyloNativePlugin { *; }
-keep class dev.zylo.eye.ZyloNativePlugin$* { *; }
-keep class dev.zylo.eye.ZyloKeystore { *; }
-keep class dev.zylo.eye.ZyloMotionSensor { *; }
-keep class dev.zylo.eye.ZyloForegroundService { *; }
-keep class dev.zylo.eye.*Args { *; }
-keep class app.tauri.haptics.** { *; }
-keep @app.tauri.annotation.TauriPlugin class * { *; }
-keep @app.tauri.annotation.InvokeArg class * { *; }
-keepclassmembers class * {
    @app.tauri.annotation.Command <methods>;
}
