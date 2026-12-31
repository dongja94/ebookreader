package com.begent.ebookreader.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.InputChip
import androidx.compose.material3.InputChipDefaults
import androidx.compose.material3.ListItem
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Search
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import com.begent.ebookreader.net.PUserHit
import kotlinx.coroutines.delay
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.PrimaryTabRow
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.data.BookEntry
import com.begent.ebookreader.net.PBook
import com.begent.ebookreader.net.PLogin
import com.begent.ebookreader.net.PUser
import com.begent.ebookreader.net.PScope
import com.begent.ebookreader.net.PUpload
import com.begent.ebookreader.net.PrivateEbook
import com.begent.ebookreader.net.SsoLogin
import androidx.compose.runtime.collectAsState
import androidx.compose.material.icons.outlined.ManageAccounts
import com.begent.ebookreader.net.ProgressSync
import com.begent.ebookreader.net.UnauthorizedException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** 탭을 오가도 목록이 유지되도록 AppRoot 에서 보관 */
class PrivateState {
    private val prefs = AppGraph.prefs
    var token by mutableStateOf(prefs.privateToken)
        private set
    var username by mutableStateOf(prefs.privateUser)
        private set
    var name by mutableStateOf(prefs.privateName.orEmpty())
        private set
    val displayName get() = name.ifBlank { username.orEmpty() }
    /** 관리자면 "사용자 관리" 메뉴가 보인다 (웹과 같게) */
    var isAdmin by mutableStateOf(false)
        private set
    var scope by mutableStateOf(PScope.MINE)
    private val lists = PScope.entries.associateWith { mutableStateListOf<PBook>() }
    fun list(s: PScope): SnapshotStateList<PBook> = lists.getValue(s)

    var loading by mutableStateOf(false)
    var error by mutableStateOf<String?>(null)
    var loadedOnce = false
    val downloads = mutableStateMapOf<Int, Float>()
    var uploadName by mutableStateOf<String?>(null)
    var uploadProgress by mutableStateOf(0f)

    /** Begent 계정 로그인(SsoLogin)이 끝나면 */
    fun startSession(r: PLogin) {
        prefs.privateToken = r.token
        prefs.privateUser = r.user.username
        prefs.privateName = r.user.name
        token = r.token
        username = r.user.username
        name = r.user.name
        isAdmin = r.user.isAdmin
        lists.values.forEach { it.clear() }
        loadedOnce = false
        error = null
        scope = PScope.MINE
        // 목록은 로그인 화면이 사라진 뒤 PrivateList 가 불러온다 (로그인 화면의 코루틴은 함께 취소되므로)
    }

    suspend fun logout() {
        val t = token
        clearSession()
        if (t != null) PrivateEbook.logout(t)
    }

    private fun setUser(u: PUser) {
        prefs.privateUser = u.username
        prefs.privateName = u.name
        username = u.username
        name = u.name
        isAdmin = u.isAdmin
    }

    /** 다른 기기나 웹에서 바꾼 이름을 맞춘다 */
    suspend fun loadMe() {
        val t = token ?: return
        runCatching { PrivateEbook.me(t) }.onSuccess(::setUser)
    }

    /** 토큰이 만료·폐기되었을 때: 로그인 화면으로 */
    fun clearSession(message: String? = null) {
        prefs.privateToken = null
        token = null
        lists.values.forEach { it.clear() }
        loadedOnce = false
        error = message
    }

    /** 세 목록을 한꺼번에 받고, 받은 책들의 읽은 위치를 서버와 맞춘다 */
    suspend fun refresh() {
        val t = token ?: return
        loading = true
        error = null
        try {
            val all = coroutineScope {
                PScope.entries.map { s -> s to async { PrivateEbook.books(t, s) } }.map { (s, d) -> s to d.await() }
            }
            for ((s, books) in all) {
                list(s).clear()
                list(s).addAll(books)
            }
            loadedOnce = true
            loadMe()
            ProgressSync.reconcile(all.flatMap { it.second })
        } catch (e: UnauthorizedException) {
            clearSession("로그인이 만료되었습니다. 다시 로그인하세요")
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = "불러오기 실패: ${e.message ?: "네트워크를 확인하세요"}"
        } finally {
            loading = false
        }
    }

    /** 내 계정에 올리기. 올린 책을 "내 ebook" 맨 위에 넣는다 */
    suspend fun upload(file: File, name: String, visibility: String = "private", share: List<String> = emptyList()): PUpload {
        val t = token ?: throw UnauthorizedException("로그인하세요")
        uploadName = name
        uploadProgress = 0f
        try {
            val r = PrivateEbook.upload(t, file, name, visibility, share) { uploadProgress = it }
            val mine = list(PScope.MINE)
            mine.removeAll { it.id == r.book.id }
            mine.add(0, r.book)
            return r
        } catch (e: UnauthorizedException) {
            clearSession("로그인이 만료되었습니다. 다시 로그인하세요")
            throw e
        } finally {
            uploadName = null
        }
    }

    private fun replace(b: PBook) {
        lists.values.forEach { l -> val i = l.indexOfFirst { it.id == b.id }; if (i >= 0) l[i] = b }
    }

    suspend fun setSharing(b: PBook, visibility: String, users: List<String>) {
        replace(PrivateEbook.setSharing(token ?: return, b.id, visibility, users))
    }

    suspend fun edit(b: PBook, title: String, author: String) {
        replace(PrivateEbook.editBook(token ?: return, b.id, title, author))
    }

    /** 무료 ebook 을 내 계정에 담는다 (웹의 "내 ebook 에 담기") */
    suspend fun addFree(gutenbergId: Int): PUpload {
        val t = token ?: throw UnauthorizedException("로그인하세요")
        try {
            val r = PrivateEbook.addFree(t, gutenbergId)
            val mine = list(PScope.MINE)
            mine.removeAll { it.id == r.book.id }
            mine.add(0, r.book)
            return r
        } catch (e: UnauthorizedException) {
            clearSession("로그인이 만료되었습니다. 다시 로그인하세요")
            throw e
        }
    }

    suspend fun delete(b: PBook) {
        PrivateEbook.delete(token ?: return, b.id)
        lists.values.forEach { l -> l.removeAll { it.id == b.id } }
    }

    suspend fun leave(b: PBook) {
        PrivateEbook.leaveShare(token ?: return, b.id)
        list(PScope.SHARED).removeAll { it.id == b.id }
    }
}

@Composable
fun PrivateScreen(
    state: PrivateState,
    books: List<BookEntry>,
    onDownload: (PBook) -> Unit,
    onOpen: (BookEntry) -> Unit,
    onPickUpload: () -> Unit,
    onMessage: (String) -> Unit,
    onCreateRoom: (PBook) -> Unit = {},
    onOpenWeb: (WebPage) -> Unit = {},
) {
    // Begent 계정 로그인이 끝나면 (Custom Tab 에서 돌아온 뒤) 세션을 시작한다
    val sso by SsoLogin.state.collectAsState()
    LaunchedEffect(sso) {
        (sso as? SsoLogin.State.Done)?.let {
            state.startSession(it.login)
            SsoLogin.reset()
            onMessage("${it.login.user.name.ifBlank { it.login.user.username }} 님, 로그인했습니다")
        }
    }
    if (state.token == null) PrivateLogin(state) else PrivateList(state, books, onDownload, onOpen, onPickUpload, onMessage, onCreateRoom, onOpenWeb)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PrivateLogin(state: PrivateState) {
    val context = LocalContext.current
    val sso by SsoLogin.state.collectAsState()
    val working = sso == SsoLogin.State.Working

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = { TopAppBar(title = { Text("개인 ebook") }) },
    ) { pad ->
        Column(
            Modifier.fillMaxSize().padding(pad).verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Spacer(Modifier.height(16.dp))
            Box(
                Modifier.size(72.dp).clip(RoundedCornerShape(20.dp)).background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Outlined.Lock, null, Modifier.size(36.dp), tint = MaterialTheme.colorScheme.onPrimaryContainer)
            }
            Spacer(Modifier.height(16.dp))
            Text("내 계정의 ebook", style = MaterialTheme.typography.titleLarge)
            Spacer(Modifier.height(6.dp))
            Text(
                "Begent 계정으로 로그인하면 내 ebook 을 올리고 받고,\n다른 기기에서 이어 읽을 수 있습니다.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(24.dp))
            Column(Modifier.widthIn(max = 420.dp).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Button(onClick = { SsoLogin.start(context) }, enabled = !working, modifier = Modifier.fillMaxWidth().height(48.dp)) {
                    if (working) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp)
                    else Text("Begent 계정으로 로그인")
                }
                when (val st = sso) {
                    is SsoLogin.State.Failed -> Text(st.message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
                    SsoLogin.State.Working -> Text("로그인 확인 중…", color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
                    else -> state.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
                }
                Text(
                    "계정이 없으면 로그인 화면에서 바로 만들 수 있습니다. 예전에 개인 ebook 아이디로 쓰던 분은 로그인한 뒤 기존 계정을 연결하면 책과 공유가 그대로 이어집니다.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
                TextButton(
                    onClick = { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(PrivateEbook.SITE))) },
                    modifier = Modifier.align(Alignment.CenterHorizontally),
                ) { Text("웹사이트 열기 (공개 ebook 둘러보기)") }
            }
        }
    }

    (sso as? SsoLogin.State.NeedLink)?.let { LinkDialog(it) }
}

/** 처음 들어온 Begent 계정: 기존 개인 ebook 계정 연결 또는 새로 시작 */
@Composable
private fun LinkDialog(need: SsoLogin.State.NeedLink) {
    val scope = rememberCoroutineScope()
    var user by remember { mutableStateOf("") }
    var pw by remember { mutableStateOf("") }
    var showPw by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var confirmNew by remember { mutableStateOf(false) }
    fun go(existing: Boolean) {
        if (busy) return
        busy = true
        err = null
        scope.launch {
            try {
                SsoLogin.link(need.linkToken, existing, user.trim(), pw)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                err = e.message ?: "연결하지 못했습니다"
            } finally {
                busy = false
            }
        }
    }
    AlertDialog(
        onDismissRequest = {},
        title = { Text("${need.name.ifBlank { need.username }} 님, 환영합니다") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("개인 ebook 을 예전에 쓰셨나요?", style = MaterialTheme.typography.titleSmall)
                Text(
                    "예전 아이디와 비밀번호를 한 번만 확인하면 그 계정의 책·공유·읽은 위치가 Begent 계정과 연결됩니다.",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = user, onValueChange = { user = it }, label = { Text("개인 ebook 아이디") }, singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, imeAction = ImeAction.Next, autoCorrectEnabled = false),
                )
                PasswordField(pw, { pw = it }, "비밀번호", showPw, { showPw = !showPw }, onDone = { if (user.isNotBlank() && pw.isNotEmpty()) go(true) })
                err?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                Button(onClick = { go(true) }, enabled = !busy && user.isNotBlank() && pw.isNotEmpty(), modifier = Modifier.fillMaxWidth()) {
                    Text("기존 계정 연결")
                }
                HorizontalDivider(Modifier.padding(vertical = 4.dp))
                Text("처음이라면", style = MaterialTheme.typography.titleSmall)
                Text(
                    "새 개인 ebook 계정을 만듭니다. 아이디는 ${need.username.ifBlank { "Begent 아이디" }} 를 씁니다.",
                    style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                FilledTonalButton(onClick = { confirmNew = true }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text("새로 시작하기") }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = { SsoLogin.reset() }, enabled = !busy) { Text("취소") } },
    )
    if (confirmNew) {
        AlertDialog(
            onDismissRequest = { confirmNew = false },
            title = { Text("새 계정을 만들까요?") },
            text = { Text("예전에 쓰던 개인 ebook 아이디가 있다면 \"기존 계정 연결\" 을 하세요. 새로 만들면 예전 책·공유와 이어지지 않습니다.") },
            confirmButton = { TextButton(onClick = { confirmNew = false; go(false) }) { Text("새로 만들기") } },
            dismissButton = { TextButton(onClick = { confirmNew = false }) { Text("취소") } },
        )
    }
}

@Composable
private fun PasswordField(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    show: Boolean,
    onToggle: () -> Unit,
    isError: Boolean = false,
    supportingText: String? = null,
    imeAction: ImeAction = ImeAction.Done,
    onDone: () -> Unit = {},
) {
    OutlinedTextField(
        value = value, onValueChange = onChange,
        label = { Text(label) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
        isError = isError,
        supportingText = supportingText?.let { { Text(it) } },
        visualTransformation = if (show) VisualTransformation.None else PasswordVisualTransformation(),
        trailingIcon = {
            IconButton(onClick = onToggle) {
                Icon(if (show) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility, if (show) "숨기기" else "보기")
            }
        },
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = imeAction),
        keyboardActions = KeyboardActions(onDone = { onDone() }),
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun PrivateList(
    state: PrivateState,
    books: List<BookEntry>,
    onDownload: (PBook) -> Unit,
    onOpen: (BookEntry) -> Unit,
    onPickUpload: () -> Unit,
    onMessage: (String) -> Unit,
    onCreateRoom: (PBook) -> Unit,
    onOpenWeb: (WebPage) -> Unit,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    var askLogout by remember { mutableStateOf(false) }
    var showAccount by remember { mutableStateOf(false) }
    var sharing by remember { mutableStateOf<PBook?>(null) }
    var editing by remember { mutableStateOf<PBook?>(null) }
    var showSearch by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var confirm by remember { mutableStateOf<Pair<PBook, Boolean>?>(null) } // (책, true=삭제 / false=목록에서 빼기)

    LaunchedEffect(state.token) {
        if (!state.loadedOnce && !state.loading) state.refresh()
    }

    fun run(ok: String, block: suspend () -> Unit) {
        scope.launch {
            try {
                block()
                onMessage(ok)
            } catch (e: UnauthorizedException) {
                state.clearSession("로그인이 만료되었습니다. 다시 로그인하세요")
            } catch (e: Exception) {
                onMessage(e.message ?: "실패했습니다")
            }
        }
    }

    val all = state.list(state.scope)
    // 웹과 같은 "제목·저자 검색"
    val current = query.trim().lowercase().let { k -> if (k.isEmpty()) all else all.filter { "${it.title} ${it.author}".lowercase().contains(k) } }

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            Column {
                TopAppBar(
                    title = {
                        Column {
                            Text("개인 ebook")
                            Text(
                                if (state.name.isBlank()) state.username.orEmpty() else "${state.name} (${state.username})",
                                style = MaterialTheme.typography.labelMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    },
                    actions = {
                        IconButton(onClick = { showSearch = !showSearch; if (!showSearch) query = "" }) {
                            Icon(Icons.Outlined.Search, "제목·저자 검색")
                        }
                        IconButton(onClick = { scope.launch { state.refresh() } }, enabled = !state.loading) {
                            Icon(Icons.Outlined.Refresh, "새로 고침")
                        }
                        Box {
                            IconButton(onClick = { showAccount = true }) {
                                Icon(Icons.Outlined.AccountCircle, "내 정보")
                            }
                            DropdownMenu(expanded = showAccount, onDismissRequest = { showAccount = false }) {
                                Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                                    Text(state.displayName, style = MaterialTheme.typography.titleSmall)
                                    Text("아이디: ${state.username.orEmpty()}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                HorizontalDivider()
                                // 웹 메뉴와 같은 이름·순서: AI 연결 · 배포 방법 · 사용자 관리(관리자) · 내 정보
                                DropdownMenuItem(
                                    text = { Text("AI 연결") },
                                    leadingIcon = { Icon(Icons.Outlined.SmartToy, null) },
                                    onClick = { showAccount = false; onOpenWeb(WebPage.AI) },
                                )
                                DropdownMenuItem(
                                    text = { Text("배포 방법") },
                                    leadingIcon = { Icon(Icons.Outlined.Info, null) },
                                    onClick = { showAccount = false; onOpenWeb(WebPage.DEPLOY) },
                                )
                                if (state.isAdmin) DropdownMenuItem(
                                    text = { Text("사용자 관리") },
                                    leadingIcon = { Icon(Icons.Outlined.Group, null) },
                                    onClick = { showAccount = false; onOpenWeb(WebPage.USERS) },
                                )
                                DropdownMenuItem(
                                    text = { Text("내 정보") },
                                    leadingIcon = { Icon(Icons.Outlined.AccountCircle, null) },
                                    onClick = { showAccount = false; onOpenWeb(WebPage.ACCOUNT) },
                                )
                                HorizontalDivider()
                                DropdownMenuItem(
                                    text = { Text("Begent 계정 관리") },
                                    leadingIcon = { Icon(Icons.Outlined.ManageAccounts, null) },
                                    onClick = { showAccount = false; SsoLogin.openAccount(context) },
                                )
                                DropdownMenuItem(
                                    text = { Text("로그아웃") },
                                    leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Logout, null) },
                                    onClick = { showAccount = false; askLogout = true },
                                )
                            }
                        }
                    },
                )
                PrimaryTabRow(selectedTabIndex = state.scope.ordinal) {
                    PScope.entries.forEach { s ->
                        val n = state.list(s).size
                        val label = when (s) { PScope.MINE -> "내 ebook"; PScope.SHARED -> "공유받은"; PScope.PUBLIC -> "공개" }
                        Tab(
                            selected = state.scope == s,
                            onClick = { state.scope = s },
                            text = { Text(if (state.loadedOnce) "$label $n" else label, maxLines = 1) },
                        )
                    }
                }
                if (showSearch) {
                    OutlinedTextField(
                        value = query, onValueChange = { query = it },
                        placeholder = { Text("제목·저자 검색") }, singleLine = true,
                        leadingIcon = { Icon(Icons.Outlined.Search, null) },
                        trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Outlined.Close, "지우기") } },
                        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                    )
                }
                state.uploadName?.let { name ->
                    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                        Text(
                            "올리는 중: $name (${(state.uploadProgress * 100).toInt()}%)",
                            style = MaterialTheme.typography.labelMedium, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                        Spacer(Modifier.height(4.dp))
                        LinearProgressIndicator(progress = { state.uploadProgress }, modifier = Modifier.fillMaxWidth())
                    }
                }
            }
        },
        floatingActionButton = {
            if (state.scope == PScope.MINE && state.uploadName == null) {
                ExtendedFloatingActionButton(
                    onClick = onPickUpload,
                    icon = { Icon(Icons.Outlined.Add, null) },
                    text = { Text("올리기") },
                )
            }
        },
    ) { pad ->
        PullToRefreshBox(
            isRefreshing = state.loading && state.loadedOnce,
            onRefresh = { scope.launch { state.refresh() } },
            modifier = Modifier.fillMaxSize().padding(pad),
        ) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
                items(current, key = { it.id }) { b ->
                    val owned = books.firstOrNull { it.privateId == b.id }
                    PrivateRow(
                        b, token = state.token.orEmpty(), owned = owned,
                        progress = state.downloads[b.id],
                        onDownload = { onDownload(b) },
                        onOpen = { owned?.let(onOpen) },
                        onShare = { sharing = b },
                        onEdit = { editing = b },
                        onCopyLink = { copyText(context, PrivateEbook.absolute(b.fileUrl)); onMessage("링크를 복사했습니다") },
                        onCreateRoom = { onCreateRoom(b) },
                        onDelete = { confirm = b to true },
                        onLeave = { confirm = b to false },
                        isShared = state.scope == PScope.SHARED,
                    )
                    HorizontalDivider(Modifier.padding(start = 92.dp))
                }
            }
            if (state.loading && !state.loadedOnce) CircularProgressIndicator(Modifier.align(Alignment.Center))
            state.error?.let { err ->
                Column(Modifier.align(Alignment.Center).padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(err, color = MaterialTheme.colorScheme.error, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(8.dp))
                    Button(onClick = { scope.launch { state.refresh() } }) { Text("다시 시도") }
                }
            }
            if (!state.loading && state.error == null && state.loadedOnce && current.isEmpty() && all.isNotEmpty()) {
                Text("찾는 책이 없습니다", Modifier.align(Alignment.Center).padding(32.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (!state.loading && state.error == null && state.loadedOnce && all.isEmpty()) {
                Column(Modifier.align(Alignment.Center).padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    val (title, sub) = when (state.scope) {
                        PScope.MINE -> "이 계정에 등록된 ebook 이 없습니다" to
                            "아래 \"올리기\" 로 휴대폰의 EPUB·PDF 를 올리거나,\n웹사이트·Claude 에서 올리세요."
                        PScope.SHARED -> "나에게 공유된 ebook 이 없습니다" to
                            "다른 사람이 내 아이디로 공유하면 여기에 나옵니다."
                        PScope.PUBLIC -> "공개된 ebook 이 없습니다" to
                            "전체 공개된 ebook 이 여기에 나옵니다 (내 것 포함)."
                    }
                    Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(8.dp))
                    Text(sub, textAlign = TextAlign.Center, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
        }
    }

    if (askLogout) {
        AlertDialog(
            onDismissRequest = { askLogout = false },
            title = { Text("로그아웃할까요?") },
            text = { Text("이미 받은 ebook 은 내 서재에 그대로 남습니다.") },
            confirmButton = {
                TextButton(onClick = { askLogout = false; SsoLogin.markLoggedOut(context); scope.launch { state.logout() } }) { Text("로그아웃") }
            },
            dismissButton = { TextButton(onClick = { askLogout = false }) { Text("취소") } },
        )
    }

    editing?.let { b ->
        EditBookDialog(b, onDismiss = { editing = null }) { title, author ->
            editing = null
            run("저장했습니다") { state.edit(b, title, author) }
        }
    }

    sharing?.let { b ->
        SharingDialog(b.title, b.visibility, b.sharedWith, state.token.orEmpty(), onDismiss = { sharing = null }) { vis, users ->
            sharing = null
            val msg = when (vis) { "public" -> "전체 공개했습니다"; "users" -> "${users.joinToString(", ")} 에게 공유했습니다"; else -> "비공개로 바꿨습니다" }
            run(msg) { state.setSharing(b, vis, users) }
        }
    }

    confirm?.let { (b, isDelete) ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            title = { Text(if (isDelete) "서버에서 삭제할까요?" else "목록에서 뺄까요?") },
            text = {
                Text(
                    if (isDelete) "'${b.title}' 을(를) 개인 ebook 서버에서 지웁니다. 공유받은 사람도 더 이상 볼 수 없습니다. 이 기기에 받은 책은 내 서재에 남습니다."
                    else "'${b.title}' 을(를) 공유받은 목록에서 뺍니다. 소유자가 다시 공유하면 돌아옵니다.",
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirm = null
                    if (isDelete) run("삭제했습니다") { state.delete(b) } else run("목록에서 뺐습니다") { state.leave(b) }
                }) { Text(if (isDelete) "삭제" else "빼기") }
            },
            dismissButton = { TextButton(onClick = { confirm = null }) { Text("취소") } },
        )
    }
}

/** 확인을 누르면 save 를 실행하고, 실패하면 대화 상자 안에 오류를 보인다 */
@Composable
private fun rememberSaver(): Triple<Boolean, String?, (suspend () -> Unit) -> Unit> {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    return Triple(busy, err) { block ->
        if (!busy) {
            busy = true
            err = null
            scope.launch {
                try {
                    block()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: UnauthorizedException) {
                    err = "로그인이 만료되었습니다. 로그아웃 후 다시 로그인하세요"
                } catch (e: Exception) {
                    err = e.message ?: "실패했습니다"
                } finally {
                    busy = false
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun SharingDialog(
    bookTitle: String,
    initialVisibility: String,
    initialUsers: List<String>,
    token: String,
    onDismiss: () -> Unit,
    heading: String = "공개 설정",
    confirmText: String = "저장",
    note: String? = null,
    /** 있으면 "종이책으로 ebook 만드는 방법" 단추를 보인다 (올리기 화면) */
    showGuide: Boolean = false,
    onSave: (String, List<String>) -> Unit,
) {
    var vis by remember { mutableStateOf(initialVisibility) }
    var guide by remember { mutableStateOf(false) }
    if (guide) EbookGuideDialog { guide = false }
    // 고른 사람만 공유한다. 검색 결과를 눌러야 추가되므로 아이디를 잘못 칠 일이 없다
    val picked = remember { mutableStateListOf<PUserHit>().apply { addAll(initialUsers.map { PUserHit(it, "") }) } }
    var term by remember { mutableStateOf("") }
    var hits by remember { mutableStateOf<List<PUserHit>?>(null) }
    var searchErr by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(term) {
        val t = term.trim()
        if (t.length < 2) { hits = null; searchErr = null; return@LaunchedEffect }
        delay(300)
        try {
            hits = PrivateEbook.searchUsers(token, t); searchErr = null
        } catch (e: CancellationException) { throw e } catch (e: Exception) { searchErr = e.message ?: "검색하지 못했습니다" }
    }
    val parsed = picked.map { it.username }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(heading) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(bookTitle, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(8.dp))
                note?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.height(4.dp))
                }
                if (showGuide) {
                    TextButton(onClick = { guide = true }) { Text("종이책으로 ebook 만드는 방법") }
                }
                listOf(
                    Triple("private", "비공개", "나만 봅니다"),
                    Triple("users", "특정 사용자", "검색해서 고른 사용자에게 보입니다"),
                    Triple("public", "전체 공개", "로그인하지 않은 사람도 보고 받을 수 있습니다"),
                ).forEach { (v, label, desc) ->
                    Row(
                        Modifier.fillMaxWidth().selectable(selected = vis == v, onClick = { vis = v }, role = Role.RadioButton)
                            .padding(vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = vis == v, onClick = null)
                        Spacer(Modifier.width(8.dp))
                        Column {
                            Text(label, style = MaterialTheme.typography.bodyLarge)
                            Text(desc, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                }
                if (vis == "users") {
                    Spacer(Modifier.height(8.dp))
                    Text("공유할 사람", style = MaterialTheme.typography.labelLarge)
                    if (picked.isEmpty()) {
                        Text("아래에서 검색해서 고르세요", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        picked.forEach { u ->
                            InputChip(
                                selected = true, onClick = { picked.remove(u) },
                                label = { Text(if (u.name.isBlank()) u.username else "${u.username} · ${u.name}", maxLines = 1) },
                                trailingIcon = { Icon(Icons.Outlined.Close, contentDescription = "빼기", Modifier.size(InputChipDefaults.IconSize)) },
                            )
                        }
                    }
                    OutlinedTextField(
                        value = term, onValueChange = { term = it },
                        label = { Text("아이디 또는 이름으로 검색") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                        leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                        keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Search),
                    )
                    searchErr?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
                    hits?.let { list ->
                        Column(Modifier.fillMaxWidth().heightIn(max = 220.dp).verticalScroll(rememberScrollState())) {
                            if (list.isEmpty()) {
                                Text("맞는 사용자가 없습니다", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(8.dp))
                            }
                            list.forEach { u ->
                                val on = picked.any { it.username.equals(u.username, ignoreCase = true) }
                                ListItem(
                                    headlineContent = { Text(u.username) },
                                    supportingContent = if (u.name.isNotBlank()) ({ Text(u.name) }) else null,
                                    trailingContent = { Text(if (on) "추가됨" else "추가", color = if (on) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.primary) },
                                    modifier = Modifier.clickable(enabled = !on) { picked.add(u); term = "" },
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { onSave(vis, if (vis == "users") parsed else emptyList()) }, enabled = vis != "users" || parsed.isNotEmpty()) {
                Text(confirmText)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("취소") } },
    )
}

/** 제목·저자 고치기 (웹의 "수정") */
@Composable
private fun EditBookDialog(b: PBook, onDismiss: () -> Unit, onSave: (String, String) -> Unit) {
    var title by remember { mutableStateOf(b.title) }
    var author by remember { mutableStateOf(b.author) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("ebook 정보 수정") },
        text = {
            Column {
                OutlinedTextField(value = title, onValueChange = { title = it }, label = { Text("제목") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(value = author, onValueChange = { author = it }, label = { Text("저자") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            }
        },
        confirmButton = { TextButton(onClick = { onSave(title.trim(), author.trim()) }, enabled = title.isNotBlank()) { Text("저장") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("취소") } },
    )
}

internal fun copyText(context: android.content.Context, text: String) {
    val cm = context.getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
    cm.setPrimaryClip(android.content.ClipData.newPlainText("link", text))
}

private val dateFmt = SimpleDateFormat("yyyy.MM.dd", Locale.KOREA)

private fun fmtSize(n: Long): String = when {
    n < 1024 * 1024 -> "${(n / 1024).coerceAtLeast(1)} KB"
    else -> String.format(Locale.US, "%.1f MB", n / 1024.0 / 1024.0)
}

@Composable
private fun PrivateRow(
    b: PBook,
    token: String,
    owned: BookEntry?,
    progress: Float?,
    onDownload: () -> Unit,
    onOpen: () -> Unit,
    onShare: () -> Unit,
    onEdit: () -> Unit,
    onCopyLink: () -> Unit,
    onCreateRoom: () -> Unit,
    onDelete: () -> Unit,
    onLeave: () -> Unit,
    isShared: Boolean,
) {
    val context = LocalContext.current
    var menu by remember { mutableStateOf(false) }
    // 이 기기에 받은 책이면 로컬 진도, 아니면 서버에 저장된 진도
    val readPct = when {
        owned != null && owned.progress > 0f -> (owned.progress * 100).toInt()
        b.progress != null && b.progress.percent > 0f -> (b.progress.percent * 100).toInt()
        else -> null
    }
    Row(
        Modifier.fillMaxWidth().clickable(enabled = owned != null, onClick = onOpen).padding(start = 16.dp, end = 4.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(width = 60.dp, height = 88.dp).clip(RoundedCornerShape(4.dp))
                .background(MaterialTheme.colorScheme.primaryContainer),
            contentAlignment = Alignment.Center,
        ) {
            if (b.coverUrl != null) {
                val req = remember(b.coverUrl, token) {
                    ImageRequest.Builder(context).data(b.coverUrl).addHeader("Authorization", "Bearer $token").crossfade(true).build()
                }
                AsyncImage(model = req, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            } else {
                Text(
                    b.format.uppercase(),
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                )
            }
        }
        Spacer(Modifier.width(16.dp))
        Column(Modifier.weight(1f)) {
            Text(b.title, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (b.author.isNotBlank()) {
                Text(
                    b.author, style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
            Text(
                "${b.format.uppercase()} · ${fmtSize(b.size)} · ${dateFmt.format(Date(b.createdAt))}",
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (b.mine) {
                    val (icon, label) = when (b.visibility) {
                        "public" -> Icons.Outlined.Public to "전체 공개"
                        "users" -> Icons.Outlined.Group to "공유: ${b.sharedWith.joinToString(", ")}"
                        else -> Icons.Outlined.Lock to "비공개"
                    }
                    Icon(icon, null, Modifier.size(14.dp), tint = MaterialTheme.colorScheme.primary)
                    Spacer(Modifier.width(4.dp))
                    Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary, maxLines = 1, overflow = TextOverflow.Ellipsis)
                } else {
                    Text("소유자: ${if (b.ownerName.isNotBlank()) "${b.ownerName} (${b.owner})" else b.owner}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary, maxLines = 1)
                }
                if (readPct != null) {
                    Text(
                        "  ·  $readPct% 읽음", style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.secondary, maxLines = 1,
                    )
                }
            }
        }
        Spacer(Modifier.width(8.dp))
        when {
            progress != null -> Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) {
                if (progress > 0f) CircularProgressIndicator(progress = { progress }) else CircularProgressIndicator()
            }
            owned != null -> FilledTonalButton(onClick = onOpen) { Text("읽기") }
            else -> Button(onClick = onDownload) { Text("받기") }
        }
        if (b.canEdit || isShared || b.visibility == "public") {
            Box {
                IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, "더 보기") }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    // 웹 카드의 단추와 같은 이름·순서
                    if (b.mine) DropdownMenuItem(text = { Text("독서토론방 만들기") }, onClick = { menu = false; onCreateRoom() })
                    if (b.canEdit) {
                        DropdownMenuItem(text = { Text("공개 설정") }, onClick = { menu = false; onShare() })
                        DropdownMenuItem(text = { Text("수정") }, onClick = { menu = false; onEdit() })
                        DropdownMenuItem(text = { Text("삭제") }, onClick = { menu = false; onDelete() })
                    }
                    if (b.visibility == "public") DropdownMenuItem(text = { Text("링크 복사") }, onClick = { menu = false; onCopyLink() })
                    if (isShared) DropdownMenuItem(text = { Text("목록에서 빼기") }, onClick = { menu = false; onLeave() })
                }
            }
        } else {
            Spacer(Modifier.width(12.dp))
        }
    }
}
