package com.begent.ebookreader.ui

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import android.widget.Toast
import com.begent.ebookreader.data.AiRegistry
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.net.PrivateEbook

/**
 * 앱 안의 웹 화면(AI 연결·독서토론방)에 window.PEApp 으로 넣는 브리지.
 *  - get/set: 웹 public/ai.js 가 AI 설정(API 키·모델·켠 AI 등)을 localStorage 대신 앱 저장소(AiConfig)에 둔다.
 *    그래서 웹 "AI 연결" 에서 넣은 키를 네이티브 리더의 "AI 에게 묻기" 가 그대로 쓴다.
 *  - askAi: 고른 AI 앱으로 글을 공유한다 (없으면 웹).
 * 개인 ebook 사이트의 페이지에서만 답한다 (다른 주소로는 WebView 가 나가지 않지만, 한 번 더 막는다).
 */
class AiBridge(private val ctx: Context) {
    @Volatile var pageUrl: String = ""
    private val main = Handler(Looper.getMainLooper())
    private fun trusted() = runCatching { Uri.parse(pageUrl).host == Uri.parse(PrivateEbook.SITE).host }.getOrDefault(false)

    @JavascriptInterface
    fun get(name: String): String? = if (trusted()) AppGraph.ai.rawGet(name) else null

    @JavascriptInterface
    fun set(name: String, value: String?) {
        if (trusted()) AppGraph.ai.rawSet(name, value)
    }

    @JavascriptInterface
    fun askAi(provider: String, prompt: String) {
        if (!trusted()) return
        val ai = AiRegistry.ai(provider) ?: return
        main.post {
            val msg = runCatching { shareToAi(ctx, ai, prompt) }.getOrElse { "보내지 못했습니다: ${it.message}" }
            Toast.makeText(ctx, msg, Toast.LENGTH_LONG).show()
        }
    }

    companion object {
        const val NAME = "PEApp"

        fun attach(web: WebView): AiBridge = AiBridge(web.context).also { web.addJavascriptInterface(it, NAME) }
    }
}
