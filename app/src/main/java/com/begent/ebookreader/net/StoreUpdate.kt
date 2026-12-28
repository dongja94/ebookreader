package com.begent.ebookreader.net

import android.content.Context
import android.content.Intent
import android.net.Uri
import org.json.JSONObject

/**
 * Begent Store 에 올라간 새 버전 확인.
 * 스토어의 공개 API(로그인 필요 없음)에서 이 앱의 Android 릴리스 중 가장 높은 버전을 찾아 지금 버전과 비교한다.
 */
object StoreUpdate {
    private const val STORE = "https://store.begentgroup.com"
    private const val SLUG = "app-025e05"
    const val PAGE = "$STORE/#/app/$SLUG"

    data class Info(val version: String, val notes: String, val downloadUrl: String)

    fun currentVersion(ctx: Context): String =
        runCatching { ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName }.getOrNull() ?: "0"

    /** 스토어의 최신 Android 버전 (못 가져오면 예외) */
    suspend fun latest(): Info? {
        val (code, body) = Http.getString("$STORE/api/apps/$SLUG")
        if (code != 200) throw java.io.IOException("스토어에 연결하지 못했습니다 (HTTP $code)")
        val list = JSONObject(body).optJSONArray("releases") ?: return null
        var best: Info? = null
        for (i in 0 until list.length()) {
            val r = list.getJSONObject(i)
            if (r.optString("platform") != "android") continue
            val v = r.optString("version").trim()
            if (v.isEmpty()) continue
            if (best == null || compare(v, best.version) > 0) {
                val url = r.optString("url").let { if (it.startsWith("/")) STORE + it else it }
                best = Info(v, r.optString("notes").trim(), url.ifBlank { PAGE })
            }
        }
        return best
    }

    /** 지금 버전보다 새 버전이면 그 정보 */
    suspend fun newer(ctx: Context): Info? = latest()?.takeIf { compare(it.version, currentVersion(ctx)) > 0 }

    /** "1.10.0" > "1.9.2" 처럼 숫자 단위로 비교 */
    fun compare(a: String, b: String): Int {
        val x = a.split('.', '-', '+').map { it.toIntOrNull() ?: 0 }
        val y = b.split('.', '-', '+').map { it.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(x.size, y.size)) {
            val d = x.getOrElse(i) { 0 } - y.getOrElse(i) { 0 }
            if (d != 0) return d
        }
        return 0
    }

    /** 브라우저로 새 버전 APK 내려받기 (받은 파일을 열면 설치된다) */
    fun open(ctx: Context, info: Info) {
        runCatching {
            ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(info.downloadUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }.onFailure {
            ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(PAGE)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
    }
}
