package com.begent.ebookreader.data

import com.begent.ebookreader.net.PBookmark
import com.begent.ebookreader.net.PComment
import com.begent.ebookreader.net.PrivateEbook
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * 책갈피. 개인 ebook(서버에 있는 책)이고 로그인되어 있으면 서버에 저장해 다른 기기·웹에서도 보이고,
 * 그 밖의 책은 이 기기에만 저장한다.
 */
class BookmarkStore(private val book: BookEntry) {
    private val token get() = AppGraph.prefs.privateToken
    val remote: Boolean get() = book.privateId != null && token != null
    private val file get() = File(AppGraph.app.filesDir, "bookmarks/${book.id}.json")
    fun hasLocal(): Boolean = file.exists()

    suspend fun list(): List<PBookmark> =
        if (remote) PrivateEbook.bookmarks(token!!, book.privateId!!) else withContext(Dispatchers.IO) { readLocal() }

    suspend fun add(position: Int, offset: Int, anchor: String, name: String): PBookmark =
        if (remote) PrivateEbook.addBookmark(token!!, book.privateId!!, position, offset, anchor, name)
        else withContext(Dispatchers.IO) {
            val all = readLocal()
            val bm = PBookmark((all.maxOfOrNull { it.id } ?: 0) + 1, position, offset, anchor, name, System.currentTimeMillis())
            writeLocal(all + bm)
            bm
        }

    suspend fun rename(bm: PBookmark, name: String): PBookmark =
        if (remote) PrivateEbook.renameBookmark(token!!, bm.id, name)
        else withContext(Dispatchers.IO) {
            val nb = bm.copy(name = name)
            writeLocal(readLocal().map { if (it.id == bm.id) nb else it })
            nb
        }

    suspend fun delete(bm: PBookmark) {
        if (remote) PrivateEbook.deleteBookmark(token!!, bm.id)
        else withContext(Dispatchers.IO) { writeLocal(readLocal().filter { it.id != bm.id }) }
    }

    private fun readLocal(): List<PBookmark> = runCatching {
        val arr = JSONArray(file.readText())
        (0 until arr.length()).map {
            val o = arr.getJSONObject(it)
            PBookmark(o.getLong("id"), o.optInt("position"), o.optInt("offset"), o.optString("anchor"), o.optString("name"), o.optLong("createdAt"))
        }
    }.getOrDefault(emptyList())

    private fun writeLocal(list: List<PBookmark>) {
        file.parentFile?.mkdirs()
        val arr = JSONArray()
        list.forEach {
            arr.put(JSONObject().put("id", it.id).put("position", it.position).put("offset", it.offset)
                .put("anchor", it.anchor).put("name", it.name).put("createdAt", it.createdAt))
        }
        val tmp = File(file.path + ".tmp")
        tmp.writeText(arr.toString())
        tmp.renameTo(file)
    }
}

/**
 * 코멘트. 책을 읽다가 언제든 남긴다.
 * 개인 ebook 이고 로그인되어 있으면 서버에 저장한다 (처음에는 나만 보기, 같은 책의 독서토론방에 공유할 수 있다).
 * 그 밖의 책은 이 기기에만 나만 보기로 저장하고, 그 책을 내 계정에 올리면 서버로 옮긴다.
 */
class CommentStore(private val book: BookEntry) {
    private val token get() = AppGraph.prefs.privateToken
    val remote: Boolean get() = book.privateId != null && token != null
    private val file get() = localCommentFile(book.id)

    suspend fun add(position: Int, anchor: String, quote: String, text: String, room: String?, parentId: Int? = null): PComment =
        if (remote) PrivateEbook.addBookComment(token!!, book.privateId!!, position, anchor, quote, text, room, parentId)
        else withContext(Dispatchers.IO) {
            val all = readLocalComments(file)
            val c = PComment(
                id = (all.maxOfOrNull { it.id } ?: 0) + 1, roomCode = null, roomTitle = null, parentId = parentId,
                position = position, anchor = anchor, quote = quote, text = text, userId = null, userName = "나",
                username = AppGraph.prefs.privateUser.orEmpty(), createdAt = System.currentTimeMillis(),
            )
            writeLocalComments(file, all + c)
            c
        }

    suspend fun edit(c: PComment, text: String): PComment =
        if (remote) PrivateEbook.patchComment(token!!, c.id, text = text)
        else withContext(Dispatchers.IO) {
            val nc = c.copy(text = text, edited = true)
            writeLocalComments(file, readLocalComments(file).map { if (it.id == c.id) nc else it })
            nc
        }

    /** room: 방 코드 = 그 방에 공유, "" = 나만 보기로 (서버에 있는 책만) */
    suspend fun move(c: PComment, room: String): PComment =
        PrivateEbook.patchComment(token ?: error("로그인하세요"), c.id, moveTo = room)

    suspend fun delete(c: PComment) {
        if (remote) PrivateEbook.deleteComment(token!!, c.id)
        else withContext(Dispatchers.IO) { writeLocalComments(file, readLocalComments(file).filter { it.id != c.id && it.parentId != c.id }) }
    }

    suspend fun localList(): List<PComment> = withContext(Dispatchers.IO) { readLocalComments(file) }
}

private fun localCommentFile(bookId: String) = File(AppGraph.app.filesDir, "comments/$bookId.json")
private fun localBookmarkFile(bookId: String) = File(AppGraph.app.filesDir, "bookmarks/$bookId.json")

private fun readLocalComments(file: File): List<PComment> = runCatching {
    val arr = JSONArray(file.readText())
    (0 until arr.length()).map {
        val o = arr.getJSONObject(it)
        PComment(
            id = o.getInt("id"), roomCode = null, roomTitle = null, parentId = if (o.isNull("parentId")) null else o.optInt("parentId"),
            position = o.optInt("position"), anchor = o.optString("anchor"), quote = o.optString("quote"), text = o.optString("text"),
            userId = null, userName = "나", username = o.optString("username"), createdAt = o.optLong("createdAt"), edited = o.optBoolean("edited"),
        )
    }
}.getOrDefault(emptyList())

private fun writeLocalComments(file: File, list: List<PComment>) {
    file.parentFile?.mkdirs()
    val arr = JSONArray()
    list.forEach {
        arr.put(JSONObject().put("id", it.id).put("parentId", it.parentId ?: JSONObject.NULL).put("position", it.position)
            .put("anchor", it.anchor).put("quote", it.quote).put("text", it.text).put("username", it.username)
            .put("createdAt", it.createdAt).put("edited", it.edited))
    }
    val tmp = File(file.path + ".tmp")
    tmp.writeText(arr.toString())
    tmp.renameTo(file)
}

/**
 * 이 기기에만 있던 책을 내 계정에 올렸을 때, 이 기기의 책갈피·코멘트를 서버로 옮긴다 (나만 보기 코멘트로).
 * 옮긴 것은 이 기기에서 지운다. 돌려주는 값: (책갈피 수, 코멘트 수)
 */
suspend fun moveLocalNotesToServer(bookId: String, privateId: Int, token: String): Pair<Int, Int> = withContext(Dispatchers.IO) {
    val bmFile = localBookmarkFile(bookId)
    var bms = 0
    runCatching { JSONArray(bmFile.readText()) }.getOrNull()?.let { arr ->
        for (k in 0 until arr.length()) {
            val o = arr.getJSONObject(k)
            PrivateEbook.addBookmark(token, privateId, o.optInt("position"), o.optInt("offset"), o.optString("anchor"), o.optString("name"))
            bms++
        }
        bmFile.delete()
    }
    val cmFile = localCommentFile(bookId)
    val local = readLocalComments(cmFile)
    val newIds = HashMap<Int, Int>()
    // 원 코멘트를 먼저 올리고 답글을 붙인다
    for (c in local.sortedBy { if (it.parentId == null) 0 else 1 }) {
        val parent = c.parentId?.let { newIds[it] }
        if (c.parentId != null && parent == null) continue
        val r = PrivateEbook.addBookComment(token, privateId, c.position, c.anchor, c.quote, c.text, null, parent)
        newIds[c.id] = r.id
    }
    if (local.isNotEmpty()) cmFile.delete()
    bms to newIds.size
}
