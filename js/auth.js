/* 찬양 서재 — 구글 로그인 (Google Identity Services, 토큰 방식)
 * 서버가 없다. 로그인한 계정의 드라이브 자료를 브라우저에서 직접 읽는다.
 * 토큰은 이 기기에만(1시간) 저장되고, 코드·저장소에는 아무 비밀도 없다.
 *
 * 토큰이 만료(1시간)됐거나 드라이브가 401을 주면
 *   1) 먼저 requestAccessToken({ prompt: '' })로 무음 갱신을 1회 시도하고(Auth.refresh)
 *   2) 성공하면 부른 쪽(data.js)이 원래 요청을 그대로 다시 보낸다.
 *   3) 무음 갱신이 막히면 code:'AUTH' 오류가 올라오고, 화면은 로그인 문(#gate)을 다시 띄운다.
 */
(function () {
  'use strict';
  var S = (window.PRAISE = window.PRAISE || {});
  var CONF = window.PRAISE_CONF;
  var LS_KEY = 'praise.tok';
  var LS_EMAIL = 'praise.email';

  var tokenClient = null;
  var gisLoading = null;
  var state = { at: '', exp: 0, email: LSget(LS_EMAIL) || '' };
  var readyCb = null;
  var signingIn = false;
  var pendingReq = null;   // 지금 GIS에 보낸 토큰 요청 하나
  var refreshP = null;     // 진행 중인 무음 갱신(같은 요청은 합친다)

  function LSget(k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function LSset(k, v) { try { v == null ? localStorage.setItem(k, '') : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  function authError(cause) {
    var e = new Error('구글 로그인이 만료됐어요');
    e.code = 'AUTH';
    if (cause) e.cause = cause;
    return e;
  }

  function loadGis() {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
    if (gisLoading) return gisLoading;
    gisLoading = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true; s.defer = true;
      s.onload = function () { res(); };
      s.onerror = function () { gisLoading = null; rej(new Error('구글 로그인 모듈을 불러오지 못했습니다')); };
      document.head.appendChild(s);
    });
    return gisLoading;
  }

  function ui(sel) { return document.querySelector(sel); }

  var GATE_MSG_DEFAULT = '동주 님 구글 계정으로 열면 찬양 서재가 열립니다.\n곡 목록·악보·예배 콘티는 드라이브에서 바로 받아옵니다.';
  var GATE_MSG_EXPIRED = '구글 로그인이 만료됐어요.\n아래 버튼을 누르면 이어서 바로 열어 드립니다.';

  function showGate(msg) {
    var g = ui('#gate');
    if (!g) return;
    g.hidden = false;
    var e = ui('#gateMsg');
    if (e) e.textContent = msg || GATE_MSG_DEFAULT;
    var b = ui('#gateBtn');
    if (b) { b.disabled = false; b.textContent = '구글 계정으로 열기'; }
  }
  function hideGate() { var g = ui('#gate'); if (g) g.hidden = true; }

  function saveToken(tok, email) {
    state.at = tok.access_token || '';
    state.exp = Date.now() + ((tok.expires_in ? tok.expires_in : 3600) - 90) * 1000;
    if (email) { state.email = email; LSset(LS_EMAIL, email); }
    LSset(LS_KEY, { at: state.at, exp: state.exp, email: state.email });
  }

  function restore() {
    var t = LSget(LS_KEY);
    if (t && t.at && t.exp && t.exp > Date.now() + 30000) {
      state.at = t.at; state.exp = t.exp; if (t.email) state.email = t.email;
      return true;
    }
    return false;
  }

  // 계정을 확인하지 못했을 때는 막지 않는다(자료 접근은 드라이브 권한이 결정한다)
  function allowed(email) {
    if (!email) return true;
    var list = (CONF.ALLOWED_EMAILS || []).map(function (x) { return String(x).toLowerCase(); });
    return !list.length || list.indexOf(String(email).toLowerCase()) >= 0;
  }

  // 로그인한 계정 확인 — 드라이브 about API(같은 드라이브 스코프)로 이메일을 읽는다
  function fetchEmail(at) {
    return fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)', {
      headers: { Authorization: 'Bearer ' + at }
    }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      return (j && j.user && j.user.emailAddress) || '';
    }).catch(function () { return ''; });
  }

  function ensureClient() {
    return loadGis().then(function () {
      if (tokenClient) return;
      tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: CONF.CLIENT_ID,
        scope: CONF.SCOPES,
        callback: function () {},
        error_callback: function (err) {
          var p = pendingReq; pendingReq = null;
          if (p) p.rej(err || { type: 'popup_failed_to_open' });
        }
      });
    });
  }

  // opts: { prompt: '' } → 무음 갱신, {} / { prompt:'select_account' } → 계정 선택·동의 창
  function callTokenClient(opts) {
    return ensureClient().then(function () {
      return new Promise(function (res, rej) {
        pendingReq = { res: res, rej: rej };
        tokenClient.callback = function (tok) {
          var p = pendingReq; pendingReq = null;
          if (!p) return;
          if (!tok || tok.error) { p.rej(new Error(tok && tok.error ? tok.error : '로그인이 취소되었습니다')); return; }
          p.res(tok);
        };
        try {
          tokenClient.requestAccessToken(opts || {});
        } catch (e) {
          pendingReq = null;
          rej(e);
        }
      });
    });
  }

  function request(prompt) { return callTokenClient(prompt ? { prompt: prompt } : {}); }
  function requestSilent() { return callTokenClient({ prompt: '' }); }

  function acceptToken(tok) {
    return fetchEmail(tok.access_token).then(function (email) {
      if (!allowed(email)) {
        var msg = '이 계정(' + (email || '알 수 없음') + ')에는 찬양 서재가 열리지 않습니다.\n동주 님 계정으로 다시 시도해 주세요.';
        try { window.google.accounts.oauth2.revoke(tok.access_token, function () {}); } catch (e) {}
        var e2 = new Error(msg); e2.code = 'ACCOUNT'; throw e2;
      }
      saveToken(tok, email || state.email);
      hideGate();
      var who = ui('#who');
      if (who) who.textContent = state.email;
      return state.at;
    });
  }

  function signIn(prompt) {
    if (signingIn) return Promise.resolve(false);
    signingIn = true;
    var btn = ui('#gateBtn');
    if (btn) { btn.disabled = true; btn.textContent = '구글 계정 확인 중…'; }
    return request(prompt === undefined ? '' : prompt).then(function (tok) {
      return acceptToken(tok).then(function () {
        signingIn = false;
        if (btn) { btn.disabled = false; btn.textContent = '구글 계정으로 열기'; }
        if (readyCb) { var cb = readyCb; readyCb = null; cb(); }
        return true;
      });
    }).catch(function (err) {
      signingIn = false;
      if (btn) { btn.disabled = false; btn.textContent = '구글 계정으로 열기'; }
      var m = (err && err.message) || '로그인하지 못했습니다';
      if (/popup/i.test(m)) m = '로그인 창이 막혔습니다. 다시 눌러 주세요.';
      var g = ui('#gate');
      if (g && g.hidden) { if (err && err.code === 'ACCOUNT') { g.hidden = false; var e3 = ui('#gateMsg'); if (e3) e3.textContent = m; } return false; }
      var e2 = ui('#gateMsg');
      if (e2) e2.textContent = m;
      return false;
    });
  }

  var Auth = {
    /** 앱 시작: 저장된 토큰이 살아 있으면 바로 cb, 아니면 로그인 문을 띄운다 */
    init: function (cb) {
      readyCb = cb;
      var who = ui('#who');
      if (restore()) {
        if (who) who.textContent = state.email;
        hideGate();
        readyCb = null;
        cb();
        if (state.exp - Date.now() < 6 * 60 * 1000) Auth.refresh().catch(function () {});
        return;
      }
      showGate(GATE_MSG_DEFAULT);
    },

    /** 로그인이 만료됐을 때: 로그인 문을 다시 띄우고, 로그인되면 retry 를 이어 부른다 */
    expired: function (retry, msg) {
      state.at = ''; state.exp = 0;
      LSset(LS_KEY, null);
      if (retry) readyCb = retry;
      showGate(msg || GATE_MSG_EXPIRED);
    },

    valid: function () { return !!(state.at && state.exp > Date.now() + 3000); },

    token: function () {
      if (state.at && state.exp > Date.now()) return state.at;
      throw authError('expired');
    },

    refresh: function (force) {
      if (refreshP) return refreshP;
      if (!force && state.at && state.exp > Date.now() + 5000) return Promise.resolve(state.at);
      refreshP = requestSilent().then(function (tok) {
        return acceptToken(tok);
      }).then(function (at) {
        refreshP = null;
        return at;
      }, function (err) {
        refreshP = null;
        if (err && err.code === 'ACCOUNT') throw err;
        throw authError(err);
      });
      return refreshP;
    },

    reauth: function () {
      return requestSilent().then(function (tok) {
        return acceptToken(tok);
      }).catch(function (err) {
        if (err && err.code === 'ACCOUNT') throw err;
        return request('select_account').then(function (tok) { return acceptToken(tok); });
      });
    },

    signIn: signIn,
    showGate: showGate,

    signOut: function () {
      var at = state.at;
      state.at = ''; state.exp = 0;
      LSset(LS_KEY, null);
      try { if (at && window.google) window.google.accounts.oauth2.revoke(at, function () {}); } catch (e) {}
      showGate(GATE_MSG_DEFAULT);
    },

    email: function () { return state.email; },

    state: function () { return { email: state.email, exp: state.exp, hasToken: !!state.at, valid: !!(state.at && state.exp > Date.now()) }; }
  };

  S.Auth = Auth;

  document.addEventListener('DOMContentLoaded', function () {
    var b = document.querySelector('#gateBtn');
    if (b) b.addEventListener('click', function () { signIn(''); });
    var out = document.querySelector('#signOut');
    if (out) out.addEventListener('click', function () { Auth.signOut(); });
  });
})();
