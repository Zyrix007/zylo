# Keep Tauri native plugin classes, constructors, commands, and @InvokeArg DTOs intact under R8
-keep class dev.zylo.eye.** { *; }
-keep class app.tauri.** { *; }
-keep @app.tauri.annotation.TauriPlugin class * { *; }
-keep @app.tauri.annotation.InvokeArg class * { *; }
-keepclassmembers class * {
    @app.tauri.annotation.Command <methods>;
    @app.tauri.annotation.ActivityCallback <methods>;
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,Exceptions
-keep class androidx.core.app.CoreComponentFactory { *; }
-keep class androidx.activity.result.** { *; }
-keep class kotlin.Metadata { *; }
-dontwarn kotlin.**
-dontwarn kotlinx.**
-dontwarn org.bouncycastle.**
-dontwarn org.conscrypt.**
-dontwarn org.openjsse.**

# Keep Google LiteRT-LM & LiteRT JNI entrypoints and Gson DTOs intact under R8
-keep class com.google.ai.edge.litertlm.** { *; }
-keep class com.google.ai.edge.litert.** { *; }
-keep class org.tensorflow.lite.** { *; }
-keep class com.google.gson.** { *; }
-keep class kotlinx.coroutines.** { *; }
-keepattributes RuntimeVisibleAnnotations,AnnotationDefault
-dontwarn com.google.ai.edge.litertlm.**
-dontwarn com.google.ai.edge.litert.**
-dontwarn org.tensorflow.lite.**

