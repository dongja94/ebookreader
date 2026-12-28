package com.begent.ebookreader.ui

import android.graphics.Bitmap
import android.graphics.pdf.PdfRenderer
import android.os.ParcelFileDescriptor
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.outlined.AutoStories
import androidx.compose.material.icons.outlined.ViewDay
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.Bookmarks
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material3.Surface
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.data.BookEntry
import kotlinx.coroutines.DelicateCoroutinesApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.GlobalScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File

/** PdfRenderer는 한 번에 한 페이지만 열 수 있으므로 Mutex로 직렬화한다. */
private class PdfDoc(file: File) {
    private val pfd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    private val renderer = PdfRenderer(pfd)
    private val mutex = Mutex()
    private var closed = false
    val pageCount: Int = renderer.pageCount

    suspend fun render(index: Int, width: Int): Bitmap? = mutex.withLock {
        if (closed) return@withLock null
        withContext(Dispatchers.IO) {
            renderer.openPage(index).use { page ->
                val h = (width * page.height / page.width.toFloat()).toInt().coerceAtLeast(1)
                val bmp = Bitmap.createBitmap(width, h, Bitmap.Config.ARGB_8888)
                bmp.eraseColor(android.graphics.Color.WHITE)
                page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                bmp
            }
        }
    }

    suspend fun close() = mutex.withLock {
        if (!closed) {
            closed = true
            renderer.close()
            pfd.close()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, DelicateCoroutinesApi::class, ExperimentalFoundationApi::class)
@Composable
fun PdfReaderScreen(book: BookEntry, onBack: () -> Unit, onOpenRoom: (String) -> Unit = {}) {
    val library = AppGraph.library
    val doc = remember(book.id) { runCatching { PdfDoc(File(book.filePath)) }.getOrNull() }
    DisposableEffect(doc) {
        onDispose {
            // 렌더링 중일 수 있으므로 Mutex를 기다린 뒤 닫는다
            if (doc != null) GlobalScope.launch { runCatching { doc.close() } }
        }
    }
    var zoom by remember { mutableStateOf<Bitmap?>(null) }
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val social = remember(book.id) { ReaderSocial(book) }
    val socialUi = remember { SocialUi() }
    LaunchedEffect(book.id) { social.load() }
    val pages = doc?.pageCount ?: 0
    val listState = rememberLazyListState(
        book.lastPosition.coerceIn(0, (pages - 1).coerceAtLeast(0)), book.lastOffset,
    )
    val clampPage = { p: Int -> p.coerceIn(0, (pages - 1).coerceAtLeast(0)) }
    var pageMode by remember { mutableStateOf(AppGraph.prefs.pageMode) }
    val pagerState = rememberPagerState(initialPage = clampPage(book.lastPosition)) { pages }
    fun currentPage() = if (pageMode) pagerState.currentPage else listState.firstVisibleItemIndex
    fun jumpTo(p: Int, offset: Int = 0) {
        scope.launch { if (pageMode) pagerState.scrollToPage(clampPage(p)) else listState.scrollToItem(clampPage(p), offset) }
    }
    fun setPageMode(on: Boolean) {
        val cur = currentPage()
        AppGraph.prefs.pageMode = on
        pageMode = on
        if (on) pagerState.requestScrollToPage(cur) else listState.requestScrollToItem(cur)
    }

    Scaffold(
        containerColor = Color(0xFFE8E8E8),
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                title = { Text(book.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "뒤로") } },
                actions = {
                    if (social.rooms.isNotEmpty()) {
                        IconButton(onClick = { onOpenRoom(social.rooms.first().code) }) { Icon(Icons.Outlined.Forum, "독서토론방") }
                    }
                    IconButton(onClick = { socialUi.showBookmarks = true }) { Icon(Icons.Outlined.Bookmarks, "책갈피") }
                    IconButton(onClick = { setPageMode(!pageMode) }) {
                        if (pageMode) Icon(Icons.Outlined.ViewDay, "세로 스크롤로 보기")
                        else Icon(Icons.Outlined.AutoStories, "페이지로 넘겨 보기")
                    }
                },
            )
        },
    ) { pad ->
        if (doc == null) {
            Box(Modifier.fillMaxSize().padding(pad), contentAlignment = Alignment.Center) {
                Text("PDF를 열 수 없습니다", color = MaterialTheme.colorScheme.error)
            }
            return@Scaffold
        }
        SyncReadingPosition(
            book, doc.pageCount,
            current = { if (pageMode) pagerState.currentPage to 0 else listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset },
            jump = { p, o -> jumpTo(p, o) },
        ) { pct, device ->
            scope.launch {
                snackbar.showSnackbar("다른 기기${if (device.isNotBlank()) "($device)" else ""}에서 읽던 위치($pct%)로 이동했습니다")
            }
        }
        if (pageMode) BoxWithConstraints(
            Modifier.fillMaxSize().padding(top = pad.calculateTopPadding(), bottom = pad.calculateBottomPadding())
        ) {
            val widthPx = constraints.maxWidth.coerceIn(1, 1600)
            HorizontalPager(state = pagerState, modifier = Modifier.fillMaxSize(), beyondViewportPageCount = 1) { index ->
                val bmp by produceState<Bitmap?>(null, index, widthPx) {
                    value = runCatching { doc.render(index, widthPx) }.getOrNull()
                }
                val b = bmp
                val cc = social.comments.count { clampPage(it.position) == index }
                val marked = social.bookmarks.any { clampPage(it.position) == index }
                Box(
                    Modifier.fillMaxSize().padding(horizontal = 6.dp, vertical = 8.dp)
                        .pointerInput(index, b) {
                            detectTapGestures(
                                onTap = { pos ->
                                    val fx = pos.x / size.width
                                    when {
                                        fx < 0.25f && index > 0 -> scope.launch { pagerState.animateScrollToPage(index - 1) }
                                        fx > 0.75f && index < pages - 1 -> scope.launch { pagerState.animateScrollToPage(index + 1) }
                                        b != null -> zoom = b
                                    }
                                },
                                onLongPress = { socialUi.actionAt = index },
                            )
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    if (b == null) {
                        Box(Modifier.fillMaxWidth().aspectRatio(0.707f).background(Color.White))
                    } else {
                        Image(
                            bitmap = b.asImageBitmap(),
                            contentDescription = "${index + 1}페이지",
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxSize(),
                        )
                    }
                    if (cc > 0 || marked) {
                        Row(Modifier.align(Alignment.TopEnd).padding(8.dp)) {
                            if (marked) Text("🔖", modifier = Modifier.padding(end = 6.dp))
                            if (cc > 0) {
                                Surface(
                                    color = Color.White.copy(alpha = 0.92f), shape = RoundedCornerShape(10.dp),
                                    modifier = Modifier.clickable { socialUi.commentsAt = index },
                                ) { Text("💬 $cc", fontSize = 12.sp, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)) }
                            }
                        }
                    }
                }
            }
            Surface(
                color = Color.White.copy(alpha = 0.85f), shape = RoundedCornerShape(10.dp),
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 6.dp),
            ) {
                Text("${pagerState.currentPage + 1} / $pages", fontSize = 12.sp, modifier = Modifier.padding(horizontal = 10.dp, vertical = 2.dp))
            }
        } else BoxWithConstraints(Modifier.fillMaxSize()) {
            val widthPx = constraints.maxWidth.coerceIn(1, 1600)
            LazyColumn(
                state = listState,
                contentPadding = PaddingValues(top = pad.calculateTopPadding() + 8.dp, bottom = pad.calculateBottomPadding() + 16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(doc.pageCount) { index ->
                    val bmp by produceState<Bitmap?>(null, index, widthPx) {
                        value = runCatching { doc.render(index, widthPx) }.getOrNull()
                    }
                    val b = bmp
                    val cc = social.comments.count { clampPage(it.position) == index }
                    val marked = social.bookmarks.any { clampPage(it.position) == index }
                    Box {
                        if (b == null) {
                            Box(Modifier.fillMaxWidth().aspectRatio(0.707f).background(Color.White))
                        } else {
                            Image(
                                bitmap = b.asImageBitmap(),
                                contentDescription = "${index + 1}페이지",
                                contentScale = ContentScale.FillWidth,
                                modifier = Modifier.fillMaxWidth().combinedClickable(
                                    onClick = { zoom = b },
                                    onLongClick = { socialUi.actionAt = index },
                                ),
                            )
                        }
                        if (cc > 0 || marked) {
                            Row(Modifier.align(Alignment.TopEnd).padding(8.dp)) {
                                if (marked) Text("🔖", modifier = Modifier.padding(end = 6.dp))
                                if (cc > 0) {
                                    Surface(
                                        color = Color.White.copy(alpha = 0.92f), shape = RoundedCornerShape(10.dp),
                                        modifier = Modifier.clickable { socialUi.commentsAt = index },
                                    ) { Text("💬 $cc", fontSize = 12.sp, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)) }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    zoom?.let { ZoomImageDialog(it, onDismiss = { zoom = null }) }
    if (doc != null) {
        SocialLayer(
            social = social, ui = socialUi,
            preview = { "${it + 1}쪽" },
            anchor = { "" },
            resolve = { p, _ -> clampPage(p) },
            current = { currentPage() },
            jump = { idx -> jumpTo(idx) },
            onOpenRoom = onOpenRoom,
            message = { m -> scope.launch { snackbar.showSnackbar(m) } },
            launch = { block -> scope.launch { block() } },
        )
    }
}
