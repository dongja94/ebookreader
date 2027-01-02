package com.begent.ebookreader.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFontFamilyResolver
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.EmojiSupportMatch
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.SkipNext
import androidx.compose.material.icons.filled.SkipPrevious
import androidx.compose.material.icons.outlined.Bookmarks
import androidx.compose.material.icons.outlined.Headphones
import androidx.compose.material.icons.outlined.Forum
import androidx.compose.material.icons.outlined.SmartToy
import androidx.compose.material.icons.outlined.TextFields
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.data.BookEntry
import com.begent.ebookreader.epub.Block
import com.begent.ebookreader.epub.EpubContent
import com.begent.ebookreader.epub.EpubParser
import com.begent.ebookreader.epub.anchor
import com.begent.ebookreader.epub.preview
import com.begent.ebookreader.epub.resolve
import com.begent.ebookreader.translate.Speaker
import com.begent.ebookreader.translate.TranslatorService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

data class WordSel(val block: Int, val range: IntRange, val word: String, val sentence: String)

sealed interface TransState {
    data object Loading : TransState
    data class Done(val text: String) : TransState
    data class Error(val message: String) : TransState
}

@Composable
fun EpubReaderScreen(book: BookEntry, onBack: () -> Unit, onOpenRoom: (String) -> Unit = {}) {
    val library = AppGraph.library
    val result by produceState<Result<EpubContent>?>(null, book.id) {
        value = withContext(Dispatchers.IO) {
            runCatching { EpubParser.parse(File(book.filePath), library.imageCacheDir(book.id)) }
        }
    }
    val r = result
    val content = r?.getOrNull()
    when {
        r == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        content == null -> Box(Modifier.fillMaxSize().padding(32.dp), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text("책을 열 수 없습니다", style = MaterialTheme.typography.titleMedium)
                Text(r.exceptionOrNull()?.message ?: "", color = MaterialTheme.colorScheme.error)
                Spacer(Modifier.height(16.dp))
                androidx.compose.material3.TextButton(onClick = onBack) { Text("돌아가기") }
            }
        }
        content.blocks.isEmpty() -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("표시할 내용이 없습니다")
        }
        else -> EpubReaderContent(book, content, onBack, onOpenRoom)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun EpubReaderContent(book: BookEntry, content: EpubContent, onBack: () -> Unit, onOpenRoom: (String) -> Unit) {
    val prefs = AppGraph.prefs
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val density = LocalDensity.current
    val fontResolver = LocalFontFamilyResolver.current
    val layoutDirection = LocalLayoutDirection.current
    // 페이지 나누기용 (책 전체를 한 번씩만 재므로 캐시는 필요 없다)
    val measurer = remember(density, fontResolver, layoutDirection) { TextMeasurer(fontResolver, density, layoutDirection, 0) }

    var fontSize by remember { mutableFloatStateOf(prefs.fontSize) }
    var theme by remember { mutableStateOf(prefs.theme) }
    var lookupOn by remember {
        mutableStateOf(book.isEnglishLike && (content.language.isBlank() || content.language.lowercase().startsWith("en")))
    }
    var pageMode by remember { mutableStateOf(prefs.pageMode) }
    var showToc by remember { mutableStateOf(false) }
    var showSettings by remember { mutableStateOf(false) }
    var wordSel by remember { mutableStateOf<WordSel?>(null) }
    var zoomImage by remember { mutableStateOf<String?>(null) }
    var transSheet by remember { mutableStateOf<Int?>(null) }
    val translations = remember { mutableStateMapOf<Int, TransState>() }
    val modelState by TranslatorService.state.collectAsState()

    val speaker = remember { Speaker(context) }
    DisposableEffect(Unit) { onDispose { speaker.shutdown() } }
    // 책 읽어주기 (TTS)
    val readAloud = remember(content) {
        com.begent.ebookreader.translate.ReadAloud(context, content.blocks.map { it.textOrNull() }, content.language, prefs.ttsRate)
    }
    DisposableEffect(readAloud) { onDispose { readAloud.shutdown() } }
    val ra by readAloud.state.collectAsState()
    val view = androidx.compose.ui.platform.LocalView.current
    DisposableEffect(ra.playing) { // 읽는 동안 화면이 꺼지지 않게
        view.keepScreenOn = ra.playing
        onDispose { view.keepScreenOn = false }
    }

    val colors = readerColors(theme)
    SystemBarAppearance(lightBars = theme != com.begent.ebookreader.data.ReaderTheme.DARK)

    val blocks = content.blocks
    val chapterStarts = remember(content) { content.chapters.map { it.startIndex }.filter { it > 0 }.toSet() }
    val social = remember(book.id) { ReaderSocial(book) }
    val socialUi = remember { SocialUi() }
    LaunchedEffect(book.id) { social.load() }
    val commentCounts by remember { derivedStateOf { social.comments.groupingBy { blocks.resolve(it.position, it.anchor) }.eachCount() } }
    val bookmarked by remember { derivedStateOf { social.bookmarks.map { blocks.resolve(it.position, it.anchor) }.toSet() } }
    val listState = rememberLazyListState(
        initialFirstVisibleItemIndex = book.lastPosition.coerceIn(0, blocks.size - 1),
        initialFirstVisibleItemScrollOffset = book.lastOffset,
    )

    // ----- 페이지 방식 상태 -----
    var paged by remember { mutableStateOf<Paged?>(null) }
    var pendingTarget by remember { mutableStateOf<Pair<Int, Float>?>(null) } // 페이지를 다 나눈 뒤 갈 곳
    var scrollTarget by remember { mutableStateOf<Pair<Int, Int>?>(null) } // 스크롤 방식으로 바꾼 뒤 갈 곳
    val pagerState = remember(paged) { PagerState(currentPage = paged?.start ?: 0) { paged?.pages?.size ?: 0 } }

    /** 지금 보고 있는 곳: (블록 번호, 블록 맨 위에서 px). 페이지를 나누는 중이면 null */
    fun currentPos(): Pair<Int, Int>? =
        if (pageMode) paged?.pages?.getOrNull(pagerState.currentPage)?.let { it.block to it.offsetPx.toInt() }
        else listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset

    fun currentBlock(): Int = currentPos()?.first ?: book.lastPosition.coerceIn(0, blocks.size - 1)

    fun jumpTo(block: Int, offset: Int = 0) {
        if (pageMode) {
            val p = paged
            if (p == null) pendingTarget = block to offset.toFloat()
            else scope.launch { pagerState.scrollToPage(p.pages.pageFor(block, offset.toFloat())) }
        } else {
            scope.launch { listState.scrollToItem(block, offset) }
        }
    }

    fun setPageMode(on: Boolean) {
        if (on == pageMode) return
        val cur = currentPos()
        prefs.pageMode = on
        if (on) {
            pendingTarget = cur?.let { it.first to it.second.toFloat() }
            paged = null
        } else {
            scrollTarget = cur
        }
        pageMode = on
    }

    /** 지금 화면 맨 위 글부터 읽기 시작 */
    fun startReadAloud() {
        if (pageMode) {
            val pg = paged?.pages?.getOrNull(pagerState.currentPage)
            val tp = pg?.pieces?.firstOrNull { it is TextPiece } as? TextPiece
            if (tp != null) readAloud.start(tp.block, tp.start)
            else readAloud.start(pg?.block ?: currentBlock(), 0)
        } else {
            readAloud.start(listState.firstVisibleItemIndex, 0)
        }
    }
    // 읽는 문장을 따라 페이지를 넘긴다 (스크롤 방식이면 화면 밖으로 나갈 때 그 문단으로)
    LaunchedEffect(ra.cur, pageMode, paged) {
        val c = ra.cur ?: return@LaunchedEffect
        if (!ra.active) return@LaunchedEffect
        if (pageMode) {
            val p = paged ?: return@LaunchedEffect
            val target = p.pages.pageForChar(c.block, c.start)
            if (target != pagerState.currentPage) pagerState.animateScrollToPage(target)
        } else {
            val visible = listState.layoutInfo.visibleItemsInfo
            val inView = visible.any { it.index == c.block && it.offset + it.size <= listState.layoutInfo.viewportEndOffset } ||
                (visible.size > 1 && c.block > visible.first().index && c.block < visible.last().index)
            if (!inView) listState.animateScrollToItem(c.block)
        }
    }
    LaunchedEffect(ra.message) {
        ra.message?.let { snackbar.showSnackbar(it); readAloud.clearMessage() }
    }
    // 단어 뜻을 볼 때는 읽기를 멈춘다
    LaunchedEffect(wordSel) { if (wordSel != null && ra.playing) readAloud.pause() }

    // 읽은 위치 저장 (개인 ebook 이면 서버와 동기화)
    SyncReadingPosition(
        book, blocks.size,
        current = { currentPos() },
        jump = { pos, offset -> jumpTo(pos, offset) },
    ) { pct, device ->
        scope.launch {
            snackbar.showSnackbar("다른 기기${if (device.isNotBlank()) "($device)" else ""}에서 읽던 위치($pct%)로 이동했습니다")
        }
    }
    LaunchedEffect(Unit) {
        TranslatorService.refreshState()
        if (lookupOn && !prefs.hintShown) {
            prefs.hintShown = true
            snackbar.showSnackbar("단어를 탭하면 뜻을, 문단을 길게 누르면 번역·책갈피·코멘트를 쓸 수 있어요")
        }
    }

    fun startTranslation(index: Int, text: String) {
        translations[index] = TransState.Loading
        scope.launch {
            translations[index] = try {
                TransState.Done(TranslatorService.translate(text))
            } catch (e: Exception) {
                TransState.Error(e.message ?: "번역 실패")
            }
        }
    }

    fun toggleTranslation(index: Int, text: String) {
        if (translations.containsKey(index)) translations.remove(index) else startTranslation(index, text)
    }

    val bodyStyle = TextStyle(
        fontSize = fontSize.sp,
        lineHeight = (fontSize * 1.6f).sp,
        color = colors.text,
        fontFamily = FontFamily.Serif,
        lineBreak = LineBreak.Simple, // 페이지를 나눌 때 잰 줄과 그릴 때 줄이 같도록
        // 이모지 글꼴(EmojiCompat)이 나중에 불러와지면 글자 폭이 바뀌어 페이지가 어긋나므로 쓰지 않는다
        platformStyle = PlatformTextStyle(emojiSupportMatch = EmojiSupportMatch.None),
    )

    fun styleFor(block: Block): TextStyle = if (block is Block.Heading) {
        val scale = when (block.level) { 1 -> 1.5f; 2 -> 1.35f; 3 -> 1.2f; else -> 1.1f }
        bodyStyle.copy(
            fontSize = (fontSize * scale).sp,
            lineHeight = (fontSize * scale * 1.3f).sp,
            fontWeight = FontWeight.Bold,
        )
    } else bodyStyle

    fun selectWord(block: Int, full: String, range: IntRange): Boolean {
        if (!lookupOn) return false
        wordSel = WordSel(block, range, full.substring(range.first, range.last + 1), sentenceAround(full, range))
        return true
    }

    Scaffold(
        containerColor = colors.bg,
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            TopAppBar(
                title = { Text(book.title, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 17.sp) },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "뒤로") }
                },
                actions = {
                    if (ra.active) {
                        // 책 읽어주기 조절
                        IconButton(onClick = { readAloud.prev() }) { Icon(Icons.Filled.SkipPrevious, "앞 문단") }
                        IconButton(onClick = { if (ra.playing) readAloud.pause() else readAloud.resume() }) {
                            if (ra.playing) Icon(Icons.Filled.Pause, "일시정지") else Icon(Icons.Filled.PlayArrow, "읽기")
                        }
                        IconButton(onClick = { readAloud.next() }) { Icon(Icons.Filled.SkipNext, "다음 문단") }
                        TextButton(onClick = {
                            val rates = listOf(0.8f, 1.0f, 1.2f, 1.5f, 2.0f)
                            val r = rates[(rates.indexOfFirst { it >= ra.rate - 0.01f }.coerceAtLeast(0) + 1) % rates.size]
                            prefs.ttsRate = r
                            readAloud.setRate(r)
                        }) { Text("${ra.rate}×", color = colors.text, fontSize = 13.sp) }
                        IconButton(onClick = { readAloud.close() }) { Icon(Icons.Filled.Close, "읽어주기 끄기") }
                    } else {
                    IconButton(onClick = { startReadAloud() }) { Icon(Icons.Outlined.Headphones, "소리 내어 읽기") }
                    if (social.rooms.isNotEmpty()) {
                        IconButton(onClick = { onOpenRoom(social.rooms.first().code) }) { Icon(Icons.Outlined.Forum, "독서토론방") }
                    }
                    IconButton(onClick = { socialUi.showBookmarks = true }) { Icon(Icons.Outlined.Bookmarks, "책갈피·코멘트") }
                    IconButton(onClick = { socialUi.askAi = -1 }) { Icon(Icons.Outlined.SmartToy, "AI 와 이야기하기") }
                    if (content.chapters.size > 1) {
                        IconButton(onClick = { showToc = true }) { Icon(Icons.AutoMirrored.Outlined.List, "목차") }
                    }
                    IconButton(onClick = { showSettings = true }) { Icon(Icons.Outlined.TextFields, "보기 설정") }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = colors.bg,
                    titleContentColor = colors.text,
                    navigationIconContentColor = colors.text,
                    actionIconContentColor = colors.text,
                ),
            )
        },
    ) { pad ->
        Box(Modifier.fillMaxSize()) {
            if (pageMode) {
                // ---------- 페이지 방식 ----------
                BoxWithConstraints(
                    Modifier.fillMaxSize().padding(top = pad.calculateTopPadding(), bottom = pad.calculateBottomPadding() + 26.dp)
                ) {
                    val hPad = 22.dp // 스크롤 방식과 같은 글 폭이어야 두 방식의 위치(px)가 맞는다
                    val vPad = 10.dp
                    val boxWidth = constraints.maxWidth.toFloat().coerceAtLeast(1f)
                    val metrics = with(density) {
                        PageMetrics(
                            width = (constraints.maxWidth - 2 * hPad.roundToPx()).coerceAtLeast(50),
                            height = (constraints.maxHeight - 2 * vPad.roundToPx()).coerceAtLeast(50),
                            // 아래 페이지 그리기의 padding 과 같은 값 (padding 은 정수 px 로 반올림된다)
                            paraGap = (fontSize * 0.75f).dp.roundToPx(),
                            headingTop = (fontSize * 0.8f).dp.roundToPx(),
                            imagePad = 2 * 10.dp.roundToPx(),
                            bodyLine = (fontSize * 1.6f).sp.toPx(),
                        )
                    }
                    LaunchedEffect(metrics, fontSize) {
                        // 다시 나누기 전에 보던 곳 (글자 크기가 바뀌었으면 px 위치도 비율로 옮긴다)
                        val old = paged
                        val oldKey = old?.pages?.getOrNull(pagerState.currentPage)?.let {
                            it.block to it.offsetPx * (fontSize / old.fontSize)
                        }
                        val pages = paginate(blocks, measurer, ::styleFor, metrics, chapterStarts)
                        val target = pendingTarget ?: oldKey
                            ?: (book.lastPosition.coerceIn(0, blocks.size - 1) to book.lastOffset.toFloat())
                        pendingTarget = null
                        paged = Paged(pages, pages.pageFor(target.first, target.second), fontSize)
                    }
                    val p = paged
                    if (p == null) {
                        Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
                            CircularProgressIndicator(color = colors.sub)
                            Spacer(Modifier.height(12.dp))
                            Text("페이지를 나누는 중…", color = colors.sub, fontSize = 13.sp)
                        }
                    } else {
                        // 화면 왼쪽·오른쪽을 누르면 넘긴다 (단어를 누르면 뜻 보기가 먼저)
                        fun edge(fx: Float) {
                            val cur = pagerState.currentPage
                            val to = when {
                                fx < 0.3f -> cur - 1
                                fx > 0.7f -> cur + 1
                                else -> return
                            }.coerceIn(0, p.pages.size - 1)
                            if (to != cur) scope.launch { pagerState.animateScrollToPage(to) }
                        }
                        HorizontalPager(
                            state = pagerState,
                            modifier = Modifier.fillMaxSize(),
                            beyondViewportPageCount = 1,
                        ) { pi ->
                            val page = p.pages[pi]
                            Box(
                                Modifier.fillMaxSize()
                                    .pointerInput(pi) { detectTapGestures(onTap = { pos -> edge(pos.x / size.width) }) }
                                    .padding(horizontal = hPad, vertical = vPad)
                            ) {
                                Column(Modifier.fillMaxWidth()) {
                                    page.pieces.forEachIndexed { idx, piece ->
                                        val b = blocks.getOrNull(piece.block) ?: return@forEachIndexed
                                        when (piece) {
                                            is ImagePiece -> if (b is Block.Image) {
                                                AsyncImage(
                                                    model = File(b.path),
                                                    contentDescription = null,
                                                    contentScale = ContentScale.Fit,
                                                    modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp)
                                                        .height(with(density) { piece.heightPx.toDp() })
                                                        .pointerInput(b.path) {
                                                            detectTapGestures(
                                                                onTap = { zoomImage = b.path },
                                                                onLongPress = { socialUi.actionAt = piece.block },
                                                            )
                                                        },
                                                )
                                            }
                                            is TextPiece -> {
                                                val full = b.textOrNull().orEmpty()
                                                val slice = full.substring(piece.start, piece.end.coerceAtMost(full.length)).trimEnd('\n', '\r')
                                                val sel = wordSel?.takeIf { it.block == piece.block }?.range
                                                val hl = sel?.takeIf { it.first >= piece.start && it.last < piece.start + slice.length }
                                                    ?.let { (it.first - piece.start)..(it.last - piece.start) }
                                                    ?: ra.cur?.takeIf { ra.active && it.block == piece.block }?.let { c ->
                                                        // 읽고 있는 문장 (이 조각에 들어 있는 부분만)
                                                        val a = maxOf(c.start, piece.start) - piece.start
                                                        val z = minOf(c.end, piece.start + slice.length) - piece.start
                                                        if (z > a) a until z else null
                                                    }
                                                val cc = commentCounts[piece.block] ?: 0
                                                val marked = piece.block in bookmarked
                                                Box(
                                                    Modifier.fillMaxWidth().padding(
                                                        top = if (b is Block.Heading && piece.first && idx > 0) (fontSize * 0.8f).dp else 0.dp,
                                                        // 문단 아래 여백은 다음 조각과의 사이에만: 페이지 마지막 조각에 붙이면
                                                        // 남은 높이가 빠듯할 때 그 여백만큼 글이 눌려 맨 아래 줄이 잘린다
                                                        bottom = if (piece.last && idx < page.pieces.lastIndex) (fontSize * 0.75f).dp else 0.dp,
                                                    )
                                                ) {
                                                    TappableText(
                                                        text = slice,
                                                        style = styleFor(b),
                                                        highlight = hl,
                                                        highlightColor = colors.highlight,
                                                        onWordTap = { r -> selectWord(piece.block, full, (r.first + piece.start)..(r.last + piece.start)) },
                                                        onLongPress = { socialUi.actionAt = piece.block },
                                                        onMiss = { wx -> edge(wx / boxWidth) },
                                                        intercept = { wx ->
                                                            val fx = wx / boxWidth
                                                            (fx < 0.1f || fx > 0.9f).also { if (it) edge(fx) }
                                                        },
                                                    )
                                                    if ((cc > 0 || marked) && (piece.first || idx == 0)) {
                                                        MarkGutter(
                                                            marked = marked, comments = cc, colors = colors,
                                                            modifier = Modifier.align(Alignment.TopStart).offset(x = (-21).dp),
                                                            onClick = {
                                                                if (cc > 0) socialUi.commentsAt = piece.block else socialUi.showBookmarks = true
                                                            },
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            } else {
                // ---------- 세로 스크롤 방식 ----------
                LaunchedEffect(scrollTarget) {
                    scrollTarget?.let { listState.scrollToItem(it.first, it.second) }
                    scrollTarget = null
                }
                LazyColumn(
                    state = listState,
                    contentPadding = PaddingValues(
                        start = 22.dp, end = 22.dp,
                        top = pad.calculateTopPadding() + 8.dp,
                        bottom = pad.calculateBottomPadding() + 56.dp,
                    ),
                ) {
                    itemsIndexed(blocks) { i, block ->
                        when (block) {
                            is Block.Image -> AsyncImage(
                                model = File(block.path),
                                contentDescription = null,
                                contentScale = ContentScale.FillWidth,
                                modifier = Modifier.fillMaxWidth().padding(vertical = 10.dp)
                                    .clickable { zoomImage = block.path },
                            )
                            is Block.Heading, is Block.Para -> {
                                val text = block.textOrNull().orEmpty()
                                Column(
                                    Modifier.padding(
                                        top = if (block is Block.Heading) (fontSize * 0.8f).dp else 0.dp,
                                        bottom = (fontSize * 0.75f).dp,
                                    )
                                ) {
                                    TappableText(
                                        text = text,
                                        style = styleFor(block),
                                        highlight = wordSel?.takeIf { it.block == i }?.range
                                            ?: ra.cur?.takeIf { ra.active && it.block == i && it.end > it.start }?.let { it.start until it.end },
                                        highlightColor = colors.highlight,
                                        onWordTap = { range -> selectWord(i, text, range) },
                                        onLongPress = { socialUi.actionAt = i },
                                    )
                                    val cc = commentCounts[i] ?: 0
                                    if (cc > 0 || i in bookmarked) {
                                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 4.dp)) {
                                            if (i in bookmarked) Text("🔖", fontSize = 13.sp, modifier = Modifier.padding(end = 8.dp))
                                            if (cc > 0) {
                                                Surface(
                                                    color = colors.transBg, shape = RoundedCornerShape(10.dp),
                                                    modifier = Modifier.clickable { socialUi.commentsAt = i },
                                                ) { Text("💬 $cc", fontSize = 12.sp, color = colors.sub, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp)) }
                                            }
                                        }
                                    }
                                    translations[i]?.let { TranslationBox(it, colors, fontSize) }
                                }
                            }
                        }
                    }
                }
            }

            // 진행률 / 쪽 번호 / 모델 다운로드 상태
            val progress by remember(pageMode, pagerState) {
                derivedStateOf {
                    if (pageMode) {
                        val n = paged?.pages?.size ?: 0
                        if (n <= 1) 100 else pagerState.currentPage * 100 / (n - 1)
                    } else if (blocks.size <= 1) 100 else (listState.firstVisibleItemIndex * 100 / (blocks.size - 1))
                }
            }
            Row(
                Modifier.align(Alignment.BottomCenter).fillMaxWidth()
                    .padding(bottom = pad.calculateBottomPadding() + 6.dp, start = 22.dp, end = 22.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (modelState == TranslatorService.ModelState.DOWNLOADING) {
                    CircularProgressIndicator(Modifier.size(12.dp), strokeWidth = 1.5.dp, color = colors.sub)
                    Spacer(Modifier.width(6.dp))
                    Text("번역 모델 내려받는 중 (최초 1회)", fontSize = 11.sp, color = colors.sub)
                }
                Spacer(Modifier.weight(1f))
                val label = paged?.takeIf { pageMode }?.let { "${pagerState.currentPage + 1} / ${it.pages.size} · $progress%" } ?: "$progress%"
                Surface(color = colors.bg.copy(alpha = 0.9f), shape = RoundedCornerShape(10.dp)) {
                    Text(label, fontSize = 12.sp, color = colors.sub, modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp))
                }
            }
        }
    }

    wordSel?.let { sel ->
        WordSheet(sel, speaker, onDismiss = { wordSel = null; speaker.stop() })
    }
    if (showToc) {
        TocSheet(
            content,
            currentIndex = currentBlock(),
            onJump = { idx -> jumpTo(idx) },
            onDismiss = { showToc = false },
        )
    }
    if (showSettings) {
        ReaderSettingsSheet(
            fontSize = fontSize,
            onFontSize = { fontSize = it; prefs.fontSize = it },
            theme = theme,
            onTheme = { theme = it; prefs.theme = it },
            lookupOn = lookupOn,
            onLookup = { lookupOn = it },
            pageMode = pageMode,
            onPageMode = { setPageMode(it) },
            onDismiss = { showSettings = false },
        )
    }
    // 페이지 방식에서는 번역을 아래 시트로 보여 준다 (펼치면 페이지가 넘치므로)
    transSheet?.let { idx ->
        ModalBottomSheet(onDismissRequest = { transSheet = null }, containerColor = colors.bg) {
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 28.dp).navigationBarsPadding()) {
                Text(
                    blocks.getOrNull(idx)?.preview() ?: "",
                    color = colors.sub, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                translations[idx]?.let { TranslationBox(it, colors, fontSize) }
            }
        }
    }
    zoomImage?.let { path -> ZoomImageDialog(File(path), onDismiss = { zoomImage = null }) }
    val aiSource = remember(content) {
        AiSource(
            title = book.title, author = book.author, count = blocks.size,
            text = { blocks.getOrNull(it)?.textOrNull() },
            chapterOf = { i ->
                val k = content.chapters.indexOfLast { it.startIndex <= i }
                val start = if (k >= 0) content.chapters[k].startIndex else 0
                val end = content.chapters.getOrNull(k + 1)?.startIndex ?: blocks.size
                (start until end) to (content.chapters.getOrNull(k)?.title ?: "")
            },
            serverBookId = book.privateId,
        )
    }
    SocialLayer(
        social = social, ui = socialUi,
        preview = { blocks.getOrNull(it)?.preview() ?: "" },
        anchor = { blocks.getOrNull(it)?.anchor() ?: "" },
        resolve = { p, a -> blocks.resolve(p, a) },
        current = { currentBlock() },
        jump = { idx -> jumpTo(idx) },
        translateLabel = { idx ->
            if (!lookupOn || blocks.getOrNull(idx) is Block.Image) null
            else if (!pageMode && translations.containsKey(idx)) "번역 숨기기" else "한국어 번역 보기"
        },
        onTranslate = { idx ->
            val text = blocks.getOrNull(idx)?.textOrNull()
            if (text != null) {
                if (pageMode) {
                    if (translations[idx] == null || translations[idx] is TransState.Error) startTranslation(idx, text)
                    transSheet = idx
                } else toggleTranslation(idx, text)
            }
        },
        ai = aiSource,
        onOpenRoom = onOpenRoom,
        message = { m -> scope.launch { snackbar.showSnackbar(m) } },
        launch = { block -> scope.launch { block() } },
    )
}

/** 페이지 방식에서 문단 왼쪽 여백에 보이는 책갈피·코멘트 표시 */
@Composable
private fun MarkGutter(marked: Boolean, comments: Int, colors: ReaderColors, modifier: Modifier, onClick: () -> Unit) {
    Column(
        modifier.width(20.dp).clickable(onClick = onClick).padding(top = 2.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (marked) Text("🔖", fontSize = 11.sp)
        if (comments > 0) {
            Text(
                "$comments", fontSize = 10.sp, color = colors.sub,
                modifier = Modifier.background(colors.transBg, CircleShape).padding(horizontal = 5.dp),
            )
        }
    }
}

@Composable
private fun TappableText(
    text: String,
    style: TextStyle,
    highlight: IntRange?,
    highlightColor: Color,
    onWordTap: (IntRange) -> Boolean,
    onLongPress: () -> Unit,
    onMiss: (Float) -> Unit = {},
    /** 단어보다 먼저 처리할 탭 (화면 맨 가장자리 = 페이지 넘기기). 처리했으면 true */
    intercept: (Float) -> Boolean = { false },
) {
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val coords = remember { arrayOfNulls<LayoutCoordinates>(1) }
    val tap by rememberUpdatedState(onWordTap)
    val longPress by rememberUpdatedState(onLongPress)
    val miss by rememberUpdatedState(onMiss)
    val first by rememberUpdatedState(intercept)
    val annotated = remember(text, highlight, highlightColor) {
        buildAnnotatedString {
            append(text)
            if (highlight != null && highlight.last < text.length) {
                addStyle(SpanStyle(background = highlightColor), highlight.first, highlight.last + 1)
            }
        }
    }
    Text(
        annotated,
        style = style,
        onTextLayout = { layout = it },
        modifier = Modifier.fillMaxWidth()
            .onGloballyPositioned { coords[0] = it }
            .pointerInput(text) {
                detectTapGestures(
                    onTap = { pos ->
                        val wx = coords[0]?.takeIf { it.isAttached }?.localToWindow(pos)?.x ?: pos.x
                        if (first(wx)) return@detectTapGestures
                        val l = layout
                        val range = l?.let {
                            val offset = it.getOffsetForPosition(pos)
                            val line = it.getLineForOffset(offset)
                            // 줄 끝 바깥 빈 공간을 누른 경우는 단어가 아니다
                            if (pos.x > it.getLineRight(line) + 12f || pos.x < it.getLineLeft(line) - 12f) null
                            else wordRangeAt(text, offset)
                        }
                        if (range == null || !tap(range)) miss(wx)
                    },
                    onLongPress = { longPress() },
                )
            },
    )
}

@Composable
private fun TranslationBox(state: TransState, colors: ReaderColors, fontSize: Float) {
    Surface(
        color = colors.transBg,
        shape = RoundedCornerShape(8.dp),
        modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
    ) {
        Box(Modifier.padding(horizontal = 14.dp, vertical = 10.dp)) {
            when (state) {
                TransState.Loading -> Row(verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp, color = colors.sub)
                    Spacer(Modifier.width(8.dp))
                    Text("번역 중…", color = colors.sub, fontSize = (fontSize * 0.85f).sp)
                }
                is TransState.Done -> Text(
                    state.text,
                    color = colors.text,
                    fontSize = (fontSize * 0.9f).sp,
                    lineHeight = (fontSize * 0.9f * 1.6f).sp,
                )
                is TransState.Error -> Text(state.message, color = MaterialTheme.colorScheme.error, fontSize = 14.sp)
            }
        }
    }
}

/** 탭한 위치의 영어 단어 범위 */
internal fun wordRangeAt(text: String, offset: Int): IntRange? {
    if (text.isEmpty()) return null
    var i = offset.coerceIn(0, text.length - 1)
    if (!text[i].isLetter()) {
        if (i > 0 && text[i - 1].isLetter()) i-- else return null
    }
    fun isWordChar(c: Char) = c.isLetter() || c == '\'' || c == '’' || c == '-'
    var s = i
    while (s > 0 && isWordChar(text[s - 1])) s--
    var e = i + 1
    while (e < text.length && isWordChar(text[e])) e++
    while (s < e && !text[s].isLetter()) s++
    while (e > s && !text[e - 1].isLetter()) e--
    return if (s < e) s until e else null
}

/** 단어가 포함된 문장 */
internal fun sentenceAround(text: String, range: IntRange): String {
    val enders = charArrayOf('.', '!', '?', '\n', '。')
    var start = range.first
    while (start > 0 && text[start - 1] !in enders) start--
    var end = range.last + 1
    while (end < text.length && text[end] !in enders) end++
    if (end < text.length) end++
    return text.substring(start, end).trim().let { if (it.length > 500) it.take(500) + "…" else it }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TocSheet(content: EpubContent, currentIndex: Int, onJump: (Int) -> Unit, onDismiss: () -> Unit) {
    val current = content.chapters.indexOfLast { it.startIndex <= currentIndex }
    androidx.compose.material3.ModalBottomSheet(onDismissRequest = onDismiss) {
        Text(
            "목차",
            style = MaterialTheme.typography.titleMedium,
            modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp),
        )
        LazyColumn(contentPadding = PaddingValues(bottom = 32.dp), modifier = Modifier.navigationBarsPadding()) {
            itemsIndexed(content.chapters) { idx, ch ->
                Text(
                    ch.title,
                    style = MaterialTheme.typography.bodyLarge,
                    fontWeight = if (idx == current) FontWeight.Bold else FontWeight.Normal,
                    color = if (idx == current) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.fillMaxWidth()
                        .clickable {
                            onJump(ch.startIndex)
                            onDismiss()
                        }
                        .padding(horizontal = 24.dp, vertical = 12.dp),
                )
            }
        }
    }
}
