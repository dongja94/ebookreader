# jsoup / okhttp optional dependencies
-dontwarn org.jspecify.annotations.**
-dontwarn com.google.re2j.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# 웹 화면의 window.PEApp (AiBridge): JS 에서 이름으로 부르므로 지우거나 이름을 바꾸지 않는다
-keepclassmembers class com.begent.ebookreader.ui.AiBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
