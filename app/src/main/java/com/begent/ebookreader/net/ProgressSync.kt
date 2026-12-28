package com.begent.ebookreader.net

import android.os.Build
import com.begent.ebookreader.data.AppGraph
import com.begent.ebookreader.data.BookEntry
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * 개인 ebook 의 읽은 위치를 서버와 맞춘다.
 * 로컬에 먼저 저장하고, 몇 초 뒤 서버로 보낸다. 서버는 "나중에 읽은 기기"의 위치를 남긴다.
 * 오프라인이면 조용히 넘어가고, 다음에 개인 ebook 목록을 새로 고칠 때 다시 맞춘다.
 */
object ProgressSync {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val pending = mutableMapOf<String, Job>()
    private val device: String = listOf(Build.MANUFACTURER, Build.MODEL).filter { it.isNotBlank() }.distinct().joinToString(" ").take(60)

    private val token get() = AppGraph.prefs.privateToken

    /** 읽는 중 위치가 바뀌면 호출: 3초 동안 더 안 움직이면 보낸다 */
    fun schedule(bookId: String) {
        val entry = AppGraph.library.get(bookId) ?: return
        if (entry.privateId == null || token == null) return
        synchronized(pending) {
            pending.remove(bookId)?.cancel()
            pending[bookId] = scope.launch {
                delay(3000)
                push(bookId)
            }
        }
    }

    /** 책을 닫을 때: 기다리지 않고 바로 보낸다 */
    fun flush(bookId: String) {
        synchronized(pending) { pending.remove(bookId)?.cancel() }
        scope.launch { push(bookId) }
    }

    private suspend fun push(bookId: String) {
        val t = token ?: return
        val e = AppGraph.library.get(bookId) ?: return
        val pid = e.privateId ?: return
        if (e.progressAt <= 0) return
        runCatching {
            val (remote, applied) = PrivateEbook.putProgress(t, pid, e.lastPosition, e.lastOffset, e.totalBlocks, e.progress, e.progressAt, device)
            // 그 사이 다른 기기에서 더 나중에 읽었으면 그 위치를 받아 둔다 (다음에 열 때 이어 읽기)
            if (!applied && remote != null && remote.updatedAt > e.progressAt) apply(e, remote)
        }
    }

    /** 책을 열 때: 서버 위치가 이 기기보다 나중이면 반영하고 돌려준다 (since = 열 때의 로컬 시각) */
    suspend fun pull(book: BookEntry): PProgress? {
        val t = token ?: return null
        val pid = book.privateId ?: return null
        val remote = withTimeoutOrNull(4000) { runCatching { PrivateEbook.getProgress(t, pid) }.getOrNull() } ?: return null
        if (remote.updatedAt <= book.progressAt + 1000) return null
        apply(book, remote)
        return remote
    }

    /** 개인 ebook 목록을 받은 뒤: 받은 책들의 위치를 양쪽으로 맞춘다 */
    fun reconcile(serverBooks: List<PBook>) {
        val byId = serverBooks.associateBy { it.id }
        for (e in AppGraph.library.books.value) {
            val b = e.privateId?.let(byId::get) ?: continue
            val r = b.progress
            when {
                r != null && r.updatedAt > e.progressAt + 1000 -> apply(e, r)
                e.progressAt > 0 && (r == null || e.progressAt > r.updatedAt + 1000) -> scope.launch { push(e.id) }
            }
        }
    }

    private fun apply(e: BookEntry, r: PProgress) {
        AppGraph.library.applyRemoteProgress(e.id, r.position, r.offset, r.total, r.percent, r.updatedAt)
    }
}
