package com.begent.ebookreader

import android.app.Application
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.core.content.IntentCompat
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.net.PrivateEbook
import com.begent.ebookreader.ui.AppRoot
import com.begent.ebookreader.ui.AppTheme
import kotlinx.coroutines.flow.MutableStateFlow

class EbookApp : Application() {
    override fun onCreate() {
        super.onCreate()
        AppGraph.init(this)
    }
}

class MainActivity : ComponentActivity() {
    /** 외부 앱에서 열기/공유로 들어온 파일 */
    private val incoming = MutableStateFlow<Uri?>(null)
    /** 초대 링크로 들어온 독서토론방 코드 */
    private val incomingRoom = MutableStateFlow<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) handleIntent(intent)
        setContent {
            AppTheme {
                AppRoot(incoming, incomingRoom)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        val data = intent?.data
        if (intent?.action == Intent.ACTION_VIEW && data != null && (data.scheme == "https" || data.scheme == "http")) {
            PrivateEbook.roomCodeOf(data.toString())?.let { incomingRoom.value = it }
            return
        }
        val uri = when (intent?.action) {
            Intent.ACTION_VIEW -> intent.data
            Intent.ACTION_SEND -> IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
            else -> null
        }
        if (uri != null) incoming.value = uri
    }
}
