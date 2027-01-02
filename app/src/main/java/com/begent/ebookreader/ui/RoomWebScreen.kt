package com.begent.ebookreader.ui

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.imePadding
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.net.PrivateEbook

/**
 * 독서토론방 화면: 웹(privateebook.begentgroup.com/r/<code>)을 앱 안에서 연다.
 * 로그인 정보는 쿠키로 넘기고, 화상토론에 필요한 카메라·마이크 권한은 앱이 받아 웹에 넘겨준다.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun RoomWebScreen(code: String, call: Boolean = false, onClose: () -> Unit) {
    val context = LocalContext.current
    var progress by remember { mutableIntStateOf(0) }
    var pendingRequest by remember { mutableStateOf<PermissionRequest?>(null) }
    val webRef = remember { arrayOfNulls<WebView>(1) }

    val permLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        val req = pendingRequest ?: return@rememberLauncherForActivityResult
        pendingRequest = null
        val granted = req.resources.filter { r ->
            when (r) {
                PermissionRequest.RESOURCE_VIDEO_CAPTURE -> result[Manifest.permission.CAMERA] == true || has(context, Manifest.permission.CAMERA)
                PermissionRequest.RESOURCE_AUDIO_CAPTURE -> result[Manifest.permission.RECORD_AUDIO] == true || has(context, Manifest.permission.RECORD_AUDIO)
                else -> false
            }
        }
        if (granted.isEmpty()) req.deny() else req.grant(granted.toTypedArray())
    }

    // 화상토론 중 화면이 꺼지지 않도록
    DisposableEffect(Unit) {
        val window = (context as? Activity)?.window
        window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose {
            window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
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

    Box(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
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
                    settings.mediaPlaybackRequiresUserGesture = false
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
                            val site = Uri.parse(PrivateEbook.SITE)
                            if (url.host != site.host) {
                                runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, url)) }
                                return true
                            }
                            // 방 목록 등 방 밖으로 나가는 링크는 앱 화면으로 돌아간다
                            if (!url.path.orEmpty().startsWith("/r/")) {
                                onClose()
                                return true
                            }
                            return false
                        }
                    }
                    webChromeClient = object : WebChromeClient() {
                        override fun onProgressChanged(view: WebView, newProgress: Int) {
                            progress = newProgress
                        }

                        override fun onPermissionRequest(request: PermissionRequest) {
                            val need = buildList {
                                if (PermissionRequest.RESOURCE_VIDEO_CAPTURE in request.resources) add(Manifest.permission.CAMERA)
                                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE in request.resources) {
                                    add(Manifest.permission.RECORD_AUDIO)
                                    add(Manifest.permission.MODIFY_AUDIO_SETTINGS)
                                }
                            }
                            val missing = need.filter { !has(ctx, it) }
                            if (missing.isEmpty()) {
                                request.grant(request.resources.filter {
                                    it == PermissionRequest.RESOURCE_VIDEO_CAPTURE || it == PermissionRequest.RESOURCE_AUDIO_CAPTURE
                                }.toTypedArray())
                            } else {
                                pendingRequest = request
                                permLauncher.launch(missing.toTypedArray())
                            }
                        }
                    }
                    loadUrl(PrivateEbook.roomWebUrl(code, call))
                }
            },
        )
        if (progress in 1..99) LinearProgressIndicator(progress = { progress / 100f }, modifier = Modifier.align(Alignment.TopCenter))
    }
}

private fun has(ctx: android.content.Context, perm: String) =
    ContextCompat.checkSelfPermission(ctx, perm) == PackageManager.PERMISSION_GRANTED
