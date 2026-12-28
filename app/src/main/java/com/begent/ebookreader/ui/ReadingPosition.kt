package com.begent.ebookreader.ui

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.data.BookEntry
import com.begent.ebookreader.net.ProgressSync
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

/** 스크롤 목록으로 읽을 때 */
@Composable
fun SyncReadingPosition(
    book: BookEntry,
    listState: LazyListState,
    total: Int,
    onJumped: (Int, String) -> Unit = { _, _ -> },
) = SyncReadingPosition(
    book, total,
    current = { listState.firstVisibleItemIndex to listState.firstVisibleItemScrollOffset },
    jump = { pos, offset -> listState.scrollToItem(pos, offset) },
    onJumped = onJumped,
)

/**
 * 읽은 위치(블록 번호, 블록 맨 위에서 px)를 로컬에 저장하고, 개인 ebook 이면 서버와 맞춘다.
 * [current] 는 아직 위치를 모르면(페이지를 나누는 중) null 을 돌려준다.
 * 열 때 서버에 다른 기기에서 더 나중에 읽은 위치가 있으면 그리로 옮기고 onJumped(퍼센트, 기기) 를 부른다.
 */
@Composable
fun SyncReadingPosition(
    book: BookEntry,
    total: Int,
    current: () -> Pair<Int, Int>?,
    jump: suspend (Int, Int) -> Unit,
    onJumped: (Int, String) -> Unit = { _, _ -> },
) {
    val library = AppGraph.library
    var moved by remember { mutableStateOf(false) }
    val currentNow by rememberUpdatedState(current)
    val jumpNow by rememberUpdatedState(jump)

    LaunchedEffect(total) {
        var first: Int? = null // 처음 보인 위치. 여기서 벗어나면 직접 옮긴 것이다
        snapshotFlow { currentNow() }
            .filterNotNull()
            .collectLatest { (i, o) ->
                if (first == null) first = i else if (i != first) moved = true
                delay(600)
                withContext(Dispatchers.IO) { library.updateProgress(book.id, i, o, total) }
                ProgressSync.schedule(book.id)
            }
    }

    if (book.privateId != null) {
        LaunchedEffect(book.id) {
            val r = ProgressSync.pull(book) ?: return@LaunchedEffect
            if (moved || total <= 0) return@LaunchedEffect
            val sameLayout = r.total == total
            val pos = (if (sameLayout) r.position else (r.percent * (total - 1)).roundToInt()).coerceIn(0, total - 1)
            if (pos == currentNow()?.first) return@LaunchedEffect
            jumpNow(pos, if (sameLayout) r.offset else 0)
            onJumped((r.percent * 100).roundToInt(), r.device)
        }
    }

    DisposableEffect(book.id) {
        onDispose { ProgressSync.flush(book.id) }
    }
}
