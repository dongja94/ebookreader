package com.begent.ebookreader.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import com.begent.ebookreader.epub.EpubParser
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.UUID

enum class BookFormat { EPUB, PDF }

data class BookEntry(
    val id: String,
    val title: String,
    val author: String,
    val language: String,
    val format: BookFormat,
    val filePath: String,
    val coverPath: String?,
    val addedAt: Long,
    val source: String,            // "local" | "gutenberg" | "private"
    val gutenbergId: Int? = null,
    val privateId: Int? = null,    // 개인 ebook 서버의 책 id
    val lastPosition: Int = 0,
    val lastOffset: Int = 0,
    val totalBlocks: Int = 0,
    val progressAt: Long = 0,      // 읽은 위치를 마지막으로 옮긴 시각 (서버 동기화 비교용)
) {
    val progress: Float
        get() = if (totalBlocks <= 1) 0f else (lastPosition.toFloat() / (totalBlocks - 1)).coerceIn(0f, 1f)

    /** 영어(또는 언어 정보 없음) 책이면 단어/문단 해석 기능을 기본으로 켠다. */
    val isEnglishLike: Boolean
        get() = language.isBlank() || language.lowercase().startsWith("en")
}

/** 앱 내부 저장소에 책 파일과 목록(library.json)을 보관한다. */
class Library(private val context: Context) {
    private val booksDir = File(context.filesDir, "books").apply { mkdirs() }
    private val coversDir = File(context.filesDir, "covers").apply { mkdirs() }
    private val indexFile = File(context.filesDir, "library.json")
    private val lock = Any()

    private val _books = MutableStateFlow(load())
    val books: StateFlow<List<BookEntry>> = _books.asStateFlow()

    fun imageCacheDir(bookId: String): File = File(context.cacheDir, "epub/$bookId").apply { mkdirs() }

    suspend fun importUri(uri: Uri): BookEntry = withContext(Dispatchers.IO) {
        val name = displayName(uri)
        val tmp = File.createTempFile("import", ".bin", context.cacheDir)
        try {
            val input = context.contentResolver.openInputStream(uri)
                ?: throw IOException("파일을 열 수 없습니다")
            input.use { i -> tmp.outputStream().use { i.copyTo(it) } }
            importFile(tmp, name?.substringBeforeLast('.'), source = "local")
        } finally {
            tmp.delete()
        }
    }

    suspend fun importFile(
        src: File,
        fallbackTitle: String?,
        source: String,
        gutenbergId: Int? = null,
        fallbackAuthor: String? = null,
        privateId: Int? = null,
    ): BookEntry = withContext(Dispatchers.IO) {
        val format = detectFormat(src)
            ?: throw IOException("지원하지 않는 형식입니다 (EPUB, PDF만 가능)")
        val id = UUID.randomUUID().toString()
        val dest = File(booksDir, "$id.${format.name.lowercase()}")
        src.copyTo(dest, overwrite = true)

        try {
            val coverFile = File(coversDir, "$id.img")
            val entry = when (format) {
                BookFormat.EPUB -> {
                    val meta = EpubParser.readMeta(dest)
                    meta.cover?.let { coverFile.writeBytes(it) }
                    BookEntry(
                        id = id,
                        title = meta.title ?: fallbackTitle ?: "제목 없음",
                        author = meta.author ?: fallbackAuthor ?: "",
                        language = meta.language ?: "",
                        format = format,
                        filePath = dest.absolutePath,
                        coverPath = coverFile.takeIf { it.exists() }?.absolutePath,
                        addedAt = System.currentTimeMillis(),
                        source = source,
                        gutenbergId = gutenbergId,
                        privateId = privateId,
                    )
                }
                BookFormat.PDF -> {
                    val pages = renderPdfCover(dest, coverFile)
                    BookEntry(
                        id = id,
                        title = fallbackTitle ?: "PDF 문서",
                        author = fallbackAuthor ?: "",
                        language = "",
                        format = format,
                        filePath = dest.absolutePath,
                        coverPath = coverFile.takeIf { it.exists() }?.absolutePath,
                        addedAt = System.currentTimeMillis(),
                        source = source,
                        gutenbergId = gutenbergId,
                        privateId = privateId,
                        totalBlocks = pages,
                    )
                }
            }
            synchronized(lock) {
                _books.update { listOf(entry) + it }
                save()
            }
            entry
        } catch (e: Exception) {
            dest.delete()
            throw if (e is IOException) e else IOException("책을 읽을 수 없습니다: ${e.message}", e)
        }
    }

    fun get(id: String): BookEntry? = _books.value.firstOrNull { it.id == id }

    /** 읽은 위치 저장. 위치가 실제로 바뀐 경우에만 progressAt 을 갱신한다 */
    fun updateProgress(id: String, position: Int, offset: Int, total: Int) {
        synchronized(lock) {
            val cur = get(id) ?: return
            val moved = cur.lastPosition != position || cur.lastOffset != offset
            if (!moved && cur.totalBlocks == total) return
            _books.update { list ->
                list.map {
                    if (it.id == id) it.copy(
                        lastPosition = position, lastOffset = offset, totalBlocks = total,
                        progressAt = if (moved) System.currentTimeMillis() else it.progressAt,
                    ) else it
                }
            }
            save()
        }
    }

    /** 다른 기기에서 읽은 위치(서버)를 받아 반영한다. total 이 다르면 비율로 옮긴다 */
    fun applyRemoteProgress(id: String, position: Int, offset: Int, total: Int, percent: Float, at: Long) {
        synchronized(lock) {
            val cur = get(id) ?: return
            val myTotal = if (cur.totalBlocks > 0) cur.totalBlocks else total
            val (pos, off) = if (total == myTotal || myTotal <= 1) position to offset
            else Math.round(percent * (myTotal - 1)) to 0
            _books.update { list ->
                list.map {
                    if (it.id == id) it.copy(lastPosition = pos.coerceAtLeast(0), lastOffset = off, totalBlocks = myTotal, progressAt = at) else it
                }
            }
            save()
        }
    }

    fun setPrivateId(id: String, privateId: Int?) {
        synchronized(lock) {
            _books.update { list -> list.map { if (it.id == id) it.copy(privateId = privateId, source = if (privateId != null) "private" else it.source) else it } }
            save()
        }
    }

    fun delete(id: String) {
        synchronized(lock) {
            val entry = _books.value.firstOrNull { it.id == id } ?: return
            File(entry.filePath).delete()
            entry.coverPath?.let { File(it).delete() }
            File(context.cacheDir, "epub/$id").deleteRecursively()
            _books.update { list -> list.filterNot { it.id == id } }
            save()
        }
    }

    private fun detectFormat(file: File): BookFormat? {
        val head = ByteArray(4)
        val n = file.inputStream().use { it.read(head) }
        if (n < 4) return null
        return when {
            head[0] == 'P'.code.toByte() && head[1] == 'K'.code.toByte() -> BookFormat.EPUB
            head[0] == '%'.code.toByte() && head[1] == 'P'.code.toByte() &&
                head[2] == 'D'.code.toByte() && head[3] == 'F'.code.toByte() -> BookFormat.PDF
            else -> null
        }
    }

    private fun renderPdfCover(pdf: File, out: File): Int {
        ParcelFileDescriptor.open(pdf, ParcelFileDescriptor.MODE_READ_ONLY).use { pfd ->
            PdfRenderer(pfd).use { renderer ->
                if (renderer.pageCount > 0) {
                    renderer.openPage(0).use { page ->
                        val w = 360
                        val h = (w * page.height / page.width.toFloat()).toInt().coerceAtLeast(1)
                        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
                        bmp.eraseColor(Color.WHITE)
                        page.render(bmp, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
                        out.outputStream().use { bmp.compress(Bitmap.CompressFormat.JPEG, 85, it) }
                        bmp.recycle()
                    }
                }
                return renderer.pageCount
            }
        }
    }

    fun displayName(uri: Uri): String? = runCatching {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/')

    private fun load(): List<BookEntry> = runCatching {
        if (!indexFile.exists()) return emptyList()
        val arr = JSONArray(indexFile.readText())
        (0 until arr.length()).mapNotNull { i ->
            val o = arr.getJSONObject(i)
            val entry = BookEntry(
                id = o.getString("id"),
                title = o.optString("title"),
                author = o.optString("author"),
                language = o.optString("language"),
                format = BookFormat.valueOf(o.optString("format", "EPUB")),
                filePath = o.getString("filePath"),
                coverPath = o.optString("coverPath").ifBlank { null },
                addedAt = o.optLong("addedAt"),
                source = o.optString("source", "local"),
                gutenbergId = if (o.has("gutenbergId")) o.getInt("gutenbergId") else null,
                privateId = if (o.has("privateId")) o.getInt("privateId") else null,
                lastPosition = o.optInt("lastPosition"),
                lastOffset = o.optInt("lastOffset"),
                totalBlocks = o.optInt("totalBlocks"),
                progressAt = o.optLong("progressAt"),
            )
            entry.takeIf { File(it.filePath).exists() }
        }
    }.getOrElse { emptyList() }

    private fun save() {
        val arr = JSONArray()
        _books.value.forEach { b ->
            arr.put(JSONObject().apply {
                put("id", b.id)
                put("title", b.title)
                put("author", b.author)
                put("language", b.language)
                put("format", b.format.name)
                put("filePath", b.filePath)
                put("coverPath", b.coverPath ?: "")
                put("addedAt", b.addedAt)
                put("source", b.source)
                b.gutenbergId?.let { put("gutenbergId", it) }
                b.privateId?.let { put("privateId", it) }
                put("lastPosition", b.lastPosition)
                put("lastOffset", b.lastOffset)
                put("totalBlocks", b.totalBlocks)
                put("progressAt", b.progressAt)
            })
        }
        val tmp = File(indexFile.parentFile, "library.json.tmp")
        tmp.writeText(arr.toString())
        tmp.renameTo(indexFile)
    }
}
