package com.begent.ebookreader.ui

import android.net.Uri
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.LibraryBooks
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.data.BookEntry
import com.begent.ebookreader.data.BookFormat
import com.begent.ebookreader.data.moveLocalNotesToServer
import com.begent.ebookreader.net.GBook
import com.begent.ebookreader.net.Http
import com.begent.ebookreader.net.PBook
import com.begent.ebookreader.net.PrivateEbook
import com.begent.ebookreader.net.ProgressSync
import com.begent.ebookreader.net.StoreUpdate
import com.begent.ebookreader.net.UnauthorizedException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import java.io.File

@Composable
fun AppTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val context = LocalContext.current
    val scheme = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ->
            if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        dark -> darkColorScheme(primary = Color(0xFF8FD3B8), secondary = Color(0xFFF2B84B))
        else -> lightColorScheme(primary = Color(0xFF2E5E4E), secondary = Color(0xFFB7791F))
    }
    MaterialTheme(colorScheme = scheme, content = content)
}

@Composable
fun AppRoot(incoming: MutableStateFlow<Uri?>, incomingRoom: MutableStateFlow<String?> = MutableStateFlow(null)) {
    val library = AppGraph.library
    val books by library.books.collectAsState()
    var tab by rememberSaveable { mutableIntStateOf(0) }
    var openId by rememberSaveable { mutableStateOf<String?>(null) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val store = remember { StoreState() }
    val privateState = remember { PrivateState() }
    val roomsState = remember { RoomsState() }
    var roomOpen by rememberSaveable { mutableStateOf<String?>(null) }
    var roomCall by rememberSaveable { mutableStateOf(false) }
    var webPage by rememberSaveable { mutableStateOf<WebPage?>(null) }
    var uploadUri by remember { mutableStateOf<Uri?>(null) } // 고른 파일: 공개 범위를 정하면 올린다

    // ----- 스토어 업데이트 알림: 앱을 켤 때 (6시간에 한 번) 새 버전을 확인해 알린다 -----
    var update by remember { mutableStateOf<StoreUpdate.Info?>(null) } // 확인된 새 버전
    var showUpdate by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        val prefs = AppGraph.prefs
        if (System.currentTimeMillis() - prefs.updateCheckedAt < 6 * 3600_000L) return@LaunchedEffect
        // 못 가져오면(네트워크 없음 등) 기록하지 않아 다음에 켤 때 다시 확인한다
        val result = runCatching { StoreUpdate.newer(context) }
        if (result.isFailure) return@LaunchedEffect
        prefs.updateCheckedAt = System.currentTimeMillis()
        val info = result.getOrNull() ?: return@LaunchedEffect
        update = info
        if (info.version != prefs.updateSkip) showUpdate = true
    }
    fun checkUpdateNow() {
        scope.launch {
            runCatching { StoreUpdate.newer(context) }
                .onSuccess { info ->
                    AppGraph.prefs.updateCheckedAt = System.currentTimeMillis()
                    update = info
                    if (info != null) showUpdate = true
                    else snackbar.showSnackbar("최신 버전입니다 (${StoreUpdate.currentVersion(context)})")
                }
                .onFailure { snackbar.showSnackbar(it.message ?: "업데이트를 확인하지 못했습니다") }
        }
    }
    update?.takeIf { showUpdate }?.let { info ->
        UpdateDialog(
            current = StoreUpdate.currentVersion(context),
            info = info,
            onUpdate = { showUpdate = false; StoreUpdate.open(context, info) },
            onLater = { showUpdate = false },
            onSkip = { showUpdate = false; AppGraph.prefs.updateSkip = info.version },
        )
    }

    // 초대 링크(https://privateebook.begentgroup.com/r/…)로 앱이 열리면 그 방으로
    val pendingRoom by incomingRoom.collectAsState()
    LaunchedEffect(pendingRoom) {
        val code = pendingRoom ?: return@LaunchedEffect
        incomingRoom.value = null
        roomCall = false
        roomOpen = code
    }
    fun openRoom(code: String, call: Boolean = false) {
        roomCall = call
        roomOpen = code
    }

    // 다른 앱에서 "열기/공유"로 전달된 파일 가져오기
    val pending by incoming.collectAsState()
    LaunchedEffect(pending) {
        val uri = pending ?: return@LaunchedEffect
        incoming.value = null
        runCatching { library.importUri(uri) }
            .onSuccess { openId = it.id; tab = 0 }
            .onFailure { snackbar.showSnackbar("가져오기 실패: ${it.message}") }
    }

    fun download(g: GBook) {
        val url = g.epubUrl ?: return
        if (store.downloads.containsKey(g.id)) return
        store.downloads[g.id] = 0f
        scope.launch {
            val tmp = File(context.cacheDir, "gutenberg_${g.id}.epub")
            try {
                Http.download(url, tmp) { store.downloads[g.id] = it }
                library.importFile(tmp, g.title, "gutenberg", g.id, g.authors.firstOrNull())
                snackbar.showSnackbar("'${g.title.take(30)}' 다운로드 완료 — 내 서재에 추가했습니다")
            } catch (e: Exception) {
                snackbar.showSnackbar("다운로드 실패: ${e.message}")
            } finally {
                tmp.delete()
                store.downloads.remove(g.id)
            }
        }
    }

    fun downloadPrivate(b: PBook) {
        val token = privateState.token ?: return
        if (privateState.downloads.containsKey(b.id)) return
        privateState.downloads[b.id] = 0f
        scope.launch {
            val tmp = File(context.cacheDir, "private_${b.id}.${b.format}")
            try {
                Http.download(b.fileUrl, tmp, PrivateEbook.authHeader(token)) { privateState.downloads[b.id] = it }
                val entry = library.importFile(tmp, b.title, "private", fallbackAuthor = b.author, privateId = b.id)
                // 다른 기기에서 읽던 위치가 있으면 이어서 읽도록
                b.progress?.let { p -> library.applyRemoteProgress(entry.id, p.position, p.offset, p.total, p.percent, p.updatedAt) }
                snackbar.showSnackbar("'${b.title.take(30)}' 다운로드 완료 — 내 서재에 추가했습니다")
            } catch (e: Exception) {
                if (e.message?.contains("HTTP 401") == true) privateState.clearSession("로그인이 만료되었습니다. 다시 로그인하세요")
                snackbar.showSnackbar("다운로드 실패: ${e.message}")
            } finally {
                tmp.delete()
                privateState.downloads.remove(b.id)
            }
        }
    }

    // 무료 ebook 을 서버가 받아 내 계정에 넣는다 (웹의 "내 ebook 에 담기")
    fun addFree(g: GBook) {
        if (store.adding[g.id] == true) return
        store.adding[g.id] = true
        scope.launch {
            try {
                val r = privateState.addFree(g.id)
                store.added[g.id] = r.book
                snackbar.showSnackbar(if (r.duplicate) "이미 내 ebook 에 있는 책입니다" else "'${r.book.title.take(30)}' 을(를) 내 ebook 에 담았습니다")
            } catch (e: Exception) {
                snackbar.showSnackbar(if (e is UnauthorizedException) "로그인이 만료되었습니다. 개인 ebook 탭에서 다시 로그인하세요" else (e.message ?: "담지 못했습니다"))
            } finally {
                store.adding.remove(g.id)
            }
        }
    }

    fun uploadError(e: Exception) {
        scope.launch {
            snackbar.showSnackbar(if (e is UnauthorizedException) "로그인이 만료되었습니다. 개인 ebook 탭에서 다시 로그인하세요" else "올리기 실패: ${e.message}")
        }
    }

    // 휴대폰의 파일을 골라 (웹의 "올리기" 처럼 공개 범위를 정한 뒤) 내 계정에 올리고, 내 서재에도 넣는다
    val uploadPicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null || privateState.uploadName != null) return@rememberLauncherForActivityResult
        uploadUri = uri
    }
    fun uploadPicked(uri: Uri, visibility: String, share: List<String>) {
        scope.launch {
            val name = library.displayName(uri) ?: "book"
            val tmp = File(context.cacheDir, "upload_${System.currentTimeMillis()}.bin")
            try {
                context.contentResolver.openInputStream(uri)!!.use { i -> tmp.outputStream().use { i.copyTo(it) } }
                val r = privateState.upload(tmp, name, visibility, share)
                if (books.none { it.privateId == r.book.id }) {
                    library.importFile(tmp, r.book.title, "private", fallbackAuthor = r.book.author, privateId = r.book.id)
                }
                snackbar.showSnackbar(if (r.duplicate) "이미 올린 ebook 입니다: ${r.book.title.take(30)}" else "'${r.book.title.take(30)}' 을(를) 내 계정에 올렸습니다")
            } catch (e: Exception) {
                uploadError(e)
            } finally {
                tmp.delete()
            }
        }
    }

    // 내 서재에 있는 책을 내 계정에 올린다 (다른 기기에서 받고 이어 읽기)
    fun uploadEntry(e: BookEntry) {
        if (privateState.uploadName != null) return
        scope.launch {
            try {
                val ext = e.format.name.lowercase()
                val name = e.title.replace(Regex("[\\\\/:*?\"<>|]"), "_").take(100) + ".$ext"
                val r = privateState.upload(File(e.filePath), name)
                library.setPrivateId(e.id, r.book.id)
                ProgressSync.flush(e.id)
                // 이 기기에만 있던 책갈피·코멘트도 내 계정으로 옮긴다
                val moved = privateState.token?.let { t -> runCatching { moveLocalNotesToServer(e.id, r.book.id, t) }.getOrNull() }
                val extra = moved?.takeIf { it.first + it.second > 0 }?.let { " (책갈피 ${it.first}개·코멘트 ${it.second}개도 옮김)" }.orEmpty()
                snackbar.showSnackbar((if (r.duplicate) "이미 올린 ebook 과 연결했습니다" else "'${e.title.take(30)}' 을(를) 내 계정에 올렸습니다") + extra)
            } catch (ex: Exception) {
                uploadError(ex)
            }
        }
    }

    uploadUri?.let { uri ->
        SharingDialog(
            bookTitle = remember(uri) { library.displayName(uri) ?: "ebook" },
            initialVisibility = "private",
            initialUsers = emptyList(),
            token = privateState.token.orEmpty(),
            onDismiss = { uploadUri = null },
            heading = "ebook 올리기 — 공개 범위",
            confirmText = "올리기",
            note = SHARE_COPYRIGHT_NOTE,
            showGuide = true,
        ) { vis, users ->
            uploadUri = null
            uploadPicked(uri, vis, users)
        }
    }

    webPage?.let { page ->
        SiteWebScreen(page, onClose = {
            webPage = null
            // 웹에서 바꾼 것(커넥터 계정, 관리자가 바꾼 책 등)을 반영
            scope.launch { privateState.refresh() }
        })
        return
    }

    roomOpen?.let { code ->
        // 방에서 나오면 목록을 새로 고친다 (참가·나가기 반영)
        RoomWebScreen(code, roomCall, onClose = {
            roomOpen = null
            privateState.token?.let { t -> scope.launch { roomsState.refresh(t) } }
        })
        return
    }

    val openBook = openId?.let { id -> books.firstOrNull { it.id == id } }
    if (openBook != null) {
        BackHandler { openId = null }
        // 진행률 저장으로 BookEntry가 바뀌어도 리더가 다시 초기화되지 않도록 처음 값을 고정
        val initial = remember(openBook.id) { openBook }
        when (initial.format) {
            BookFormat.EPUB -> EpubReaderScreen(initial, onBack = { openId = null }, onOpenRoom = { openRoom(it) })
            BookFormat.PDF -> PdfReaderScreen(initial, onBack = { openId = null }, onOpenRoom = { openRoom(it) })
        }
        return
    }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        bottomBar = {
            NavigationBar {
                NavigationBarItem(
                    selected = tab == 0, onClick = { tab = 0 },
                    icon = { Icon(Icons.AutoMirrored.Outlined.LibraryBooks, null) },
                    label = { Text("내 서재") },
                )
                // 웹 메뉴와 같은 순서: 개인 ebook(내·공유받은·공개) → 무료 ebook → 독서토론
                NavigationBarItem(
                    selected = tab == 2, onClick = { tab = 2 },
                    icon = { Icon(Icons.Outlined.Lock, null) },
                    label = { Text("개인 ebook") },
                )
                NavigationBarItem(
                    selected = tab == 1, onClick = { tab = 1 },
                    icon = { Icon(Icons.Outlined.Public, null) },
                    label = { Text("무료 ebook") },
                )
                NavigationBarItem(
                    selected = tab == 3, onClick = { tab = 3 },
                    icon = { Icon(Icons.Outlined.Forum, null) },
                    label = { Text("독서토론") },
                )
            }
        },
    ) { pad ->
        // 아래 탭 높이만큼 소비해 두면 화면 안의 imePadding 이 키보드와 겹치는 만큼만 띄운다
        Box(Modifier.fillMaxSize().padding(bottom = pad.calculateBottomPadding()).consumeWindowInsets(PaddingValues(bottom = pad.calculateBottomPadding()))) {
            when (tab) {
                0 -> LibraryScreen(
                    books = books,
                    onOpen = { openId = it.id },
                    snackbar = snackbar,
                    onUploadPrivate = if (privateState.token != null) ::uploadEntry else null,
                    onCheckUpdate = { if (update != null) showUpdate = true else checkUpdateNow() },
                    updateAvailable = update != null,
                )
                1 -> StoreScreen(
                    state = store,
                    books = books,
                    onDownload = ::download,
                    onOpen = { openId = it.id },
                    onAddPrivate = if (privateState.token != null) ::addFree else null,
                    onCreateRoom = { id -> roomsState.createFor = id; tab = 3 },
                )
                3 -> RoomsScreen(
                    state = roomsState,
                    privateState = privateState,
                    onOpenRoom = { code, call -> openRoom(code, call) },
                    onNeedLogin = { tab = 2 },
                    onMessage = { m -> scope.launch { snackbar.showSnackbar(m) } },
                )
                else -> PrivateScreen(
                    state = privateState,
                    books = books,
                    onDownload = ::downloadPrivate,
                    onOpen = { openId = it.id },
                    onPickUpload = { uploadPicker.launch(arrayOf("application/epub+zip", "application/pdf", "application/octet-stream")) },
                    onMessage = { m -> scope.launch { snackbar.showSnackbar(m) } },
                    onCreateRoom = { b -> roomsState.createFor = b.id; tab = 3 },
                    onOpenWeb = { webPage = it },
                )
            }
        }
    }
}
