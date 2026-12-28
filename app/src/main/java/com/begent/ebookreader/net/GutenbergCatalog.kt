package com.begent.ebookreader.net

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.jsoup.Jsoup
import org.jsoup.parser.Parser
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

object Http {
    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .addInterceptor { chain ->
            chain.proceed(chain.request().newBuilder().header("User-Agent", "EbookReader-Android/1.0").build())
        }
        .build()

    suspend fun getString(url: String): Pair<Int, String> = withContext(Dispatchers.IO) {
        client.newCall(Request.Builder().url(url).build()).execute().use { it.code to (it.body?.string() ?: "") }
    }

    suspend fun download(
        url: String,
        dest: File,
        headers: Map<String, String> = emptyMap(),
        onProgress: (Float) -> Unit,
    ) = withContext(Dispatchers.IO) {
        val req = Request.Builder().url(url).apply { headers.forEach { (k, v) -> header(k, v) } }.build()
        client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw IOException("다운로드 실패 (HTTP ${resp.code})")
            val body = resp.body ?: throw IOException("빈 응답")
            val total = body.contentLength()
            var read = 0L
            var lastReported = -1
            body.byteStream().use { input ->
                dest.outputStream().use { out ->
                    val buf = ByteArray(32 * 1024)
                    while (true) {
                        ensureActive()
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        read += n
                        if (total > 0) {
                            val pct = (read * 100 / total).toInt()
                            if (pct != lastReported) {
                                lastReported = pct
                                onProgress(pct / 100f)
                            }
                        }
                    }
                }
            }
        }
    }
}

data class GBook(
    val id: Int,
    val title: String,
    val authors: List<String>,
    val languages: List<String>,
    val epubUrl: String?,
    val coverUrl: String?,
    val downloads: Int,
)

data class GPage(val count: Int, val next: String?, val books: List<GBook>)

/**
 * Project Gutenberg 공식 OPDS 카탈로그 (https://www.gutenberg.org/ebooks/search.opds/)
 * 검색 문법: "sherlock holmes l.en" → 영어 도서만
 */
object GutenbergCatalog {
    private const val SITE = "https://www.gutenberg.org"
    private val ID = Regex("""/ebooks/(\d+)(\.opds)?$""")

    suspend fun search(query: String, language: String?): GPage {
        val q = listOfNotNull(query.trim().ifBlank { null }, language?.let { "l.$it" }).joinToString(" ")
        val url = "$SITE/ebooks/search.opds/".toHttpUrl().newBuilder().apply {
            addQueryParameter("sort_order", "downloads")
            if (q.isNotBlank()) addQueryParameter("query", q)
        }.build().toString()
        return page(url, language)
    }

    suspend fun page(url: String, language: String? = null): GPage {
        val (code, body) = Http.getString(url)
        if (code !in 200..299) throw IOException("서버 오류 (HTTP $code)")
        return withContext(Dispatchers.Default) { parse(body, language) }
    }

    private fun parse(xml: String, language: String?): GPage {
        val doc = Jsoup.parse(xml, "", Parser.xmlParser())
        val books = doc.select("entry").mapNotNull { e ->
            val id = ID.find(e.selectFirst("id")?.text().orEmpty())?.groupValues?.get(1)?.toIntOrNull()
                ?: return@mapNotNull null
            GBook(
                id = id,
                title = e.selectFirst("title")?.text()?.replace("\n", " ")?.trim().orEmpty(),
                authors = e.selectFirst("content")?.text()?.trim()?.ifBlank { null }?.let { listOf(it) } ?: emptyList(),
                languages = listOfNotNull(language),
                epubUrl = "$SITE/ebooks/$id.epub3.images",
                coverUrl = "$SITE/cache/epub/$id/pg$id.cover.medium.jpg",
                downloads = 0,
            )
        }
        val next = doc.select("link[rel=next]").firstOrNull()?.attr("href")?.ifBlank { null }
            ?.let { if (it.startsWith("http")) it else SITE + it }
        return GPage(count = books.size, next = next, books = books)
    }
}
