package com.begent.ebookreader.data

import android.content.Context
import androidx.core.content.edit

enum class ReaderTheme { LIGHT, SEPIA, DARK }

class Prefs(context: Context) {
    private val sp = context.getSharedPreferences("reader", Context.MODE_PRIVATE)

    var fontSize: Float
        get() = sp.getFloat("fontSize", 18f)
        set(v) = sp.edit { putFloat("fontSize", v) }

    var theme: ReaderTheme
        get() = ReaderTheme.entries.getOrElse(sp.getInt("theme", 0)) { ReaderTheme.LIGHT }
        set(v) = sp.edit { putInt("theme", v.ordinal) }

    /** 개인 ebook 서버 로그인 토큰과 아이디 */
    var privateToken: String?
        get() = sp.getString("privateToken", null)
        set(v) = sp.edit { if (v == null) remove("privateToken") else putString("privateToken", v) }

    var privateUser: String?
        get() = sp.getString("privateUser", null)
        set(v) = sp.edit { if (v == null) remove("privateUser") else putString("privateUser", v) }

    /** 개인 ebook 계정의 표시 이름 (비어 있으면 아이디를 보인다) */
    var privateName: String?
        get() = sp.getString("privateName", null)
        set(v) = sp.edit { if (v == null) remove("privateName") else putString("privateName", v) }

    /** 페이지로 넘겨 읽기 (false 면 세로 스크롤) */
    var pageMode: Boolean
        get() = sp.getBoolean("pageMode", true)
        set(v) = sp.edit { putBoolean("pageMode", v) }

    /** AI 에게 묻기: 마지막으로 고른 곳 (api:claude, ai:gemini, OTHER 등) */
    var aiTarget: String
        get() = sp.getString("aiTarget", "CLAUDE") ?: "CLAUDE"
        set(v) = sp.edit { putString("aiTarget", v) }

    /** 책 읽어주기 속도 (1.0 = 보통) */
    var ttsRate: Float
        get() = sp.getFloat("ttsRate", 1.0f)
        set(v) = sp.edit { putFloat("ttsRate", v) }

    /** 스토어 업데이트를 마지막으로 확인한 때 (ms) */
    var updateCheckedAt: Long
        get() = sp.getLong("updateCheckedAt", 0L)
        set(v) = sp.edit { putLong("updateCheckedAt", v) }

    /** "이 버전 건너뛰기" 한 버전 (그 버전은 다시 알리지 않는다) */
    var updateSkip: String
        get() = sp.getString("updateSkip", "") ?: ""
        set(v) = sp.edit { putString("updateSkip", v) }

    /** 무료 ebook 검색 언어 ("" = 모든 언어). 웹의 pe.freeLang 과 같은 값 */
    var freeLang: String
        get() = sp.getString("freeLang", "en") ?: "en"
        set(v) = sp.edit { putString("freeLang", v) }

    var hintShown: Boolean
        get() = sp.getBoolean("hintShown", false)
        set(v) = sp.edit { putBoolean("hintShown", v) }
}

object AppGraph {
    lateinit var library: Library
        private set
    lateinit var prefs: Prefs
        private set
    lateinit var ai: AiConfig
        private set

    lateinit var app: Context
        private set

    fun init(context: Context) {
        app = context.applicationContext
        library = Library(context.applicationContext)
        prefs = Prefs(context.applicationContext)
        ai = AiConfig(context.applicationContext)
    }
}
