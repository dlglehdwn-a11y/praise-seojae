/* 찬양 서재 — 서비스 워커
 * 앱 껍데기(HTML·CSS·JS·아이콘)만 캐시한다.
 * 곡 목록·예배 콘티 JSON과 악보 이미지는 구글 드라이브에서 매번 새로 받으며
 * 여기 저장하지 않는다(로그인한 계정의 자료는 기기에 남기지 않는 것이 원칙).
 * 다만 한 번 본 악보만은 아래 fetch 처리에서 브라우저 캐시에 잠시 보관한다.
 *
 * 판을 올릴 때는 반드시 VERSION과 index.html의 ?v= 번호를 함께 올린다.
 */
const VERSION = 'praise-v10';
const SHELL = [
  './',
  './index.html',
  './config.js?v=10',
  './js/auth.js?v=10',
  './js/data.js?v=10',
  './js/app.js?v=10',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './offline.html'
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => Promise.all(SHELL.map((u) =>
        fetch(new Request(u, { cache: 'reload' }))
          .then((res) => { if (!res.ok) throw new Error('shell ' + u + ' ' + res.status); return c.put(u, res); })
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((k) => k !== VERSION && k !== 'praise-scores' && k.indexOf('praise-v') === 0)
        .map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});

function isShell(url) {
  return url.origin === self.location.origin;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!isShell(url)) return;                       // 구글 API·폰트 요청은 손대지 않는다

  // 화면(HTML)은 네트워크 우선 — HTTP 캐시도 건너뛰어 새 판 HTML을 바로 받는다
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').indexOf('text/html') >= 0) {
    e.respondWith(
      fetch(req.url, { cache: 'no-store', credentials: 'same-origin' })
        .then((res) => {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('./offline.html')))
    );
    return;
  }

  // 정적 파일은 캐시 먼저, 뒤에서 조용히 갱신
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit);
      return hit || net;
    })
  );
});
