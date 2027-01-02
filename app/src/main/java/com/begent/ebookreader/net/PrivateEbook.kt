package com.begent.ebookreader.net

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

data class PProgress(
    val position: Int,
    val offset: Int,
    val total: Int,
    val percent: Float,
    val device: String,
    val updatedAt: Long,
)

data class PBook(
    val id: Int,
    val title: String,
    val author: String,
    val format: String,
    val size: Long,
    val createdAt: Long,
    val fileUrl: String,
    val coverUrl: String?,
    val owner: String,
    val ownerName: String,
    val mine: Boolean,
    val canEdit: Boolean,
    val visibility: String,          // private | users | public
    val sharedWith: List<String>,
    val progress: PProgress?,
)

data class PUserHit(val username: String, val name: String)

data class PUser(val username: String, val name: String, val isAdmin: Boolean) {
    val display get() = name.ifBlank { username }
}

data class PLogin(val token: String, val user: PUser)

/** Begent 계정(SSO) 로그인 결과: 바로 로그인, 또는 처음이라 기존 계정 연결/새로 시작이 필요 */
sealed interface PSso {
    data class Ok(val login: PLogin) : PSso
    data class NeedLink(val linkToken: String, val name: String, val username: String) : PSso
}

/** 업로드 결과: duplicate 이면 같은 파일이 이미 계정에 있었던 것 */
data class PUpload(val book: PBook, val duplicate: Boolean)

class UnauthorizedException(message: String) : IOException(message)

/** 독서토론방. joinMode: open(신청 즉시) | password(비밀번호) | approval(방장 승인) */
data class PRoom(
    val code: String,
    val title: String,
    val description: String,
    val joinMode: String,
    val url: String,
    val bookId: Int,
    val bookTitle: String,
    val bookAuthor: String,
    val bookFormat: String,
    val coverUrl: String?,
    val owner: String,
    val ownerName: String,
    val memberCount: Int,
    val pendingCount: Int,
    val myStatus: String?,           // owner | active | pending | null
    val online: Int,
) {
    val isMember get() = myStatus == "owner" || myStatus == "active"
    val joinLabel get() = when (joinMode) { "password" -> "비밀번호 입력 후 참가"; "approval" -> "방장이 승인하면 참가"; else -> "신청 즉시 참가" }
}

/** 책의 한 위치에 단 코멘트. roomCode 가 없으면 나만 보고, 있으면 그 독서토론방 참가자끼리 공유한다 */
data class PComment(
    val id: Int,
    val roomCode: String?,
    val roomTitle: String?,
    val parentId: Int?,
    val position: Int,
    val anchor: String,
    val quote: String,
    val text: String,
    val userId: Int?,
    val userName: String,
    val username: String,
    val createdAt: Long,
    val edited: Boolean = false,
) {
    val isPrivate get() = roomCode == null
}

data class PBookmark(val id: Long, val position: Int, val offset: Int, val anchor: String, val name: String, val createdAt: Long)

enum class PScope(val query: String) { MINE("mine"), SHARED("shared"), PUBLIC("public") }

/** 개인 ebook 서버 (https://privateebook.begentgroup.com) */
object PrivateEbook {
    const val SITE = "https://privateebook.begentgroup.com"
    private val JSON = "application/json; charset=utf-8".toMediaType()

    /** 큰 파일 업로드용: 쓰기 제한 시간을 넉넉하게 */
    private val uploadClient: OkHttpClient by lazy {
        Http.client.newBuilder().writeTimeout(10, TimeUnit.MINUTES).readTimeout(5, TimeUnit.MINUTES).build()
    }

    fun authHeader(token: String) = mapOf("Authorization" to "Bearer $token")
    fun absolute(path: String) = if (path.startsWith("http")) path else SITE + path

    private suspend fun call(req: Request, client: OkHttpClient = Http.client): JSONObject = withContext(Dispatchers.IO) {
        try {
            client.newCall(req).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                val obj = runCatching { JSONObject(text) }.getOrNull()
                val err = obj?.optString("error")?.ifBlank { null }
                when {
                    resp.code == 401 -> throw UnauthorizedException(err ?: "다시 로그인하세요")
                    !resp.isSuccessful -> throw IOException(err ?: "서버 오류 (HTTP ${resp.code})")
                    obj == null -> throw IOException("서버 응답을 읽을 수 없습니다")
                    else -> obj
                }
            }
        } catch (e: IOException) {
            throw e
        } catch (e: Exception) {
            throw IOException(e.message ?: "네트워크 오류", e)
        }
    }

    private fun req(path: String, token: String) = Request.Builder().url(SITE + path).header("Authorization", "Bearer $token")

    private fun parseUser(u: JSONObject) = PUser(u.getString("username"), u.optString("name"), u.optBoolean("isAdmin"))

    /** Begent 계정 로그인: Custom Tab 에서 받은 code 를 서버가 교환한다 */
    suspend fun ssoExchange(code: String, verifier: String, redirectUri: String): PSso {
        val body = JSONObject().put("code", code).put("code_verifier", verifier).put("redirect_uri", redirectUri).put("client", "app")
        val obj = call(Request.Builder().url("$SITE/api/auth/sso/exchange").post(body.toString().toRequestBody(JSON)).build())
        if (obj.optBoolean("needLink")) {
            val p = obj.optJSONObject("profile")
            return PSso.NeedLink(obj.getString("linkToken"), p?.optString("name").orEmpty(), p?.optString("username").orEmpty())
        }
        return PSso.Ok(PLogin(obj.getString("token"), parseUser(obj.getJSONObject("user"))))
    }

    /** 처음 들어온 Begent 계정: mode = existing(기존 아이디·비밀번호 확인) | new */
    suspend fun ssoLink(linkToken: String, mode: String, username: String, password: String): PLogin {
        val body = JSONObject().put("linkToken", linkToken).put("mode", mode).put("client", "app")
        if (mode == "existing") body.put("username", username).put("password", password)
        val obj = call(Request.Builder().url("$SITE/api/auth/sso/link").post(body.toString().toRequestBody(JSON)).build())
        return PLogin(obj.getString("token"), parseUser(obj.getJSONObject("user")))
    }

    suspend fun me(token: String): PUser = parseUser(call(req("/api/me", token).build()).getJSONObject("user"))

    suspend fun logout(token: String) {
        runCatching { call(req("/api/logout", token).post(ByteArray(0).toRequestBody(null)).build()) }
    }

    suspend fun books(token: String, scope: PScope = PScope.MINE): List<PBook> {
        val obj = call(req("/api/books?scope=${scope.query}", token).build())
        val arr = obj.getJSONArray("books")
        return (0 until arr.length()).map { parseBook(arr.getJSONObject(it)) }
    }

    /** 파일을 내 계정에 올린다. onProgress 는 0..1 */
    suspend fun upload(
        token: String, file: File, name: String,
        visibility: String = "private", share: List<String> = emptyList(),
        onProgress: (Float) -> Unit,
    ): PUpload {
        val url = "$SITE/api/books".toHttpUrl().newBuilder().addQueryParameter("name", name).apply {
            if (visibility != "private") addQueryParameter("visibility", visibility)
            if (visibility == "users" && share.isNotEmpty()) addQueryParameter("share", share.joinToString(","))
        }.build()
        val body = ProgressBody(file, "application/octet-stream".toMediaType(), onProgress)
        val obj = call(Request.Builder().url(url).header("Authorization", "Bearer $token").post(body).build(), uploadClient)
        return PUpload(parseBook(obj.getJSONObject("book")), obj.optBoolean("duplicate"))
    }

    suspend fun setSharing(token: String, id: Int, visibility: String, users: List<String>): PBook {
        val body = JSONObject().put("visibility", visibility).put("sharedWith", JSONArray(users))
        val obj = call(req("/api/books/$id/sharing", token).put(body.toString().toRequestBody(JSON)).build())
        return parseBook(obj.getJSONObject("book"))
    }

    /** 공유할 사용자 검색 (아이디 앞부분·이름 일부, 2자 이상, 최대 10명) */
    suspend fun searchUsers(token: String, term: String): List<PUserHit> {
        val url = "$SITE/api/users/search".toHttpUrl().newBuilder().addQueryParameter("q", term).build()
        val arr = call(Request.Builder().url(url).header("Authorization", "Bearer $token").build()).getJSONArray("users")
        return (0 until arr.length()).map { arr.getJSONObject(it).let { o -> PUserHit(o.getString("username"), o.optString("name")) } }
    }

    /** 제목·저자 고치기 (웹의 "수정") */
    suspend fun editBook(token: String, id: Int, title: String, author: String): PBook {
        val body = JSONObject().put("title", title).put("author", author)
        val obj = call(req("/api/books/$id", token).patch(body.toString().toRequestBody(JSON)).build())
        return parseBook(obj.getJSONObject("book"))
    }

    /** 무료 ebook(Gutenberg)을 서버가 받아 내 계정에 넣는다. 같은 파일이면 있던 책 */
    suspend fun addFree(token: String, gutenbergId: Int): PUpload {
        val obj = call(req("/api/free/$gutenbergId/add", token).post(ByteArray(0).toRequestBody(null)).build(), uploadClient)
        return PUpload(parseBook(obj.getJSONObject("book")), obj.optBoolean("duplicate"))
    }

    /** 웹 화면을 앱 안에서 열 주소 (사이트 메뉴는 숨긴다) */
    fun webUrl(hash: String) = "$SITE/?app=1#$hash"

    /** 커넥터가 연결된 AI (claude·chatgpt·gemini). 내 "AI 커넥터 계정" 의 연결도 센다 */
    suspend fun aiConnected(token: String): List<String> {
        val a = call(req("/api/ai/grants", token).build()).optJSONArray("connected") ?: return emptyList()
        return (0 until a.length()).map { a.getString(it) }
    }

    /** AI 커넥터 계정을 지정했으면 내 아이디 (요청 글에 붙인다), 아니면 "" */
    suspend fun connectorFor(token: String): String {
        val o = call(req("/api/me/claude", token).build())
        return if (o.isNull("agent") || o.optJSONObject("agent") == null) "" else o.getJSONObject("me").optString("username")
    }

    suspend fun delete(token: String, id: Int) {
        call(req("/api/books/$id", token).delete().build())
    }

    /** 공유받은 ebook 을 내 목록에서 뺀다 */
    suspend fun leaveShare(token: String, id: Int) {
        call(req("/api/books/$id/share", token).delete().build())
    }

    suspend fun getProgress(token: String, id: Int): PProgress? {
        val obj = call(req("/api/books/$id/progress", token).build())
        return obj.optJSONObject("progress")?.let(::parseProgress)
    }

    /** 읽은 위치 저장. at 은 그 위치에서 읽은 시각 — 서버에 더 최근 것이 있으면 서버 것이 돌아온다 */
    suspend fun putProgress(
        token: String, id: Int, position: Int, offset: Int, total: Int, percent: Float, at: Long, device: String,
    ): Pair<PProgress?, Boolean> {
        val body = JSONObject()
            .put("position", position).put("offset", offset).put("total", total)
            .put("percent", percent.toDouble()).put("at", at).put("device", device)
        val obj = call(req("/api/books/$id/progress", token).put(body.toString().toRequestBody(JSON)).build())
        return obj.optJSONObject("progress")?.let(::parseProgress) to obj.optBoolean("applied")
    }

    // ---------- 독서토론방 ----------
    private fun json(o: JSONObject) = o.toString().toRequestBody(JSON)
    private fun JSONObject.str(k: String) = optString(k).takeIf { !isNull(k) }.orEmpty()

    private fun parseRoom(r: JSONObject): PRoom {
        val b = r.getJSONObject("book")
        return PRoom(
            code = r.getString("code"), title = r.str("title"), description = r.str("description"),
            joinMode = r.str("joinMode"), url = r.str("url"),
            bookId = b.getInt("id"), bookTitle = b.str("title"), bookAuthor = b.str("author"), bookFormat = b.str("format"),
            coverUrl = b.str("coverUrl").ifBlank { null }?.let(::absolute),
            owner = r.str("owner"), ownerName = r.str("ownerName"),
            memberCount = r.optInt("memberCount"), pendingCount = r.optInt("pendingCount"),
            myStatus = r.str("myStatus").ifBlank { null }, online = r.optInt("online"),
        )
    }

    private fun parseComment(c: JSONObject): PComment {
        val u = c.optJSONObject("user")
        return PComment(
            id = c.getInt("id"), roomCode = c.str("roomCode").ifBlank { null }, roomTitle = c.str("roomTitle").ifBlank { null },
            parentId = if (c.isNull("parentId")) null else c.optInt("parentId"),
            position = c.optInt("position"), anchor = c.str("anchor"), quote = c.str("quote"), text = c.str("text"),
            userId = u?.optInt("id"), userName = u?.let { it.str("name").ifBlank { it.str("username") } } ?: "알 수 없음",
            username = u?.str("username").orEmpty(),
            createdAt = c.optLong("createdAt"), edited = !c.isNull("updatedAt") && c.optLong("updatedAt") > 0,
        )
    }

    private fun parseBookmark(b: JSONObject) = PBookmark(
        b.getLong("id"), b.optInt("position"), b.optInt("offset"), b.str("anchor"), b.str("name"), b.optLong("createdAt"),
    )

    /** 초대 링크·코드 → 방 코드 (https://…/r/abc123 또는 abc123) */
    fun roomCodeOf(text: String): String? {
        val t = text.trim()
        Regex("/r/([A-Za-z0-9]{6,16})").find(t)?.let { return it.groupValues[1] }
        return t.takeIf { Regex("^[A-Za-z0-9]{6,16}$").matches(it) }
    }

    fun roomWebUrl(code: String, call: Boolean = false) = "$SITE/r/$code?app=1${if (call) "&call=1" else ""}"

    suspend fun rooms(token: String): List<PRoom> {
        val arr = call(req("/api/rooms", token).build()).getJSONArray("rooms")
        return (0 until arr.length()).map { parseRoom(arr.getJSONObject(it)) }
    }

    suspend fun room(token: String?, code: String): PRoom {
        val r = Request.Builder().url("$SITE/api/rooms/$code").apply { if (token != null) header("Authorization", "Bearer $token") }
        return parseRoom(call(r.build()).getJSONObject("room"))
    }

    suspend fun createRoom(token: String, bookId: Int, title: String, description: String, joinMode: String, password: String): PRoom {
        val body = JSONObject().put("bookId", bookId).put("title", title).put("description", description)
            .put("joinMode", joinMode).put("password", password)
        return parseRoom(call(req("/api/rooms", token).post(json(body)).build()).getJSONObject("room"))
    }

    /** 참가: 결과 상태(active | pending)와 방 */
    suspend fun joinRoom(token: String, code: String, password: String): Pair<String, PRoom> {
        val obj = call(req("/api/rooms/$code/join", token).post(json(JSONObject().put("password", password))).build())
        return obj.getString("status") to parseRoom(obj.getJSONObject("room"))
    }

    /** 이 책으로 만든, 내가 참가한 방들과 그 코멘트 */
    suspend fun bookComments(token: String, bookId: Int): Pair<List<PRoom>, List<PComment>> {
        val obj = call(req("/api/books/$bookId/comments", token).build())
        val rooms = obj.getJSONArray("rooms").let { a -> (0 until a.length()).map { parseRoom(a.getJSONObject(it)) } }
        val comments = obj.getJSONArray("comments").let { a -> (0 until a.length()).map { parseComment(a.getJSONObject(it)) } }
        return rooms to comments
    }

    suspend fun addComment(token: String, code: String, position: Int, anchor: String, quote: String, text: String, parentId: Int? = null): PComment {
        val body = JSONObject().put("position", position).put("anchor", anchor).put("quote", quote).put("text", text)
        if (parentId != null) body.put("parentId", parentId)
        return parseComment(call(req("/api/rooms/$code/comments", token).post(json(body)).build()).getJSONObject("comment"))
    }

    /** 책에 코멘트 남기기. room 이 없으면 나만 보기, parentId 면 답글 (원 코멘트와 같은 곳) */
    suspend fun addBookComment(token: String, bookId: Int, position: Int, anchor: String, quote: String, text: String, room: String?, parentId: Int? = null): PComment {
        val body = JSONObject().put("position", position).put("anchor", anchor).put("quote", quote).put("text", text)
        if (room != null) body.put("room", room)
        if (parentId != null) body.put("parentId", parentId)
        return parseComment(call(req("/api/books/$bookId/comments", token).post(json(body)).build()).getJSONObject("comment"))
    }

    /** 코멘트 고치기 (text) 또는 옮기기 (moveTo: 방 코드, "" = 나만 보기) */
    suspend fun patchComment(token: String, id: Int, text: String? = null, moveTo: String? = null): PComment {
        val body = JSONObject()
        if (text != null) body.put("text", text)
        if (moveTo != null) body.put("room", if (moveTo.isEmpty()) JSONObject.NULL else moveTo)
        return parseComment(call(req("/api/comments/$id", token).patch(json(body)).build()).getJSONObject("comment"))
    }

    suspend fun deleteComment(token: String, id: Int) {
        call(req("/api/comments/$id", token).delete().build())
    }

    // ---------- 책갈피 ----------
    suspend fun bookmarks(token: String, bookId: Int): List<PBookmark> {
        val arr = call(req("/api/books/$bookId/bookmarks", token).build()).getJSONArray("bookmarks")
        return (0 until arr.length()).map { parseBookmark(arr.getJSONObject(it)) }
    }

    suspend fun addBookmark(token: String, bookId: Int, position: Int, offset: Int, anchor: String, name: String): PBookmark {
        val body = JSONObject().put("position", position).put("offset", offset).put("anchor", anchor).put("name", name)
        return parseBookmark(call(req("/api/books/$bookId/bookmarks", token).post(json(body)).build()).getJSONObject("bookmark"))
    }

    suspend fun renameBookmark(token: String, id: Long, name: String): PBookmark =
        parseBookmark(call(req("/api/bookmarks/$id", token).patch(json(JSONObject().put("name", name))).build()).getJSONObject("bookmark"))

    suspend fun deleteBookmark(token: String, id: Long) {
        call(req("/api/bookmarks/$id", token).delete().build())
    }

    private fun parseProgress(p: JSONObject) = PProgress(
        position = p.optInt("position"),
        offset = p.optInt("offset"),
        total = p.optInt("total"),
        percent = p.optDouble("percent", 0.0).toFloat(),
        device = p.optString("device"),
        updatedAt = p.optLong("updatedAt"),
    )

    private fun parseBook(b: JSONObject): PBook {
        val shared = b.optJSONArray("sharedWith")
        return PBook(
            id = b.getInt("id"),
            title = b.optString("title"),
            author = b.optString("author"),
            format = b.optString("format"),
            size = b.optLong("size"),
            createdAt = b.optLong("createdAt"),
            fileUrl = absolute(b.getString("fileUrl")),
            coverUrl = b.optString("coverUrl").takeIf { it.isNotBlank() && it != "null" }?.let(::absolute),
            owner = b.optString("owner"),
            ownerName = b.optString("ownerName"),
            mine = b.optBoolean("mine"),
            canEdit = b.optBoolean("canEdit"),
            visibility = b.optString("visibility", "private"),
            sharedWith = if (shared == null) emptyList() else (0 until shared.length()).map { shared.getString(it) },
            progress = b.optJSONObject("progress")?.let(::parseProgress),
        )
    }
}

/** 올린 바이트 수를 알려 주는 파일 RequestBody */
private class ProgressBody(
    private val file: File,
    private val type: MediaType,
    private val onProgress: (Float) -> Unit,
) : RequestBody() {
    override fun contentType() = type
    override fun contentLength() = file.length()
    override fun writeTo(sink: BufferedSink) {
        val total = file.length().coerceAtLeast(1)
        var sent = 0L
        var lastPct = -1
        file.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                sink.write(buf, 0, n)
                sent += n
                val pct = (sent * 100 / total).toInt()
                if (pct != lastPct) {
                    lastPct = pct
                    onProgress(sent.toFloat() / total)
                }
            }
        }
    }
}
