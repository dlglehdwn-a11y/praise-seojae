/* 찬양 서재 — 드라이브 자료층
 * 곡 목록·악보·예배 콘티는 오직 로그인한 구글 계정의 드라이브 REST API로만 받는다.
 * 저장소(공개 코드)에는 목록도, 파일 ID도, 키도 두지 않는다 — 이름으로 찾아 쓴다.
 */
(function () {
  'use strict';
  var S = (window.PRAISE = window.PRAISE || {});
  var CONF = window.PRAISE_CONF;
  var API_ROOT = 'https://www.googleapis.com/drive/v3';
  var ID_KEY = 'praise.ids';
  var SCORE_CACHE = 'praise-scores';

  var ids = LSget(ID_KEY) || {};
  var dataObj = null, dataP = null;
  var SCOREMAP = {};               // drive file id -> objectURL
  var inflight = {};               // 같은 파일 동시 요청 합치기

  function LSget(k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function LSset(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }

  function authError(cause) {
    var e = new Error('구글 로그인이 만료됐어요');
    e.code = 'AUTH';
    if (cause) e.cause = cause;
    return e;
  }

  function ensureToken() {
    var t = '';
    try { t = S.Auth.token(); } catch (e) { t = ''; }
    if (t) return Promise.resolve(t);
    return S.Auth.refresh().catch(function (e) {
      if (e && (e.code === 'AUTH' || e.code === 'ACCOUNT')) throw e;
      throw authError(e);
    });
  }

  // Authorization 를 붙여 fetch; 401 이면 무음 갱신을 강제로 한 번 더 받아 같은 요청을 재시도한다.
  function authedFetch(url, opts, forced) {
    opts = opts || {};
    return ensureToken().then(function (t) {
      var o = {}, h = {};
      for (var k in opts) o[k] = opts[k];
      for (var hk in (opts.headers || {})) h[hk] = opts.headers[hk];
      h.Authorization = 'Bearer ' + t;
      o.headers = h;
      return fetch(url, o);
    }).then(function (r) {
      if (r.status !== 401) return r;
      try { if (r.body && r.body.cancel) r.body.cancel(); } catch (e) {}
      if (forced) throw authError('401');
      return S.Auth.refresh(true).catch(function (e) {
        if (e && (e.code === 'AUTH' || e.code === 'ACCOUNT')) throw e;
        throw authError(e);
      }).then(function () {
        return authedFetch(url, opts, true);
      });
    });
  }

  function drive(path, params) {
    var qs = params ? ('?' + new URLSearchParams(params).toString()) : '';
    return authedFetch(API_ROOT + path + qs).then(function (r) {
      if (!r.ok) {
        return r.text().then(function (t) {
          var msg = '드라이브 응답 ' + r.status;
          try { var j = JSON.parse(t); if (j.error && j.error.message) msg += ' — ' + j.error.message; } catch (e) {}
          var er = new Error(msg); er.status = r.status; throw er;
        });
      }
      return r;
    });
  }

  function findId(name, force) {
    var hit = ids[name];
    if (hit && !force) return Promise.resolve(hit);
    var q = "name = '" + String(name).replace(/'/g, "\\'") + "' and trashed = false";
    return drive('/files', {
      q: q, fields: 'files(id,name,modifiedTime,size)', orderBy: 'modifiedTime desc', pageSize: 10,
      supportsAllDrives: true, includeItemsFromAllDrives: true
    }).then(function (r) { return r.json(); }).then(function (j) {
      var f = (j.files || [])[0];
      if (!f) throw new Error('드라이브에서 「' + name + '」 파일을 찾지 못했습니다');
      ids[name] = f.id; LSset(ID_KEY, ids);
      return f.id;
    });
  }

  function getText(name, force) {
    var key = 'file:' + name;
    if (inflight[key]) return inflight[key];
    inflight[key] = findId(name, force).then(function (id) {
      return drive('/files/' + encodeURIComponent(id), { alt: 'media', supportsAllDrives: true });
    }).then(function (r) { return r.text(); }).then(function (t) {
      delete inflight[key];
      return t;
    }).catch(function (e) {
      delete inflight[key];
      // 저장해 둔 ID가 낡았으면 이름으로 다시 찾아 한 번 더
      if (e && (e.status === 404 || / 404 /.test(' ' + e.message + ' '))) {
        delete ids[name]; LSset(ID_KEY, ids);
        return findId(name, true).then(function (id) {
          return drive('/files/' + encodeURIComponent(id), { alt: 'media', supportsAllDrives: true });
        }).then(function (r) { return r.text(); });
      }
      throw e;
    });
    return inflight[key];
  }

  /** 곡 목록·악보 ID·예배 콘티 — 동주 님 드라이브의 비공개 JSON 하나 (한 번 받아 기억) */
  function load(force) {
    if (dataObj && !force) return Promise.resolve(dataObj);
    if (dataP) return dataP;
    dataP = getText(CONF.FILES.data, force).then(function (t) {
      var j = JSON.parse(t);
      dataObj = j; dataP = null;
      return j;
    }).catch(function (e) { dataP = null; throw e; });
    return dataP;
  }

  /** 악보 그림 — 드라이브 파일 ID로 받아 blob URL을 만든다. 한 번 본 악보는 캐시에 보관한다.
   *  force 가 참이면 캐시를 건너뛰고 드라이브에서 다시 받는다(다시 시도 버튼). */
  function score(id, force) {
    if (force) {
      delete SCOREMAP[id];
    } else if (SCOREMAP[id]) {
      return Promise.resolve({ url: SCOREMAP[id] });
    }
    var key = 'https://praise.local/score/' + id;
    var hasCache = (typeof caches !== 'undefined');
    return (hasCache && !force ? caches.open(SCORE_CACHE).then(function (c) {
      return c.match(key).then(function (hit) { return hit; }).catch(function () { return null; });
    }) : Promise.resolve(null)).then(function (hit) {
      if (hit) return hit;
      return drive('/files/' + encodeURIComponent(id), { alt: 'media', supportsAllDrives: true }).then(function (r) {
        return r.blob().then(function (b) {
          var res = new Response(b, { headers: { 'Content-Type': r.headers.get('content-type') || 'image/png', 'Content-Length': b.size } });
          if (!hasCache) return res;
          return caches.open(SCORE_CACHE).then(function (c) {
            return c.put(key, res.clone()).catch(function () {}).then(function () { return res; });
          });
        });
      });
    }).then(function (res) {
      return res.blob().then(function (b) {
        var url = URL.createObjectURL(b);
        SCOREMAP[id] = url;
        return { url: url };
      });
    });
  }

  S.Data = { load: load, score: score, findId: findId, getText: getText };
})();
