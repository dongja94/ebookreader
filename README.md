# 이북 리더 (Android)

사진으로 만든 ebook을 보고, 무료 영어 ebook을 받아 읽으면서 단어 뜻과 문단 번역을 볼 수 있는 Android 앱입니다.

## 기능

| 기능 | 설명 |
|---|---|
| **내 서재** | Claude Desktop에서 만든 **EPUB / PDF**를 가져와 보관합니다. 사진(이미지)은 화면 폭에 맞춰 보여 주고, 탭하면 확대해서 볼 수 있습니다(두 손가락 확대, 두 번 탭). |
| **가져오는 방법** | ① 서재의 `ebook 가져오기` 버튼(여러 파일을 한 번에 선택 가능) ② 파일 앱·Google Drive에서 `공유 → 이북 리더` ③ EPUB 파일을 누른 뒤 `이북 리더로 열기` |
| **무료 ebook** | [Project Gutenberg](https://www.gutenberg.org)의 공개 도서 7만여 권을 검색하고 EPUB으로 내려받습니다(공식 OPDS 카탈로그 사용). 기본은 영어 도서를 인기순으로 보여 줍니다. 언어는 웹과 같은 12개(영어·모든 언어·한국어·프랑스어…)에서 고릅니다. `받기` 는 이 기기의 서재로, `⋮ → 내 ebook 에 담기` 는 서버가 받아 내 계정에 넣어 PC·휴대폰 어디서나 이어 읽습니다(`소개` 는 Gutenberg 페이지). |
| **개인 ebook** | [privateebook.begentgroup.com](https://privateebook.begentgroup.com) 에 **Begent 계정**(sso.begentgroup.com, 통합 로그인)으로 로그인해 내 ebook 을 올리고(+ 올리기, 또는 서재에서 길게 누르기) 다른 기기에서 받습니다. `내 ebook / 공유받은 / 공개` 세 목록, 책마다 공개 설정(비공개·특정 사용자·전체 공개). `+ 올리기` 는 파일을 고른 뒤 공개 범위를 정하고 올립니다. 위쪽 🔍 로 제목·저자 검색, 책의 `⋮` 메뉴는 웹 카드와 같은 `독서토론방 만들기 / 공개 설정 / 수정(제목·저자) / 삭제 / 링크 복사(전체 공개) / 목록에서 빼기` 입니다. **읽은 위치는 서버에도 저장**되어 다른 기기에서 이어 읽습니다. |
| **단어 뜻** | 영어 단어를 **탭**하면 한국어 뜻, 영영 정의·예문·유의어, 발음 듣기, 단어가 들어 있는 문장의 번역을 보여 줍니다. `running`, `studies`처럼 변형된 단어도 원형으로 찾아 줍니다. |
| **문단 번역** | 문단을 **길게 누르면** 바로 아래에 한국어 번역이 나타납니다. 다시 길게 누르면 닫힙니다. |
| **독서토론방** | `독서토론` 탭 또는 개인 ebook 의 `⋮ → 독서토론방 만들기`. 책 하나로 방을 만들면 초대 링크(`https://privateebook.begentgroup.com/r/코드`)가 생깁니다. 참가 방식은 **신청 즉시 참가 / 비밀번호 입력 후 참가 / 방장 승인 후 참가** 중에서 고릅니다. 참가하면 그 책을 받아 읽을 수 있습니다. 방에서는 대화, 위치 공유(`📍 지금 위치` → `이 위치로 이동`), 코멘트, **화상토론**을 합니다. 화상토론에서는 `발표권`을 가진 사람이 책장을 넘기면 다른 참가자의 화면도 같은 위치로 따라갑니다. 앱에서 링크를 누르면 바로 방으로 열립니다(App Links). |
| **책갈피·코멘트** | 문단을 길게 누르면 `번역 / 책갈피 만들기 / 코멘트 남기기 / AI 에게 묻기` 메뉴가 나옵니다. 책갈피와 코멘트는 독서토론방과 상관없이 **언제든** 남깁니다. 코멘트는 처음에 🔒 나만 보기이고, 같은 책의 독서토론방에 참가 중이면 바로 그 방에 공유하거나 나중에 `토론방에 공유` 로 옮길 수 있습니다(다시 나만 보기로 되돌릴 수도 있습니다). 토론방에 들어가면 전에 읽으며 남긴 내 코멘트가 보이고 `이 방에 공유` 로 올립니다. 같은 책이면 내 사본으로 읽어도 그 방 참가자들의 코멘트가 함께 보입니다. 서버에 없는 책의 책갈피·코멘트는 이 기기에 저장되고, 책을 내 계정에 올리면 함께 옮겨집니다. 책갈피 목록 위의 `코멘트` 로 책 전체 코멘트를 봅니다. |
| **AI 와 이야기하기** | 문단 메뉴의 `AI 에게 묻기` 또는 위쪽 🤖 버튼. 이 문단 / 앞뒤 문맥 / 이 장 전체와 질문(비우면 기본 질문)을 고르고, 한 목록에서 AI 를 고릅니다. **⚡ API 키 방식**(웹): `AI 연결` 에 넣은 내 Claude·GPT·Gemini API 키로 브라우저가 직접 불러 그 자리에서 답을 받고, `이 문단에 코멘트로 남기기` 로 🤖 코멘트(나만 보기)로 저장합니다. 키는 그 기기에만 있고 서버로 가지 않습니다. **커넥터 방식**: 내 Claude·ChatGPT·Gemini 앱/웹으로 넘깁니다. 그 AI 에 커넥터가 연결되어 있으면 책 번호·문단 범위만 보내 AI 가 직접 읽고, 아니면 본문과 그 범위의 코멘트를 글에 담습니다. 구독 그대로라 추가 요금이 없고, 클립보드에도 복사해 둡니다. Gemini 는 주소로 질문을 채울 수 없어 복사 후 붙여넣기 안내를 띄웁니다. 앱도 같은 두 방식입니다: API 키 방식은 앱이 직접 부르고(`net/AiApi.kt`), 커넥터 방식은 Claude·ChatGPT·Gemini 앱(없으면 웹)으로 공유합니다. 키·모델·켠 AI 는 앱 안의 웹 화면 `내 정보 → AI 연결` 에서 넣으며, 브리지(`window.PEApp`, `ui/AiBridge.kt`)로 앱 저장소(`data/AiConfig.kt`)에 저장되어 네이티브 리더와 함께 씁니다. AI 앱에서 돌아오면 코멘트를 다시 불러와 AI 가 남긴 코멘트가 보입니다. |
| **AI 커넥터** | 개인 ebook 사이트의 `AI 연결` 에 있는 주소(`https://privateebook.begentgroup.com/mcp`)를 Claude(맞춤 설정 → 커넥터)·ChatGPT(앱/커넥터)·Gemini(연결된 앱)에 **커스텀 커넥터**로 한 번 넣고 개인 ebook 계정으로 허용하면, 그 AI 앱에서 "지금 읽는 부분 얘기하자" 만으로 본문·읽은 위치·코멘트를 직접 읽습니다. `AI 연결` 에 AI 별 연결 상태가 보이고, 연결된 AI 는 `AI 에게 묻기` 목록에 자동으로 켜집니다. AI 가 `add_comment` 로 남긴 코멘트는 열어 둔 책 화면에 실시간으로 나타납니다. 연결은 `AI 연결` 에서 끊습니다. |
| **AI 커넥터 계정** | `AI 연결 → AI 커넥터 계정` 이 비어 있으면 커넥터에 내 계정으로 로그인해서 씁니다. 다른 계정(예: 가족·팀이 함께 쓰는 AI 에 연결된 계정)을 검색해 지정하면, 그 AI 에게 "내 개인 ebook 아이디는 hong 이야" 라고 알려 주는 것만으로 도구를 `user="hong"` 으로 불러 내 책·읽은 위치·코멘트로 처리하고, 코멘트도 내 이름으로 남깁니다. `AI 에게 묻기` 로 보내는 글에는 내 아이디가 자동으로 붙습니다. 지정한 계정 쪽 화면에는 자기를 지정한 사용자 목록이 보이고 `빼기` 로 뺄 수 있습니다. 내가 지정을 풀면 바로 막힙니다. |
| **앱·웹 화면 맞춤** | 안드로이드 앱과 웹(=PC 앱)의 메뉴 이름·순서와 기능을 맞췄습니다. 앱의 개인 ebook → 계정 아이콘(`내 정보`) 메뉴에 웹 메뉴와 같은 `AI 연결 / 배포 방법 / 사용자 관리(관리자) / 내 정보` 가 있고, 누르면 웹의 같은 화면(`/?app=1#ai` 등)을 앱 안에서 엽니다(`ui/SiteWebScreen.kt`). 웹 읽기 화면에도 앱처럼 `가A 보기 설정`(글자 크기·배경·넘기는 방식·영어 해석 도우미), 단어 뜻, 문단 번역, 🎧 소리 내어 읽기가 있고, 문단 메뉴 이름(`번역 / 책갈피 만들기 / 코멘트 남기기 / AI 에게 묻기`)도 같습니다. |
| **PC·브라우저** | 같은 기능을 웹에서도 씁니다. PC 의 Chrome·Edge 에서 사이트를 열고 `앱 설치`(주소창의 설치 아이콘)를 누르면 PC 앱(PWA)으로 설치됩니다. 웹의 `무료 ebook` 에서 Gutenberg 책을 찾아 `내 ebook 에 담기` 하면 PC·휴대폰 어디서나 이어 읽습니다. `PC 파일 열기`(또는 창에 끌어다 놓기)로 PC 의 EPUB·PDF 를 올리지 않고 바로 읽고, 설치한 PC 앱에서는 탐색기의 `.epub`·`.pdf` 를 `연결 프로그램 → 개인 ebook` 으로 엽니다. 휴대폰 앱에서 받은 무료 ebook 은 서재에서 길게 눌러 `개인 ebook 에 올리기` 하면 PC 에서 읽을 수 있습니다. |
| **읽기 설정** | 글자 크기, 배경(밝게/세피아/어둡게), 목차, 읽던 위치 자동 저장, 진행률 표시 |
| **소리 내어 읽기** | 읽기 화면 툴바의 🎧 를 누르면 지금 화면 맨 위 글부터 휴대폰 TTS 로 읽어 줍니다(EPUB). 읽는 문장이 칠해지고 페이지도 따라 넘어갑니다. 읽는 동안 툴바가 `앞 문단 / 일시정지·읽기 / 다음 문단 / 속도(0.8~2.0×) / 끄기` 로 바뀌고, 화면이 꺼지지 않습니다. 책 언어(`dc:language`, 없으면 글자로 짐작)에 맞는 음성으로 읽으며, 그 음성이 없으면 기본 음성으로 읽습니다(휴대폰 설정 → 텍스트 음성 변환에서 설치). 단어를 탭해 뜻을 보면 읽기가 멈춥니다. |
| **업데이트 알림** | 앱을 켤 때(6시간에 한 번) Begent Store 에 더 높은 Android 버전이 올라왔는지 확인해, 있으면 바뀐 점과 함께 `업데이트 / 나중에 / 이 버전 건너뛰기` 창을 띄웁니다. `업데이트` 는 브라우저로 새 APK 를 내려받고, 받은 파일을 열어 설치합니다. 내 서재 오른쪽 위 아이콘으로 언제든 직접 확인할 수 있고, 새 버전이 있으면 아이콘에 빨간 점이 붙습니다. 확인은 스토어의 공개 API(`/api/apps/app-025e05`)를 씁니다 (`net/StoreUpdate.kt`). |
| **페이지 넘기기** | 기본은 종이책처럼 **페이지 단위**로 넘깁니다. 옆으로 밀거나 화면 왼쪽·오른쪽 끝을 누르면 넘어가고, 아래에 `12 / 340` 쪽 번호가 보입니다. 장은 새 페이지에서 시작합니다. 페이지 방식에서는 문단 번역이 아래 시트로 열립니다. `보기 설정 → 넘기는 방식` 에서 세로 스크롤로 바꿀 수 있습니다(PDF 는 위쪽 아이콘). 웹·PC 에서도 같으며, 넓은 화면은 두 쪽을 펼쳐 보이고 ←/→ 키·마우스 휠로 넘깁니다. 툴바의 📖/📜 로 방식을 바꿉니다. |

### 번역·사전 엔진
- **번역**: Google ML Kit 온디바이스 번역(영어→한국어). 처음 한 번 약 30MB 모델을 내려받으면 그 뒤로는 **오프라인**에서도 번역됩니다. 무료이고 API 키가 필요 없습니다.
- **영영사전**: [Free Dictionary API](https://dictionaryapi.dev) (무료, 인터넷 필요)
- **발음**: 휴대폰에 내장된 TTS(음성 합성)

## 종이책으로 ebook 만드는 방법
1. 밝은 곳에서 책을 펼쳐 놓고 휴대폰으로 동영상 촬영을 시작합니다.
2. 한 페이지씩 천천히 넘기면서, 페이지마다 1~2초씩 글자가 흔들리지 않고 또렷하게 보이도록 찍습니다.
3. 찍은 동영상 파일을 PC로 옮깁니다 (예: `D:\책\책제목.mp4`).
4. PC의 [Claude Desktop](https://claude.ai/download)에서 파일 위치를 알려 주고 다음처럼 요청합니다. Claude가 동영상에서 페이지를 뽑아 글자를 읽고 EPUB 파일을 만들어 줍니다.
   > `D:\책\책제목.mp4` 는 책을 한 페이지씩 넘기며 찍은 동영상이야. 이 파일로 EPUB ebook 을 만들어 줘.

   Gemini를 쓴다면 [Antigravity](https://antigravity.google)에서 같은 방법으로 할 수 있습니다.
5. 만들어진 EPUB 파일을 앱의 `ebook 가져오기`나 개인 ebook의 `올리기`로 등록합니다.

### 저작권 안내
- 내가 가진 책을 나 혼자 읽으려고 ebook으로 만드는 것은 개인적 이용이라 문제가 되지 않습니다.
- 만든 ebook을 다른 사람에게 보내거나, `특정 사용자` 공유·`전체 공개`로 올리면 저작권법 위반이 될 수 있습니다.
- 독서토론방을 만들면 참가자가 그 ebook을 받을 수 있습니다. 책을 구매하지 않은 사람이 ebook을 받으면 저작권법 위반이 될 수 있으니, 참가자는 각자 책을 구매한 뒤 받도록 안내하세요.

## Claude Desktop에서 ebook 만들 때 팁
Claude Desktop에 동영상이나 사진을 주고 다음처럼 요청하면 이 앱에서 가장 보기 좋습니다.

> 이 사진들로 EPUB 3 ebook을 만들어줘. 각 사진은 `images/` 폴더에 넣고, 사진에 있는 글은 텍스트로 옮겨서 `<p>` 문단으로 넣어줘. 장마다 `<h1>` 제목을 붙이고, `nav.xhtml` 목차와 표지(cover-image)도 넣어줘. 언어는 `dc:language`에 적어줘.

- `dc:language`를 `en`으로 적은 영어 책은 단어 뜻과 문단 번역 기능이 자동으로 켜집니다. 다른 언어의 책에서는 읽기 화면의 `가A` 설정에서 직접 켤 수 있습니다.
- PDF도 열 수 있지만, 단어 뜻과 문단 번역은 EPUB에서만 됩니다.

## 빌드

요구 사항: Android SDK(compileSdk 35), JDK 17 이상(Android Studio에 들어 있는 JBR 21로 확인했습니다)

```bash
# Windows (Git Bash)
export JAVA_HOME="/c/Program Files/Android/Android Studio/jbr"
./gradlew assembleDebug      # app/build/outputs/apk/debug/app-debug.apk
./gradlew assembleRelease    # app/build/outputs/apk/release/app-release.apk (debug 키 서명)
```

Android Studio에서 이 폴더를 열고 바로 실행해도 됩니다.

> 스토어에 배포할 때는 `app/build.gradle.kts`의 release `signingConfig`를 자체 키스토어로 바꾸세요.

## 개인 ebook 사이트

`privateebook-server/` 는 계정별로 EPUB·PDF 를 보관하는 비공개 사이트입니다 (Node 24, 의존성 없음, sqlite 내장).
`docker compose` 로 띄우고, 앞에 HTTPS 리버스 프록시(nginx 등)를 둡니다. 설정은 환경 변수로 줍니다(`docker-compose.yml` 참고).

- **계정 (Begent 계정, SSO)**: 로그인은 [Begent 통합 계정](https://sso.begentgroup.com)으로 합니다(OIDC Authorization Code + PKCE). 웹은 `/auth/sso/start` → SSO → `/auth/sso/callback` 에서 `users.sso_sub` 로 사용자를 찾아 원래 세션(`pe_session`)을 발급하고, 앱은 Custom Tab 으로 SSO 를 열어 `com.begent.ebookreader:/oauth/callback` 으로 받은 code 를 `POST /api/auth/sso/exchange` 로 보내 세션 토큰을 받습니다. 처음 들어온 Begent 계정은 **기존 계정 연결**(예전 개인 ebook 아이디·비밀번호 1회 확인) 또는 **새로 시작**(아이디 = Begent 아이디)을 고릅니다(`POST /api/auth/sso/link`, 대기 정보는 서명 쿠키·linkToken 10분). 가입·이름·비밀번호·탈퇴는 SSO 의 `/signup`·`/account` 에서 하고, 웹훅 `POST /auth/sso/webhook` 이 이름 변경(user.updated)·통합 로그아웃(user.logout)·탈퇴(user.deleted: 토큰·Claude 연결을 끊고 연결 해제, 책은 남김)를 반영합니다. 아이디·비밀번호 로그인(`/api/login`)은 관리자 비상용으로만 남았고 `/api/signup`·`/api/me/password` 는 410 입니다. 관리자는 웹의 `사용자 관리` 에서 사용자 전체(아이디·이름·Begent 연결 여부·ebook 수·가입일·최근 접속)를 보고 찾으며, 관리자 지정·삭제, 아직 연결하지 않은 예전 계정의 비밀번호 재설정을 합니다. 비밀 값(`SSO_CLIENT_SECRET`·`SSO_WEBHOOK_SECRET`)은 저장소에 두지 않고 서버의 `.env` 로 줍니다.
- **내 정보**: 웹은 오른쪽 위 이름(`내 정보`), 앱은 개인 ebook 화면의 계정 아이콘. 개인 ebook 아이디(공유할 때 검색되는 이름)와 이름을 보여 주고, 이름·이메일·비밀번호는 `Begent 계정 관리`(SSO `/account`)에서 바꿉니다. 이름은 다음 로그인 때(또는 웹훅으로) 반영되어 공유·공개한 ebook 에 소유자로 보입니다. 로그아웃하면 웹은 Begent 계정에서도 로그아웃되고, 앱은 다음 로그인 때 Begent 비밀번호를 다시 묻습니다.
- 같은 계정이면 어느 기기에서나 받습니다.
- **공개 범위**: `private`(기본, 나만) · `users`(검색해서 고른 사용자에게 "공유받은 ebook" 으로) · `public`("공개 ebook", 로그인 없이도 보고 받음). 웹·앱의 `공개 설정`, API `PUT /api/books/:id/sharing`. 공유할 사람은 아이디를 직접 치지 않고 `GET /api/users/search?q=` (아이디 앞부분·이름 일부, 2자 이상, 최대 10명)로 검색해 결과에서 고릅니다.
- **읽은 위치**: 사용자·책마다 `progress` 테이블에 저장 (`GET/PUT /api/books/:id/progress`). 앱은 로컬에 먼저 저장하고 3초 뒤·책을 닫을 때 서버로 보냅니다. 더 나중에 읽은 기기의 위치가 남고(`at` 비교), 책을 열 때 서버 위치가 더 나중이면 그리로 옮깁니다. 공유한 책이라도 사람마다 따로 저장됩니다.
- **등록 방법**: ① 웹의 `올리기` 에 파일 끌어다 놓기 ② 앱의 `+ 올리기` 또는 서재에서 책을 길게 눌러 `개인 ebook 에 올리기` ③ API 토큰으로 `POST /api/books?name=파일명[&visibility=users&share=a,b]` (본문 = 파일) ④ Claude 에게 "개인 ebook 으로 배포해줘" ("○○ 에게 공유", "전체 공개" 도 가능)
- **Claude Code**: `~/.claude/skills/privateebook-deploy` 스킬 (CLI `pebook.mjs`)
- **Claude Desktop**: 같은 폴더의 `mcp.mjs` 를 MCP 서버로 등록 (`claude_desktop_config.json` 의 `mcpServers.privateebook`)
- **AI 연결 (원격 MCP)**: `server/mcp.js` 가 `POST /mcp` (Streamable HTTP, JSON 응답)로 도구 `list_books`·`current_reading`·`book_contents`·`read_book`·`search_book`·`get_comments`·`add_comment`·`managed_users` 를 제공합니다. `managed_users` 말고는 모두 `user` 인자(개인 ebook 아이디)를 받아, 그 사용자가 커넥터에 로그인한 계정을 "AI 커넥터 계정"(`users.claude_agent_id`)으로 지정했을 때만 그 사용자로 처리합니다 (없는 아이디와 맡지 않은 아이디는 같은 오류). 맡은 사용자가 있으면 `initialize` 의 instructions 에 목록과 사용법이 붙고, 동의 화면에도 알립니다. API: `GET/PUT /api/me/claude`, `DELETE /api/me/claude/managed/:username`. 로그인은 `server/oauth.js` 의 OAuth 2.1 (PKCE S256, 동적 클라이언트 등록 `/oauth/register`, 동의 화면 `/oauth/authorize` — 로그인 안 했으면 Begent 계정 로그인 후 같은 화면으로 돌아옴, `/oauth/token`, 메타데이터 `/.well-known/oauth-protected-resource/mcp`·`/.well-known/oauth-authorization-server`). 접근 토큰은 1시간, 연결(갱신 토큰)은 180일이고 쓸 때마다 늘어납니다. OAuth 토큰(`kind=oauth`)은 `/mcp` 에서만 통하고 `/api` 에는 쓸 수 없으며, 관리자 계정도 일반 권한으로 동작합니다. API 토큰(`pet_`)도 `/mcp` 에 Bearer 로 쓸 수 있습니다. 동의 뒤에는 302 대신 meta refresh 페이지로 돌아갑니다 (CSP `form-action` 이 Gemini 의 리다이렉트 체인을 막지 않게). `GET /api/ai/grants` 는 연결 목록과 커넥터가 연결된 AI(`connected`: 등록 때 `client_name` 으로 claude·chatgpt·gemini 구분, AI 커넥터 계정의 연결 포함)를 돌려주고, `GET /api/me/events`(SSE, `server/live.js`)는 코멘트가 생기면 쓴 사람의 열린 화면에 `comment-added` 를 보냅니다. 웹의 AI 통합 계층은 `public/ai.js`(커넥터·API 키 레지스트리, 고르기, 요청 글, Claude Messages·OpenAI Responses·Gemini generateContent 어댑터)이고, CSP `connect-src` 에 세 API 주소가 있습니다. 본문은 `server/text.js` 가 웹 리더와 같은 규칙으로 문단을 나눠 위치 번호가 앱·웹과 같습니다 (PDF 는 본문 없음).
- 토큰 설정 파일: `%USERPROFILE%\.begent-privateebook\config.json` (`{"url": "...", "token": "pet_..."}`)

- **코멘트**: `comments.room_id` 가 없으면 쓴 사람만 보는 코멘트입니다. `POST /api/books/:id/comments` (`room` 을 주면 공유, `parentId` 면 답글), `PATCH /api/comments/:id` (`text` 고치기, `room`: 방 코드 또는 null 로 옮기기), `GET /api/books/:id/comments` 는 내 코멘트와 내가 참가한 방의 코멘트를 돌려줍니다. "같은 책"은 책 번호가 같거나 파일 sha256 이 같은 책이라, 각자 올린 사본에서도 위치가 맞습니다(책갈피도 같은 규칙). 방을 지우면 방 코멘트는 쓴 사람의 나만 보기 코멘트로 남습니다.
- **무료 ebook**: `server/free.js`. `GET /api/free/search?q=&lang=&start=` 는 Gutenberg OPDS 검색을 중계하고 10분 동안 기억합니다. `GET /api/free/:id/cover` 는 표지를 받아 `DATA/free-covers` 에 두고 보냅니다(CSP 때문에 외부 이미지를 직접 쓰지 않음). `POST /api/free/:id/add` 는 EPUB 을 받아 올리기와 같은 경로(`storeBook`)로 내 계정에 넣습니다(같은 파일이면 있던 책). 검색은 IP 당 분당 60번, 담기는 계정당 시간당 30권까지.
- **영어 해석 도우미 (웹)**: `public/lookup.js`. 영어 해석 도우미가 켜져 있으면(영어 책은 기본) 단어를 누르면 뜻 창(한국어 뜻·영영 사전·문장 듣기·문장 해석), 문단을 길게 누르거나 오른쪽 클릭하면 문단 메뉴가 나옵니다. 서버 `server/lang.js` 가 중계합니다: `GET /api/dict/:word` (Free Dictionary API, 앱과 같은 원형 찾기 규칙), `POST /api/translate` `{text, from, to}` (Google 번역 공개 엔드포인트 `translate.googleapis.com` client=gtx, 키 없음·무료·공식 보장 없음). 결과는 메모리에 기억하고 IP 당 분당 사전 120번·번역 60번까지. 🎧 소리 내어 읽기는 브라우저 음성(speechSynthesis)으로 문장 단위로 읽고 읽는 문단을 칠하며 쪽을 따라 넘깁니다.
- **PC 파일 열기**: 서버에 보내지 않고 브라우저에서 바로 엽니다. 읽던 위치는 그 브라우저의 localStorage(`pe.local.파일명:크기`)에 둡니다. `내 ebook 에 올리기` 를 누르면 지금 위치와 함께 계정에 올라갑니다. 한 번 연 계정 책은 Cache Storage 에 남아 오프라인에서도 열립니다.
- **독서토론방 서버**: `server/rooms.js`. 방·참가자·대화·코멘트·책갈피는 sqlite 에 저장합니다. 실시간 기능(접속자, 발표권, 위치 따라가기, WebRTC 시그널)은 SSE(`/api/rooms/:code/events`)로 처리합니다. 화상은 참가자끼리 직접 연결(mesh)하므로 4~6명까지가 적당합니다.
- **페이지 나누기**: 앱은 `ui/Paginator.kt` 가 화면 크기·글자 크기에 맞춰 문단을 줄 단위로 재서 나눕니다. 웹은 CSS 다단(column)으로 나눕니다. 저장하는 위치는 두 방식 모두 "블록 번호 + 블록 안 위치" 라서, 기기마다 쪽 번호가 달라도 이어 읽기·책갈피·코멘트·발표자 따라가기가 같은 곳을 가리킵니다.
- **웹 리더**: `public/reader.js` 는 앱의 `EpubParser` 와 같은 규칙으로 EPUB 을 블록으로 나눕니다. 그래서 앱과 웹이 같은 위치(블록 번호와 앞 40자 anchor)를 공유합니다. PDF 는 `public/vendor/` 의 pdf.js 로 페이지 단위로 그립니다.
- **TURN**: 화상토론의 중계 서버(coturn 등)는 `TURN_HOST`·`TURN_PORT`·`TURN_SECRET`(REST API 공유 비밀) 환경 변수로 지정합니다. `TURN_SECRET` 이 없으면 STUN 만 씁니다.

실행:
```sh
cd privateebook-server
# .env 에 SSO_CLIENT_SECRET, SSO_WEBHOOK_SECRET, (선택) TURN_* 를 넣는다
docker compose up -d --build
# 관리자 비상 로그인용 계정·비밀번호 만들기 (비밀번호는 표준 입력으로)
docker exec -i privateebook node --no-warnings server/admin.js user admin --admin
```

## 구조

```
app/src/main/java/com/begent/ebookreader/
├── MainActivity.kt            # 진입점, 외부 앱의 열기/공유 처리
├── data/Library.kt            # 책 보관(앱 내부 저장소 + library.json), 가져오기, 진행률
├── data/Prefs.kt              # 읽기 설정
├── epub/EpubParser.kt         # EPUB 2/3 → 제목/문단/이미지 블록, 목차(nav/ncx)
├── net/GutenbergCatalog.kt    # Gutenberg 검색·다운로드
├── net/PrivateEbook.kt        # 개인 ebook 서버: Begent 로그인 교환·계정 연결·내 정보·목록·올리기·공개 설정·읽은 위치
├── net/SsoLogin.kt            # Begent 계정(SSO) 로그인: Custom Tab + PKCE, 콜백 Activity
├── net/ProgressSync.kt        # 읽은 위치 서버 동기화 (나중에 읽은 기기가 이김)
├── translate/Translator.kt    # ML Kit 번역, TTS
├── translate/Dictionary.kt    # 영영사전 + 원형 추정
└── ui/                        # 서재, 무료 ebook, EPUB 리더, PDF 리더, 단어 시트
```

## 라이선스

[MIT](LICENSE). 단, `privateebook-server/public/vendor/` 의 PDF.js 와 그 부속 파일(글꼴·cmap·wasm)은 각자의 라이선스(PDF.js 는 Apache-2.0, `pdfjs-LICENSE.txt` 와 하위 폴더의 LICENSE 파일)를 따릅니다.
