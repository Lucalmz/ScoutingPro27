# kotlinx.serialization
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.AnnotationsKt
-keepclassmembers class kotlinx.serialization.json.** { *** Companion; }
-keepclasseswithmembers class kotlinx.serialization.json.** { kotlinx.serialization.KSerializer serializer(...); }
-keep,includedescriptorclasses class com.bear27570.scoutingpro.**$$serializer { *; }
-keepclassmembers class com.bear27570.scoutingpro.** {
    *** Companion;
}

# mik3y/usb-serial-for-android reflection / driver probing (reserved for M5)
-keep class com.hoho.android.usbserial.driver.** { *; }
-keep class com.hoho.android.usbserial.util.** { *; }

# AndroidX WebKit
-keep class androidx.webkit.** { *; }

# Room 2.8.5 entities / DAOs
-keep class com.bear27570.scoutingpro.storage.** { *; }
-keepclassmembers class * extends androidx.room.RoomDatabase { <init>(); }

# GMS Nearby (only present in full flavor; harmless warning suppressed in foss)
-dontwarn com.google.android.gms.nearby.**
-keep class com.google.android.gms.nearby.connection.** { *; }
