package com.begent.ebookreader.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.net.PrivateEbook

/** 웹과 똑같은 화면을 앱 안에서 연다: 웹 메뉴 이름과 주소(#hash)가 그대로다 */
enum class WebPage(val hash: String, val title: String) {
    AI("ai", "AI 연결"),
    DEPLOY("deploy", "배포 방법"),
    USERS("users", "사용자 관리"),
    ACCOUNT("account", "내 정보"),
}

/**
 * 웹 화면(?app=1 이라 사이트 위쪽 메뉴는 숨김)을 앱 안에서 연다. 로그인은 독서토론방과 같이 세션 쿠키로 넘긴다.
 * 바깥 주소(claude.ai 등)는 브라우저로 연다.
 */
@OptIn(ExperimentalMaterial3Api::class)
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun SiteWebScreen(page: WebPage, onClose: () -> Unit) {
    var progress by remember { mutableIntStateOf(0) }
    val webRef = remember { arrayOfNulls<WebView>(1) }

    DisposableEffect(Unit) {
        onDispose {
            webRef[0]?.apply {
                loadUrl("about:blank")
                destroy()
            }
            webRef[0] = null
        }
    }

    BackHandler {
        val w = webRef[0]
        if (w != null && w.canGoBack()) w.goBack() else onClose()
    }

    Column(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
        TopAppBar(
            title = { Text(page.title) },
            navigationIcon = { IconButton(onClick = onClose) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "뒤로") } },
        )
        Box(Modifier.fillMaxSize()) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { ctx ->
                    val token = AppGraph.prefs.privateToken
                    val cookies = CookieManager.getInstance()
                    cookies.setAcceptCookie(true)
                    if (token != null) {
                        cookies.setCookie(PrivateEbook.SITE, "pe_session=$token; Path=/; Secure; SameSite=Lax; Max-Age=7776000")
                        cookies.flush()
                    }
                    WebView(ctx).apply {
                        webRef[0] = this
                        settings.javaScriptEnabled = true
                        settings.domStorageEnabled = true
                        settings.userAgentString = settings.userAgentString + " PrivateEbookApp"
                        cookies.setAcceptThirdPartyCookies(this, false)
                        // 웹 public/ai.js 가 AI 설정을 앱 저장소에 두고, AI 앱으로 공유하게 (window.PEApp)
                        val bridge = AiBridge.attach(this)
                        webViewClient = object : WebViewClient() {
                            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                                bridge.pageUrl = url.orEmpty()
                            }

                            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                val url = request.url
                                if (url.host != Uri.parse(PrivateEbook.SITE).host) {
                                    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, url)) }
                                    return true
                                }
                                return false
                            }
                        }
                        webChromeClient = object : WebChromeClient() {
                            override fun onProgressChanged(view: WebView, newProgress: Int) {
                                progress = newProgress
                            }
                        }
                        loadUrl(PrivateEbook.webUrl(page.hash))
                    }
                },
            )
            if (progress in 1..99) LinearProgressIndicator(progress = { progress / 100f }, modifier = Modifier.fillMaxWidth().align(Alignment.TopCenter))
        }
    }
}
