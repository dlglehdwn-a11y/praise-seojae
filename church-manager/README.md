# 교회 관리 앱 — 공동체 공유 배포

폰·태블릿·컴퓨터에서 같은 링크로 열고, 로그인한 담당자들이 같은 자료(교인·헌금·지출·심방·기도·출석)를 함께 수정하는 웹앱입니다.

## 무료 서버 구성
- 화면: GitHub Pages (무료)
- 로그인·자료 저장: Firebase 무료(Spark) — Authentication(이메일/비밀번호) + Realtime Database
- 자료는 교회(워크스페이스)별로 나뉘고, 초대 코드로 가입한 담당자만 같은 교회 자료를 봅니다.

## 처음 한 번만: Firebase 프로젝트 만들기 (약 5분, 교회 계정으로)
1. https://console.firebase.google.com 에서 프로젝트 추가 (예: church-manager)
2. Authentication → 시작하기 → 이메일/비밀번호 사용 설정
3. Realtime Database → 데이터베이스 만들기 → 규칙(Rules)에 아래를 붙여넣고 게시
4. 프로젝트 설정 → 웹 앱 추가(</>) → firebaseConfig 복사
5. 앱 링크를 열어 설정 화면에 firebaseConfig 붙여넣기 → "새 교회 만들기"로 관리자 가입
6. 앱 안 "초대 링크 복사"를 눌러 담당자들에게 보내면, 각자 자기 이메일·비밀번호로 가입해 함께 씁니다.

```json
{
  "rules": {
    "churchApp": {
      ".read": "auth != null",
      ".write": "auth != null"
    }
  }
}
```

## 주의
- 교인 개인정보·헌금 자료가 들어가므로 초대 링크는 담당자에게만 보내세요.
- 위 규칙은 로그인한 사용자 전체에게 churchApp 접근을 허용합니다. 교회가 여럿으로 늘면 워크스페이스별 규칙으로 강화해야 합니다.
- 자료 내려받기(CSV)로 주기적으로 백업하세요.
