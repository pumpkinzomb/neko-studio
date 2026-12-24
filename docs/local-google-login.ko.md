# 로컬 Google 로그인

로컬 계정 서버(`web/accounts.mjs`, `NEKO_DOMAIN` 없음)는 운영과 같은 Google 랜딩을 보여 줍니다. 앱·로그인·MCP 모두 `http://localhost:<포트>` 한 곳이고, 미디어만 `http://127.0.0.1:<포트+1>`에서 서명된 URL로 나갑니다. `http://127.0.0.1:<포트>/`로 열면 `localhost`로 돌려보냅니다. Google에는 `localhost`만 등록하기 때문입니다.

ID 토큰 서명·발급자·대상(client ID)·nonce와 `email_verified` 검증은 운영과 같습니다. 다른 점은 두 가지입니다. 운영 `nekostudio.app`은 검증된 Google 계정이면 누구나 들어오지만, 로컬은 초대 목록과 `hd`도 확인합니다(`NEKO_LOGIN_ACCESS=public`이면 확인하지 않음). 쿠키도 다릅니다. http에서는 `__Host-`/`Secure` 쿠키를 쓸 수 없어서, Google이 보낸 토큰을 먼저 검증해 2분간 서버에 보관하고 같은 출처 확인 요청에서 nonce 쿠키와 `g_csrf_token`을 맞춰 봅니다.

## 1. Google Cloud OAuth 클라이언트 (소유자가 직접)

Google Cloud Console → API 및 서비스 → 사용자 인증 정보 → 운영에서 쓰는 웹 클라이언트(`587138013708-f12mdpvuf2hcap7dqgljjcheafiivron.apps.googleusercontent.com`)를 열고 아래를 **추가**합니다. 기존 운영 항목은 지우지 마세요.

승인된 JavaScript 원본:

- `http://localhost`
- `http://localhost:4174`

승인된 리디렉션 URI:

- `http://localhost:4174/auth/social/google/callback`

4174가 아닌 포트로 띄우면 그 포트로 원본과 리디렉션 URI를 한 쌍 더 추가합니다. `127.0.0.1`이나 `*.localhost`는 등록하지 않습니다. 버튼과 콜백은 `localhost`에서만 동작합니다. 저장 후 반영까지 몇 분 걸릴 수 있습니다. 등록 전에는 버튼을 눌러도 Google이 `origin_mismatch` 또는 `redirect_uri_mismatch` 오류를 보여 줍니다.

## 2. 환경 파일

```sh
cp web/.env.local.example web/.env.local
chmod 600 web/.env.local
```

- `NEKO_LOGIN_MODE=google` — 그대로 둡니다.
- `NEKO_GOOGLE_CLIENT_ID` — 위 운영 클라이언트 ID(공개값). 예시 파일에 이미 들어 있습니다.
- `NEKO_LOGIN_EMAILS` — 로그인할 Google 주소를 쉼표로 적습니다. 예: `zombcat@nekochat.xyz`.
- `NEKO_GOOGLE_HD` — 비워 두면(줄 자체를 주석) `nekochat.xyz` 계정만 통과합니다. 개인 Gmail로 시험하려면 `NEKO_GOOGLE_HD=`(빈 값)으로 두고 그 주소를 `NEKO_LOGIN_EMAILS`에 넣습니다. OAuth 동의 화면이 "내부"라면 Google이 조직 밖 계정을 먼저 막습니다.
- `NEKO_LOGIN_MASTER` — 선택. 비우면 `~/.neko-studio/.vimax/login-master.key`를 한 번 만들어 계속 씁니다. 운영 값을 복사하지 마세요. 값을 바꾸면 계정 이름이 바뀌어 빈 작업 공간이 새로 열립니다.
- `NEKO_DEV_LOGIN=1` — 선택. 랜딩에 "개발용 로그인 / Dev sign-in" 버튼이 생기고 비밀번호 없이 `dev-local` 작업 공간을 엽니다. `NEKO_DOMAIN`이 있거나 `NEKO_CONTAINER=1`(0.0.0.0 바인딩)이면 서버가 시작을 거부합니다. 요청마다 loopback 호스트·loopback 접속·같은 출처도 다시 확인합니다.

파일은 `NEKO_LOGIN_FILE`이 없을 때 자동으로 읽습니다. 프로세스 환경 변수가 파일 값보다 우선합니다. 권한이 600이 아니면 시작하지 않습니다.

## 3. 실행

Paseo의 `studio-accounts` 서비스(포트 4174)를 다시 시작한 뒤 `http://localhost:4174/`를 엽니다. 환경 파일이 없고 `NEKO_DEV_LOGIN`도 없으면 랜딩에 설정 안내가 보입니다.

예전 이름·비밀번호 화면과 기존 로컬 비밀번호 계정은 `NEKO_LOGIN_MODE=password`로 띄우면 그대로 열립니다. 디스크의 계정 폴더는 지우지 않습니다.
