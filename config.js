/* 찬양 서재 — 공개 설정
 * 여기에는 비밀값을 두지 않는다. 드라이브 파일 ID·곡 목록·악보·콘티는 모두
 * 동주 님 구글 계정으로 로그인한 뒤 드라이브 API로만 주고받는다.
 */
window.PRAISE_CONF = {
  // Google OAuth 2.0 웹 클라이언트 (승인된 JavaScript 원본: 이 사이트의 주소)
  CLIENT_ID: '860773251463-ts337uovp9qk4de5b0rtppgt0qrv6vja.apps.googleusercontent.com',

  // 접근을 허용하는 구글 계정. 이 목록에 없는 계정은 로그인해도 서재가 열리지 않는다.
  ALLOWED_EMAILS: ['dlglehdwn@gmail.com'],

  // 드라이브 읽기 하나만 요청한다(로그인 계정 확인도 드라이브 about API로 한다)
  SCOPES: 'https://www.googleapis.com/auth/drive.readonly',

  // 드라이브에서 이름으로 찾을 파일 (ID를 코드에 적지 않는다)
  FILES: {
    data: '찬양서재_앱데이터.json'   // 곡 1,753·악보 6,493장·예배 콘티 — 동주 님 드라이브 비공개 파일
  }
};
