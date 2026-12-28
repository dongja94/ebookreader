package com.begent.ebookreader.net

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.util.Base64
import androidx.browser.customtabs.CustomTabsIntent
import com.begent.ebookreader.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import java.security.MessageDigest
import java.security.SecureRandom

/**
 * Begent 계정(SSO, sso.begentgroup.com) 로그인.
 * Custom Tab 으로 SSO 로그인 화면을 열고(PKCE), com.begent.ebookreader:/oauth/callback 으로 돌아온 code 를
 * 개인 ebook 서버가 client_secret 으로 교환해 앱 세션 토큰을 준다 (앱에는 secret 을 넣지 않는다).
 * 처음 들어온 Begent 계정이면 NeedLink → 기존 개인 ebook 계정 연결 또는 새로 시작.
 * ssologin/docs/SSO_INTEGRATION_GUIDE.md §6
 */
object SsoLogin {
    const val ISSUER = "https://sso.begentgroup.com"
    const val CLIENT_ID = "privateebook"
    const val REDIRECT = "com.begent.ebookreader:/oauth/callback"
    const val ACCOUNT_URL = "$ISSUER/account"

    sealed interface State {
        data object Idle : State
        data object Working : State
        data class NeedLink(val linkToken: String, val name: String, val username: String) : State
        data class Done(val login: PLogin) : State
        data class Failed(val message: String) : State
    }

    private val _state = MutableStateFlow<State>(State.Idle)
    val state: StateFlow<State> = _state
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private fun rand(n: Int = 32): String {
        val b = ByteArray(n).also { SecureRandom().nextBytes(it) }
        return Base64.encodeToString(b, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    /** 로그인 시작: SSO 화면을 Custom Tab 으로 연다 (SSO 화면 안에 가입 링크도 있다).
     *  로그아웃한 뒤 처음이면 prompt=login 으로 Begent 비밀번호를 다시 묻는다 (다른 계정으로 바꿀 수 있게) */
    fun start(ctx: Context) {
        val verifier = rand()
        val state = rand(16)
        val challenge = Base64.encodeToString(
            MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()),
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP,
        )
        val prefs = ctx.getSharedPreferences("sso", Context.MODE_PRIVATE)
        val askAgain = prefs.getBoolean("promptLogin", false)
        prefs.edit().putString("verifier", verifier).putString("state", state).apply()
        val uri = Uri.parse("$ISSUER/authorize").buildUpon()
            .appendQueryParameter("client_id", CLIENT_ID)
            .appendQueryParameter("redirect_uri", REDIRECT)
            .appendQueryParameter("response_type", "code")
            .appendQueryParameter("scope", "openid profile email")
            .appendQueryParameter("state", state)
            .appendQueryParameter("code_challenge", challenge)
            .appendQueryParameter("code_challenge_method", "S256")
            .apply { if (askAgain) appendQueryParameter("prompt", "login") }
            .build()
        _state.value = State.Idle
        open(ctx, uri)
    }

    /** 로그아웃했을 때: 다음 로그인은 Begent 비밀번호를 다시 묻는다 */
    fun markLoggedOut(ctx: Context) {
        ctx.getSharedPreferences("sso", Context.MODE_PRIVATE).edit().putBoolean("promptLogin", true).apply()
    }

    fun openAccount(ctx: Context) = open(ctx, Uri.parse(ACCOUNT_URL))

    private fun open(ctx: Context, uri: Uri) {
        runCatching { CustomTabsIntent.Builder().build().launchUrl(ctx, uri) }
            .onFailure { ctx.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    /** 화면이 결과(Done·Failed)를 처리했으면 되돌린다 */
    fun reset() {
        _state.value = State.Idle
    }

    /** SSO 에서 돌아온 주소 처리: state 확인 → 서버에서 code 교환 */
    fun handleCallback(ctx: Context, data: Uri?) {
        if (data == null || !data.toString().startsWith(REDIRECT)) return
        val prefs = ctx.getSharedPreferences("sso", Context.MODE_PRIVATE)
        data.getQueryParameter("error")?.let {
            _state.value = State.Failed(if (it == "access_denied") "로그인을 취소했습니다" else "로그인 오류: $it")
            return
        }
        if (data.getQueryParameter("state") != prefs.getString("state", null)) {
            _state.value = State.Failed("로그인 요청이 맞지 않습니다. 다시 시도하세요")
            return
        }
        val code = data.getQueryParameter("code") ?: return
        val verifier = prefs.getString("verifier", null) ?: return
        prefs.edit().remove("state").remove("verifier").remove("promptLogin").apply()
        _state.value = State.Working
        scope.launch {
            _state.value = try {
                when (val r = PrivateEbook.ssoExchange(code, verifier, REDIRECT)) {
                    is PSso.Ok -> State.Done(r.login)
                    is PSso.NeedLink -> State.NeedLink(r.linkToken, r.name, r.username)
                }
            } catch (e: Exception) {
                State.Failed(e.message ?: "로그인하지 못했습니다")
            }
        }
    }

    /** 처음 들어온 Begent 계정: 기존 개인 ebook 계정 연결(아이디·비밀번호 1회 확인) 또는 새로 시작 */
    suspend fun link(linkToken: String, existing: Boolean, username: String = "", password: String = ""): PLogin {
        val r = PrivateEbook.ssoLink(linkToken, if (existing) "existing" else "new", username, password)
        _state.value = State.Done(r)
        return r
    }
}

/**
 * com.begent.ebookreader:/oauth/callback 을 받는 화면 없는 Activity.
 * 처리한 뒤 MainActivity 를 앞으로 가져와 위에 남은 Custom Tab 을 닫는다.
 */
class SsoCallbackActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        SsoLogin.handleCallback(this, intent?.data)
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }
}
