/* 찬양 서재 — 화면 동작 (독립 PWA)
 * 미니앱(work/mini-apps/praise-library)의 기능을 그대로 옮기고,
 * 서버 api 대신 구글 드라이브에서 받은 자료(js/data.js)를 브라우저 안에서 검색·필터한다.
 */
(function(){
  "use strict";
  var $ = function(id){ return document.getElementById(id); };
  var esc = function(t){ return String(t==null?"":t).replace(/[&<>"']/g, function(c){
    return ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"})[c]; }); };
  var nf = function(n){ return Number(n||0).toLocaleString("ko-KR"); };
  var norm = function(s){ return String(s||"").replace(/[\s\u00a0·.,()\[\]'"]+/g,"").toLowerCase(); };

  var DATA = null, META = {}, HYMN_POS = {};
  var PAGE = 40;

  var P = { q:"", cat:"", key:"", pace:"", theme:"", tab:"shelf", offset:0, total:0, loading:false, more:false };
  var THEME_OPEN = false, HC_SEL = "";
  var CONTI = null, CT = { seg:"jan", sun:"", arcFilter:"", openTips:{} }, ctLoadPromise = null;
  var VIEW_FROM = "";

  var KEYCOLOR = { "C":"--k-c","D":"--k-d","E":"--k-e","F":"--k-f","G":"--k-g","A":"--k-a",
                   "Bb":"--k-bb","기타장조":"--k-etc","단조":"--k-min","키없음":"--k-no" };

  /* ---------------- 저장소 ---------------- */
  function lsGet(k){ try { return localStorage.getItem(k); } catch(e){ return null; } }
  function lsSet(k,v){ try { localStorage.setItem(k,v); } catch(e){} }
  function lsDel(k){ try { localStorage.removeItem(k); } catch(e){} }
  function favKeys(){ var out=[]; try{ for(var i=0;i<localStorage.length;i++){ var k=localStorage.key(i); if(k&&k.indexOf("fav:")===0) out.push(k.slice(4)); } }catch(e){} return out; }
  function bagEntries(){
    var out=[]; try{ for(var i=0;i<localStorage.length;i++){ var k=localStorage.key(i);
      if(k&&k.indexOf("bag:")===0){ try{ var v=JSON.parse(localStorage.getItem(k)||"{}"); v.i=Number(k.slice(4)); out.push(v); }catch(e){} } } }catch(e){}
    out.sort(function(a,b){ return (a.o||0)-(b.o||0); });
    return out;
  }
  function isFav(i){ return lsGet("fav:"+i) === "1"; }
  // 즐겨찾기 순서: 'fav.order'에 곡 번호 배열로 저장한다.
  // 저장된 순서가 없으면(이전 판) 기존처럼 곡 번호 오름차순, 새로 담은 곡은 뒤에 붙인다.
  function favOrderRead(){
    var ids = favKeys().map(Number).filter(function(n){ return !isNaN(n); });
    var ord = null;
    try { var raw = lsGet("fav.order"); ord = raw ? JSON.parse(raw) : null; } catch(e){ ord = null; }
    if(!Array.isArray(ord)) ord = ids.slice().sort(function(a,b){ return a-b; });
    var out = [], seen = {};
    ord.forEach(function(v){ var i = Number(v); if(!isNaN(i) && isFav(i) && !seen[i]){ seen[i]=1; out.push(i); } });
    ids.forEach(function(i){ if(!seen[i]){ seen[i]=1; out.push(i); } });
    return out;
  }
  function favOrderSave(ids){ lsSet("fav.order", JSON.stringify(ids)); }
  function toggleFav(i){
    if(isFav(i)){
      lsDel("fav:"+i);
      favOrderSave(favOrderRead());
    } else {
      var ord = favOrderRead();
      lsSet("fav:"+i, "1");
      if(ord.indexOf(i) < 0) ord.push(i);
      favOrderSave(ord);
    }
    paintCounts();
    var r = document.querySelector('.row[data-i="'+i+'"] .star');
    if(r){ r.classList.toggle("on", isFav(i)); r.textContent = isFav(i) ? "★" : "☆"; }
    if($("viewer").hidden===false && CUR && CUR.i===i){ paintStar(); }
  }
  function addBag(song, key){
    var n = bagEntries(), max = 0;
    for(var i=0;i<n.length;i++) max = Math.max(max, n[i].o||0);
    var rec = { n: song.n, k: key || (song.k&&song.k[0]) || "", o: max+1, t: Date.now(),
                c: song.c||"", h: song.h||"", ks: song.k||[] };
    lsSet("bag:"+song.i, JSON.stringify(rec));
    paintCounts(); paintBag();
  }
  function delBag(i){
    lsDel("bag:"+i);
    var n = bagEntries();
    for(var j=0;j<n.length;j++){ var r=n[j]; r.o=j+1; lsSet("bag:"+r.i, JSON.stringify(r)); }
    paintCounts(); paintBag();
  }
  function moveBag(i, dir){
    var n = bagEntries(), pos = -1;
    for(var j=0;j<n.length;j++){ if(n[j].i===i) pos=j; }
    var t = pos + dir;
    if(pos<0 || t<0 || t>=n.length) return;
    var a = n[pos], b = n[t], oa = a.o, ob = b.o;
    a.o = ob; b.o = oa;
    lsSet("bag:"+a.i, JSON.stringify(a)); lsSet("bag:"+b.i, JSON.stringify(b));
    paintBag();
  }
  function writeBagOrder(ids){
    for(var j=0;j<ids.length;j++){
      var i = Number(ids[j]);
      var rec; try{ rec = JSON.parse(lsGet("bag:"+i)||"{}"); }catch(e){ continue; }
      rec.o = j+1;
      lsSet("bag:"+i, JSON.stringify(rec));
    }
  }

  /* ---------------- 공용 토스트 ---------------- */
  var toastTimer = null;
  function toast(msg){
    var t = $("toast"); if(!t) return;
    t.textContent = msg; t.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ t.classList.remove("on"); }, 1900);
  }

  /* ---------------- 로컬 검색·필터 (서버 api/songs 와 같은 규칙) ---------------- */
  function kgroup(k){
    if(!k) return "키없음";
    if(/m$/.test(k)) return "단조";
    if(["C","D","E","F","G","A","Bb"].indexOf(k)>=0) return k;
    return "기타장조";
  }
  function prepData(){
    META = (DATA && DATA.meta) || {};
    CONTI = (DATA && DATA.conti) || null;
    var hpos = {};
    (DATA.hymn_order || []).forEach(function(i, p){ hpos[i] = p; });
    HYMN_POS = hpos;
    var songs = DATA.songs || [];
    for(var i=0;i<songs.length;i++){
      var s = songs[i];
      s._i = i;
      s._n = norm(s.n); s._a = norm(s.a||""); s._f = norm(s.fl||"");
      s._t = norm((s.t||[]).concat([s.hc||"", s.hs||""]).join(" "));
      s._h = s.h||"";
      var kgs = {};
      (s.k||[]).forEach(function(k){ kgs[kgroup(k)] = 1; });
      s._kg = Object.keys(kgs).sort();
    }
  }
  function songPasses(s, cat, key, pace, theme){
    if(cat==="ccm" && s.c!=="c") return false;
    if(cat==="hymn" && s.c!=="h") return false;
    if(key && s._kg.indexOf(key)<0) return false;
    if(pace){
      if(pace==="미분류"){ if(s.p) return false; }
      else if((s.p||"")!==pace) return false;
    }
    if(theme){
      if((s.t||[]).indexOf(theme)<0 && theme!==(s.hc||"") && theme!==(s.hs||"")) return false;
    }
    return true;
  }
  function songMatch(s, q, digits){
    if(!q && !digits) return 0;
    var sc = 0;
    if(digits && s._h){
      if(s._h === digits) sc = 100;
      else if(s._h.indexOf(digits)===0) sc = 70;
    }
    if(q){
      var n = s._n;
      if(n === q) sc = Math.max(sc, 120);
      else if(n.indexOf(q)===0) sc = Math.max(sc, 90);
      else if(n.indexOf(q)>=0) sc = Math.max(sc, 60);
      if(s._a.indexOf(q)>=0) sc = Math.max(sc, 55);
      if(s._f.indexOf(q)>=0) sc = Math.max(sc, 45);
      if(s._t.indexOf(q)>=0) sc = Math.max(sc, 30);
    }
    return sc;
  }
  function hymnCmp(a,b){
    var ah = a.c==="h"?0:1, bh = b.c==="h"?0:1;
    if(ah!==bh) return ah-bh;
    if(ah===0){
      var pa = HYMN_POS[a._i], pb = HYMN_POS[b._i];
      pa = pa==null?9999:pa; pb = pb==null?9999:pb;
      if(pa!==pb) return pa-pb;
    }
    return a._n<b._n ? -1 : (a._n>b._n ? 1 : 0);
  }
  function sortRows(rows, sort){
    if(sort==="hymn"){
      rows.sort(hymnCmp);
    } else if(sort==="recent"){
      rows.sort(function(a,b){
        var da=a.d||"", db=b.d||"";
        if(da!==db) return da<db ? 1 : -1;
        return a._n<b._n ? 1 : (a._n>b._n ? -1 : 0);
      });
    } else {
      rows.sort(function(a,b){ return a._i-b._i; });
    }
  }
  function itemOf(s){
    var d = { i:s._i, n:s.n, c:s.c, k:s.k, ns:(s.sc||[]).length };
    if(s.h) d.h = s.h;
    if(s.p) d.p = s.p;
    if(s.t && s.t.length) d.t = s.t;
    if(s.hc) d.hc = s.hc;
    if(s.hs) d.hs = s.hs;
    return d;
  }
  function songDetail(i){
    var s = (DATA && DATA.songs) ? DATA.songs[i] : null;
    if(!s) return null;
    return {
      i:i, n:s.n, c:s.c, h:s.h||"", a:s.a||"", k:s.k||[], p:s.p||"", t:s.t||[],
      hc:s.hc||"", hs:s.hs||"", ok:s.ok||"", ik:s.ik||"", fl:s.fl||"", yt:s.yt||"", ppt:s.ppt||"",
      scd:s.scd||"", bu:s.bu||"", d:s.d||"", hd:s.hd||0,
      scores:(s.sc||[]).map(function(x){ return { id:x.id, k:x.k, v:x.v||"", f:x.f||"" }; })
    };
  }
  function querySongs(req){
    var rawq = String(req.q==null ? "" : req.q);
    var q = norm(rawq);
    var digits = rawq.replace(/[^0-9]/g, "");
    var cat = String(req.cat||"").toLowerCase();
    if(cat==="h" || cat==="hymn" || cat==="찬송가") cat = "hymn";
    else if(cat==="c" || cat==="ccm") cat = "ccm";
    else cat = "";
    var key = req.key || "", pace = req.pace || "", theme = req.theme || "";
    var sort = req.sort || "";
    var offset = Math.max(0, req.offset|0);
    var limit = Math.min(60, Math.max(1, (req.limit|0) || PAGE));
    if(!sort) sort = (cat==="hymn" && !q && !digits) ? "hymn" : "name";

    var hits;
    if(q || digits){
      var rows = [];
      var songs = DATA.songs;
      for(var i=0;i<songs.length;i++){
        var s = songs[i];
        if(!songPasses(s, cat, key, pace, theme)) continue;
        var sc = songMatch(s, q, digits);
        if(sc) rows.push([sc, s]);
      }
      rows.sort(function(a,b){ return (b[0]-a[0]) || (a[1]._i-b[1]._i); });
      if(sort==="hymn"){
        rows.sort(function(a,b){ var d = b[0]-a[0]; return d ? d : hymnCmp(a[1], b[1]); });
      }
      hits = rows.map(function(t){ return t[1]; });
    } else {
      hits = DATA.songs.filter(function(s){ return songPasses(s, cat, key, pace, theme); });
      sortRows(hits, sort);
    }
    var total = hits.length;
    var page = hits.slice(offset, offset + limit);
    return { total: total, offset: offset, limit: limit, more: offset + page.length < total,
             sort: sort, items: page.map(itemOf) };
  }

  /* ---------------- 머리말 ---------------- */
  function paintMeta(){
    $("built").textContent = (DATA && DATA.v) || "";
    $("s-total").textContent = nf(META.total);
    $("s-scores").textContent = nf(META.scores);
    $("s-hymn").textContent = nf(META.hymn);
    $("s-ccm").textContent = nf(META.ccm);
    $("foot").innerHTML = "곡 " + nf(META.total) + " · 악보 " + nf(META.scores) + "장 (찬양조옮김 블로그에서 받은 원본) · "
      + "주제·빠르기는 확정 콘티 " + (META.with_theme||0) + "곡, 찬송가 분류는 새찬송가 목차 " + (META.hymn_classified||0) + "곡에 붙었습니다.<br>"
      + "확인되지 않은 값은 비워 두었습니다 — 원곡 키·빠르기가 없는 곡은 ‘미분류’로 나옵니다.<br>"
      + "가사 본문은 아직 없습니다. 곡명·별칭·첫 소절(확인된 42곡)·찬송가 장수·주제로 찾습니다.";
  }
  function paintCounts(){
    var f = favKeys().length, b = bagEntries().length;
    $("fav-n").textContent = f ? f : "";
    $("bag-n").textContent = b ? b : "";
    $("fav-count").textContent = f;
  }

  /* ---------------- 필터 칩 ---------------- */
  function chip(label, n, on, attr){
    return '<button type="button" class="chip' + (on?" on":"") + '" ' + attr + '>'
      + (label.dot ? '<span class="dot" style="--c:var(' + label.dot + ')"></span>' : "")
      + esc(label.t || label) + (n != null ? ' <span class="n">' + nf(n) + '</span>' : '') + '</button>';
  }
  function buildFilters(){
    var cats = [["","전체",META.total],["h","찬송가",META.hymn],["c","CCM",META.ccm]];
    var s = "";
    for(var i=0;i<cats.length;i++) s += chip({t:cats[i][1]}, cats[i][2], P.cat===cats[i][0], 'data-cat="'+cats[i][0]+'"');
    $("fcat").innerHTML = s;

    var keys = (DATA.keys||[]);
    s = chip({t:"전체"}, null, P.key==="", 'data-key=""');
    for(var j=0;j<keys.length;j++){
      var kg = keys[j][0], cnt = keys[j][1];
      if(kg === "키없음" && cnt < 5) continue;
      s += chip({t:kg, dot:KEYCOLOR[kg]}, cnt, P.key===kg, 'data-key="'+esc(kg)+'"');
    }
    $("fkey").innerHTML = s;

    var paces = (DATA.paces||[]), ps = chip({t:"전체"}, null, P.pace==="", 'data-pace=""');
    var ORDER = ["느림","보통","빠름","혼용","미분류"];
    paces.sort(function(a,b){ return ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]); });
    for(var k2=0;k2<paces.length;k2++)
      ps += chip({t:paces[k2][0]}, paces[k2][1], P.pace===paces[k2][0], 'data-pace="'+esc(paces[k2][0])+'"');
    $("fpace").innerHTML = ps;

    var ts = chip({t:"전체"}, null, P.theme==="", 'data-theme=""');
    var tags = (DATA.tags||[]);
    for(var k3=0;k3<tags.length;k3++)
      ts += chip({t:tags[k3][0]}, tags[k3][1], P.theme===tags[k3][0], 'data-theme="'+esc(tags[k3][0])+'"');
    $("ftag").innerHTML = ts;

    var hc = (DATA.hcats||[]), hs = chip({t:"전체"}, null, P.theme==="", 'data-theme=""');
    for(var k4=0;k4<hc.length;k4++)
      hs += chip({t:hc[k4][0]}, hc[k4][1], P.theme===hc[k4][0], 'data-theme="'+esc(hc[k4][0])+'" data-hc="'+esc(hc[k4][0])+'"');
    $("fhc").innerHTML = hs;
    paintHSub();
    var tg = $("theme-tgl");
    var act = [P.pace, P.theme].filter(Boolean).join(" · ");
    tg.classList.toggle("on", THEME_OPEN || !!act);
    tg.textContent = (THEME_OPEN ? "− " : "＋ ") + "빠르기·주제로 좁히기" + (act ? " · " + act : "");
  }
  function paintHSub(){
    // 찬송가 대분류를 골랐을 때 그 안의 소분류까지 내려간다
    var list = (DATA.hsubs||[]).filter(function(x){ return HC_SEL && x[2] === HC_SEL; });
    if(HC_SEL && list.length){
      $("fhsub-wrap").hidden = false;
      $("fhsub-label").textContent = HC_SEL + " 안에서";
      var s = chip({t:"전체"}, null, !P.theme || P.theme===HC_SEL, 'data-theme="'+esc(HC_SEL)+'" data-hc="'+esc(HC_SEL)+'"');
      for(var i=0;i<list.length;i++)
        s += chip({t:list[i][0]}, list[i][1], P.theme===list[i][0], 'data-theme="'+esc(list[i][0])+'" data-hsub="1"');
      $("fhs").innerHTML = s;
    } else {
      $("fhsub-wrap").hidden = true;
      $("fhs").innerHTML = "";
    }
  }

  /* ---------------- 목록 ---------------- */
  function keyColor(k){
    if(!k) return KEYCOLOR["키없음"];
    if(k.indexOf("m")>0) return KEYCOLOR["단조"];
    return KEYCOLOR[k] || KEYCOLOR["기타장조"];
  }
  function rowHTML(s){
    var isH = s.c === "h";
    var tab = isH
      ? '<span class="tab num" style="--c:var(--brass)"><b>' + esc(s.h||"?") + '</b><i>장</i></span>'
      : '<span class="tab" style="--c:var(' + keyColor(s.k && s.k[0]) + ')"><b>' + esc((s.k && s.k[0]) || "–") + '</b><i>key</i></span>';
    var bits = [];
    if(s.k && s.k.length){
      bits.push(s.k.slice(0,5).map(function(k){ return '<span class="kc">'+esc(k)+'</span>'; }).join(""));
      if(s.k.length>5) bits.push('<span class="sep">+'+(s.k.length-5)+'</span>');
    }
    if(s.p) bits.push('<span class="pc">'+esc(s.p)+'</span>');
    var tm = [];
    if(isH && s.hs) tm.push(esc(s.hs)); else if(isH && s.hc) tm.push(esc(s.hc));
    if(s.t && s.t.length) tm = tm.concat(s.t.slice(0,2).map(esc));
    if(tm.length) bits.push('<span class="tm">'+tm.join(" · ")+'</span>');
    var st = isFav(s.i);
    return '<div class="row" data-i="'+s.i+'" role="button" tabindex="0">'
      + tab
      + '<span class="rbody"><span class="ttl">'+esc(s.n)+'</span><span class="meta">'+bits.join('<span class="sep">·</span>')+'</span></span>'
      + '<button class="star'+(st?" on":"")+'" type="button" data-star="'+s.i+'" aria-label="즐겨찾기">'+(st?"★":"☆")+'</button>'
      + '<span class="go">›</span></div>';
  }
  function renderList(items, append){
    var box = $("list");
    if(!append) box.innerHTML = "";
    box.insertAdjacentHTML("beforeend", items.map(rowHTML).join(""));
  }
  function paintCount(){
    var cond = [P.q?('“'+P.q+'”'):"", P.cat==="h"?"찬송가":P.cat==="c"?"CCM":"", P.key?("키 "+P.key):"",
                P.pace||"", P.theme||""].filter(Boolean).join(" · ");
    $("count").innerHTML = (P.loading ? '<span class="spin"></span> ' : "")
      + '<b>' + nf(P.total) + '</b>곡' + (cond ? ' <span style="color:var(--ink3)">— '+esc(cond)+'</span>' : "");
    $("reset").hidden = !(P.q || P.cat || P.key || P.pace || P.theme);
  }

  var seq = 0;
  function fetchList(append){
    if(P.loading) return;
    P.loading = true; paintCount();
    if(!append) P.offset = 0;
    var my = ++seq;
    var req = { q:P.q, cat:P.cat, key:P.key, pace:P.pace, theme:P.theme, offset:P.offset, limit:PAGE };
    Promise.resolve().then(function(){ return querySongs(req); }).then(function(d){
      if(my !== seq) return;
      P.loading = false; P.total = d.total; P.more = d.more;
      renderList(d.items, append);
      $("more").hidden = !d.more;
      $("more-sub").textContent = d.more ? ("남은 " + nf(d.total - d.offset - d.items.length) + "곡") : "";
      if(!append && !d.items.length) {
        $("list").innerHTML = '<div class="empty"><span class="big">🎐</span>조건에 맞는 곡이 없습니다.<br>검색어나 필터를 바꿔 보세요.</div>';
      }
      P.offset = d.offset + d.items.length;
      paintCount();
    }).catch(function(){
      if(my !== seq) return;
      P.loading = false; paintCount();
      $("list").innerHTML = '<div class="empty"><span class="big">⚠︎</span>목록을 받지 못했습니다.<br>잠시 뒤 다시 눌러 주세요.</div>';
    });
  }

  /* ---------------- 검색 입력 (한글 조합) ---------------- */
  var composing = false, timer = null;
  function onType(){
    clearTimeout(timer);
    timer = setTimeout(function(){ P.q = $("q").value.trim(); $("qclear").hidden = !$("q").value; fetchList(false); }, 160);
  }
  $("q").addEventListener("compositionstart", function(){ composing = true; });
  $("q").addEventListener("compositionend", function(){ composing = false; onType(); });
  $("q").addEventListener("input", function(e){ if(composing || e.isComposing) return; onType(); });
  $("q").addEventListener("keydown", function(e){ if(e.key==="Enter"){ composing=false; clearTimeout(timer); P.q=$("q").value.trim(); fetchList(false); $("q").blur(); } });
  $("qclear").addEventListener("click", function(){ $("q").value=""; P.q=""; $("qclear").hidden=true; fetchList(false); $("q").focus(); });

  /* ---------------- 필터 조작 ---------------- */
  document.addEventListener("click", function(e){
    var t = e.target.closest ? e.target.closest("#fcat [data-cat],#fkey [data-key],#fpace [data-pace],#ftag [data-theme],#fhc [data-theme],#fhs [data-theme],[data-star]") : null;
    if(!t) return;
    if(t.hasAttribute("data-star")){
      e.stopPropagation(); toggleFav(Number(t.getAttribute("data-star")));
      if(P.tab==="fav") paintFav();
      return;
    }
    if(t.hasAttribute("data-cat")){ P.cat = t.getAttribute("data-cat"); }
    else if(t.hasAttribute("data-key")){ P.key = t.getAttribute("data-key"); }
    else if(t.hasAttribute("data-pace")){ P.pace = t.getAttribute("data-pace"); }
    else if(t.hasAttribute("data-theme")){
      P.theme = t.getAttribute("data-theme");
      if(!P.theme) HC_SEL = "";
      else if(t.hasAttribute("data-hc")) HC_SEL = P.theme;
      else if(t.hasAttribute("data-hsub")) HC_SEL = HC_SEL;   // 소분류를 골라도 대분류는 그대로
      else HC_SEL = "";
      if(!P.theme) THEME_OPEN = THEME_OPEN;
      $("theme-box").hidden = !(THEME_OPEN || P.theme);
    }
    buildFilters(); fetchList(false);
  });
  $("theme-tgl").addEventListener("click", function(){
    THEME_OPEN = !THEME_OPEN;
    $("theme-box").hidden = !(THEME_OPEN || P.theme);
    buildFilters();
  });
  $("reset").addEventListener("click", function(){
    P.q=""; P.cat=""; P.key=""; P.pace=""; P.theme=""; HC_SEL="";
    $("q").value=""; $("qclear").hidden=true;
    buildFilters(); fetchList(false);
  });
  $("more").addEventListener("click", function(){ fetchList(true); });

  /* ---------------- 탭 ---------------- */
  function setTab(t, fromPop){
    var prev = P.tab;
    P.tab = t;
    if(!fromPop && prev !== t){
      try { history.pushState({tab: t}, "", "#tab=" + t); } catch(e){}
    }
    $("tab-shelf").classList.toggle("on", t==="shelf");
    $("tab-fav").classList.toggle("on", t==="fav");
    $("tab-bag").classList.toggle("on", t==="bag");
    $("tab-conti").classList.toggle("on", t==="conti");
    $("shelf-view").hidden = t!=="shelf";
    $("fav-view").hidden = t!=="fav";
    $("bag-view").hidden = t!=="bag";
    $("conti-view").hidden = t!=="conti";
    $("searchwrap").style.display = (t==="conti") ? "none" : "";
    if(t==="fav") paintFav();
    if(t==="bag") paintBag();
    if(t==="conti") ctLoad();
    updateToTop();
  }
  $("tab-shelf").addEventListener("click", function(){ setTab("shelf"); });
  $("tab-fav").addEventListener("click", function(){ setTab("fav"); });
  $("tab-bag").addEventListener("click", function(){ setTab("bag"); });
  $("tab-conti").addEventListener("click", function(){ setTab("conti"); });

  /* ---------------- 즐겨찾기 ---------------- */
  function paintFav(){
    var ids = favOrderRead();
    $("fav-count").textContent = ids.length;
    var hint = $("fav-hint"); if(hint) hint.hidden = !ids.length;
    if(!ids.length){
      $("fav-list").innerHTML = '<div class="empty"><span class="big">☆</span>아직 담은 곡이 없습니다.<br>곡 목록에서 별을 누르면 여기에 모입니다.</div>';
      return;
    }
    var list = ids.map(function(i){ return songDetail(i); }).filter(Boolean);
    $("fav-list").innerHTML = list.map(function(s){
      return rowHTML({ i:s.i, n:s.n, c:s.c, h:s.h, k:s.k, p:s.p, t:s.t, hc:s.hc, hs:s.hs });
    }).join("");
  }

  /* ---------------- 콘티 바구니 ---------------- */
  function shotDate(t){
    try{ var d=new Date(t), p=function(n){ return (n<10?"0":"")+n; };
      return (d.getMonth()+1)+"-"+p(d.getDate()); }catch(e){ return ""; }
  }
  function paintBag(){
    var items = bagEntries();
    $("bag-n").textContent = items.length ? items.length : "";
    var sum = $("bag-sum"), acts = $("bag-acts"), hint = $("bag-hint");
    if(!items.length){
      sum.innerHTML = "담은 곡이 없습니다. 곡을 열어 <b>콘티에 담기</b>를 누르면 차례대로 쌓입니다.";
      acts.hidden = true;
      if(hint) hint.hidden = true;
      $("bag-list").innerHTML = '<div class="empty"><span class="big">🧺</span>콘티 바구니가 비어 있습니다.<br>서재에서 곡을 열어 담아 보세요.</div>';
      return;
    }
    if(hint) hint.hidden = false;
    var mins = items.length * 5;
    sum.innerHTML = "<b>" + items.length + "곡</b> · 약 " + mins + "분 (곡당 5분 기준) · "
      + "차례대로 예배 흐름을 확인하세요.";
    acts.hidden = false;
    var h = "";
    for(var i=0;i<items.length;i++){
      var it = items[i];
      var ks = it.ks && it.ks.length ? it.ks : [it.k];
      var sel = '<select class="kpick" data-bagk="'+it.i+'">' + ks.map(function(k){
        return '<option value="'+esc(k)+'"'+(k===it.k?" selected":"")+'>'+esc(k)+'</option>'; }).join("") + '</select>';
      h += '<div class="bitem" data-bi="'+it.i+'">'
        + '<span class="no">'+(i+1)+'</span>'
        + '<span class="bb"><span class="bn">'+esc(it.n)+'</span>'
        + '<span class="bm">'+(it.c==="h" ? "찬송가 "+(it.h||"")+"장" : "CCM")+ (it.t ? " · " + shotDate(it.t) + " 담음" : "") + '</span></span>'
        + sel
        + '<button type="button" class="rm" data-bagyt="' + esc(it.n) + '" aria-label="유튜브에서 듣기" title="유튜브에서 듣기">▶</button>'
        + '<span class="mv"><button type="button" data-mv="-1" data-mvi="'+it.i+'">▲</button>'
        + '<button type="button" data-mv="1" data-mvi="'+it.i+'">▼</button></span>'
        + '<button class="rm" type="button" data-rm="'+it.i+'" aria-label="빼기">✕</button>'
        + '</div>';
    }
    $("bag-list").innerHTML = h;
  }
  $("bag-list").addEventListener("click", function(e){
    var yb = e.target.closest("[data-bagyt]");
    if(yb){ openExternalOrSheet("https://www.youtube.com/results?search_query=" + encodeURIComponent(yb.getAttribute("data-bagyt") + " 찬양 악보"), "▶ 유튜브에서 듣기"); return; }
    var b = e.target.closest("[data-mv],[data-rm]");
    if(!b){
      var item = e.target.closest(".bitem");
      if(item && !e.target.closest("select")) openSong(Number(item.getAttribute("data-bi")), "", "바구니");
      return;
    }
    if(b.hasAttribute("data-rm")) delBag(Number(b.getAttribute("data-rm")));
    else moveBag(Number(b.getAttribute("data-mvi")), Number(b.getAttribute("data-mv")));
  });
  $("bag-list").addEventListener("change", function(e){
    var s = e.target.closest("[data-bagk]");
    if(!s) return;
    var i = Number(s.getAttribute("data-bagk"));
    var rec; try{ rec = JSON.parse(lsGet("bag:"+i)||"{}"); }catch(err){ return; }
    rec.k = s.value; lsSet("bag:"+i, JSON.stringify(rec));
  });
  $("bag-clear").addEventListener("click", function(){
    var items = bagEntries();
    for(var i=0;i<items.length;i++) lsDel("bag:"+items[i].i);
    paintBag(); paintCounts();
  });
  // '이 콘티로 점검 맡기기' — 앱 밖(PWA)에서는 점검 문구를 복사해 준다
  $("bag-ask").addEventListener("click", function(e){
    e.preventDefault();
    var items = bagEntries();
    if(!items.length) return;
    var lines = ["찬양 서재 콘티 바구니에 담은 곡들로 예배 콘티 점검해줘", ""];
    items.forEach(function(it, idx){
      lines.push((idx+1) + ". " + it.n + (it.c==="h" && it.h ? " (찬송가 " + it.h + "장)" : "") + " · " + (it.k || ""));
    });
    var text = lines.join("\n");
    if(ctExecCopy(text)) ctToast("점검 문구를 복사했습니다 — 피클에게 붙여 넣어 주세요");
    else ctOpenSheet("콘티 점검 문구", text);
  });

  /* ---------------- 길게 눌러 끌어서 순서 바꾸기 (즐겨찾기 · 바구니) ----------------
   * 터치: 340ms 정지 롱프레스 → 진동·떠오름, 손가락이 8px 이상 먼저 움직이면 일반 스크롤.
   * 마우스: 누른 채 움직이거나(5px) 340ms 누르고 있으면 드래그 시작.
   * 끌어 놓은 자리를 이웃 항목과 맞바꾸고, 바뀔 때마다 저장한다(opt.onChange).
   * 드래그 직후의 클릭(악보 열기·별·삭제)은 잠가서 잘못 눌리지 않게 한다.
   */
  function attachReorder(list, opt){
    if(!list) return null;
    var itemSel = opt.item, idAttr = opt.idAttr;
    var HOLD = 340, MOVE_CANCEL_TOUCH = 8, MOVE_START_MOUSE = 5;
    var press = null, drag = null, raf = 0;
    var suppressClickUntil = 0, lastTouchAt = 0;

    function items(){
      return Array.prototype.slice.call(list.children).filter(function(el){
        return el.nodeType === 1 && el.matches && el.matches(itemSel);
      });
    }
    function docOffset(el, prop){
      var v = 0, n = el;
      while(n){ v += n[prop] || 0; n = n.offsetParent; }
      return v;
    }
    function layoutRect(el){
      var t = docOffset(el, "offsetTop"), l = docOffset(el, "offsetLeft");
      return { top:t, left:l, bottom:t + el.offsetHeight, right:l + el.offsetWidth };
    }
    function ids(){
      return items().map(function(el){ return Number(el.getAttribute(idAttr)); })
        .filter(function(n){ return !isNaN(n); });
    }
    function isControl(t){
      return !!(t && t.closest && t.closest("button, select, input, textarea, label, a"));
    }
    function clearPress(){ if(press){ clearTimeout(press.timer); press = null; } }

    function beginPress(item, x, y, src, touchId){
      if(drag || press) return;
      press = { item:item, x:x, y:y, src:src, touchId:(touchId==null?null:touchId), timer:null };
      press.timer = setTimeout(function(){
        var p = press; if(!p) return;
        press = null;
        startDrag(p.item, p.x, p.y, p.src, p.touchId);
      }, HOLD);
    }

    function startDrag(item, x, y, src, touchId){
      if(!item || !item.isConnected || drag) return;
      var r = item.getBoundingClientRect();
      drag = { item:item, src:src, touchId:(touchId==null?null:touchId),
               grabX:x - r.left, grabY:y - r.top, lastX:x, lastY:y, changed:false };
      item.classList.add("reordering-item");
      list.classList.add("reordering-list");
      document.body.classList.add("reordering-body");
      if(navigator.vibrate){ try{ navigator.vibrate(15); }catch(e){} }
      applyTransform();
      startAutoScroll();
    }

    function applyTransform(){
      if(!drag) return;
      var el = drag.item;
      var sy = window.pageYOffset || document.documentElement.scrollTop || 0;
      var layoutTop = docOffset(el, "offsetTop") - sy;
      var dy = (drag.lastY - drag.grabY) - layoutTop;
      el.style.transform = "translate3d(0," + dy.toFixed(1) + "px,0) scale(1.04)";
    }

    function hitTest(x, y){
      var sx = window.pageXOffset || document.documentElement.scrollLeft || 0;
      var sy = window.pageYOffset || document.documentElement.scrollTop || 0;
      var px = x + sx, py = y + sy;
      var arr = items();
      for(var i=0;i<arr.length;i++){
        var el = arr[i];
        if(el === drag.item) continue;
        var r = layoutRect(el);
        if(px >= r.left && px <= r.right && py >= r.top && py <= r.bottom) return el;
      }
      return null;
    }

    function swapNodes(a, b){
      var pa = a.parentNode, pb = b.parentNode;
      var p = document.createComment("");
      pa.insertBefore(p, a);
      pb.insertBefore(a, b);
      pa.insertBefore(b, p);
      pa.removeChild(p);
    }

    function swapWith(sib){
      var el = drag.item, all = items();
      if(all.indexOf(el) < 0 || all.indexOf(sib) < 0) return;
      var first = all.indexOf(el) < all.indexOf(sib) ? el : sib;
      var second = first === el ? sib : el;
      var before = [];
      all.forEach(function(n){
        if(n === el) return;
        var r = n.getBoundingClientRect();
        before.push({ el:n, top:r.top, left:r.left });
      });
      before.forEach(function(b){
        if(b.el.getAnimations) b.el.getAnimations().forEach(function(a){ a.cancel(); });
      });
      swapNodes(first, second);
      before.forEach(function(b){
        var r = b.el.getBoundingClientRect();
        var dx = b.left - r.left, dy = b.top - r.top;
        if((Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) && b.el.animate){
          b.el.animate(
            [{ transform:"translate(" + dx.toFixed(1) + "px," + dy.toFixed(1) + "px)" }, { transform:"none" }],
            { duration:150, easing:"cubic-bezier(.2,.7,.2,1)" }
          );
        }
      });
      drag.changed = true;
      applyTransform();
      if(opt.onChange) opt.onChange(ids());
    }

    function moveDrag(x, y){
      if(!drag) return;
      drag.lastX = x; drag.lastY = y;
      applyTransform();
      var hov = hitTest(x, y);
      if(hov && hov !== drag.item) swapWith(hov);
    }

    function finishDrag(){
      if(!drag) return;
      var d = drag;
      stopAutoScroll();
      d.item.classList.remove("reordering-item");
      d.item.style.transform = "";
      list.classList.remove("reordering-list");
      document.body.classList.remove("reordering-body");
      drag = null;
      suppressClickUntil = Date.now() + 400;
      if(d.changed && opt.onEnd) opt.onEnd(ids());
    }

    function startAutoScroll(){ if(raf) return; raf = requestAnimationFrame(tickAuto); }
    function stopAutoScroll(){ if(raf){ cancelAnimationFrame(raf); raf = 0; } }
    function tickAuto(){
      raf = 0;
      if(!drag) return;
      var y = drag.lastY, vh = window.innerHeight || document.documentElement.clientHeight || 0;
      var edge = 64, sp = 0;
      if(y < edge) sp = -Math.ceil((edge - y) / edge * 10);
      else if(y > vh - edge) sp = Math.ceil((y - (vh - edge)) / edge * 10);
      if(sp){
        var sy = window.pageYOffset || document.documentElement.scrollTop || 0;
        window.scrollBy(0, sp);
        var sy2 = window.pageYOffset || document.documentElement.scrollTop || 0;
        if(sy2 !== sy) moveDrag(drag.lastX, y);
      }
      if(drag) raf = requestAnimationFrame(tickAuto);
    }

    /* 터치 */
    list.addEventListener("touchstart", function(e){
      lastTouchAt = Date.now();
      if(e.touches.length !== 1){ clearPress(); return; }
      var t = e.target.closest ? e.target.closest(itemSel) : null;
      if(!t || !list.contains(t) || isControl(e.target)) return;
      var tt = e.touches[0];
      beginPress(t, tt.clientX, tt.clientY, "touch", tt.identifier);
    }, { passive:true });

    list.addEventListener("touchmove", function(e){
      if(drag && drag.src === "touch"){
        if(e.cancelable) e.preventDefault();
        var t = null, i;
        for(i=0;i<e.touches.length;i++){
          if(e.touches[i].identifier === drag.touchId){ t = e.touches[i]; break; }
        }
        if(!t && e.touches.length) t = e.touches[0];
        if(t) moveDrag(t.clientX, t.clientY);
        return;
      }
      if(press && press.src === "touch"){
        var tt = null, j;
        for(j=0;j<e.touches.length;j++){
          if(e.touches[j].identifier === press.touchId){ tt = e.touches[j]; break; }
        }
        if(!tt) tt = e.touches[0];
        if(!tt){ clearPress(); return; }
        if(Math.abs(tt.clientX - press.x) > MOVE_CANCEL_TOUCH || Math.abs(tt.clientY - press.y) > MOVE_CANCEL_TOUCH) clearPress();
      }
    }, { passive:false });

    function onTouchEnd(e){
      if(drag && drag.src === "touch"){
        if(e.cancelable) e.preventDefault();
        finishDrag();
      }
      if(press && press.src === "touch") clearPress();
      lastTouchAt = Date.now();
    }
    list.addEventListener("touchend", onTouchEnd, { passive:false });
    list.addEventListener("touchcancel", function(){
      if(press && press.src === "touch") clearPress();
      if(drag && drag.src === "touch") finishDrag();
    }, { passive:true });

    /* 마우스 */
    list.addEventListener("mousedown", function(e){
      if(e.button !== 0) return;
      if(Date.now() - lastTouchAt < 900) return;
      var t = e.target.closest ? e.target.closest(itemSel) : null;
      if(!t || !list.contains(t) || isControl(e.target)) return;
      beginPress(t, e.clientX, e.clientY, "mouse", null);
    });

    document.addEventListener("mousemove", function(e){
      if(drag && drag.src === "mouse"){ if(e.cancelable) e.preventDefault(); moveDrag(e.clientX, e.clientY); return; }
      if(press && press.src === "mouse"){
        if(Math.abs(e.clientX - press.x) > MOVE_START_MOUSE || Math.abs(e.clientY - press.y) > MOVE_START_MOUSE){
          var p = press; clearPress();
          startDrag(p.item, p.x, p.y, "mouse", null);
          moveDrag(e.clientX, e.clientY);
        }
      }
    });

    document.addEventListener("mouseup", function(){
      if(press && press.src === "mouse") clearPress();
      if(drag && drag.src === "mouse") finishDrag();
    });

    list.addEventListener("contextmenu", function(e){
      if(drag || (press && press.src === "touch")) e.preventDefault();
    });

    window.addEventListener("scroll", function(){ if(drag) applyTransform(); }, { passive:true });

    list.addEventListener("click", function(e){
      if(Date.now() < suppressClickUntil){
        e.preventDefault();
        e.stopPropagation();
        if(e.stopImmediatePropagation) e.stopImmediatePropagation();
      }
    }, true);

    return { ids: ids, active: function(){ return !!drag; } };
  }

  attachReorder($("fav-list"), {
    item: ".row", idAttr: "data-i",
    onChange: function(ord){ favOrderSave(ord); },
    onEnd: function(){ toast("즐겨찾기 순서를 저장했습니다"); }
  });
  function renumberBagList(){
    var els = $("bag-list").querySelectorAll(".bitem");
    for(var j=0;j<els.length;j++){
      var no = els[j].querySelector(".no");
      if(no) no.textContent = String(j+1);
    }
  }
  attachReorder($("bag-list"), {
    item: ".bitem", idAttr: "data-bi",
    onChange: function(ord){ writeBagOrder(ord); renumberBagList(); },
    onEnd: function(){ renumberBagList(); toast("바구니 순서를 저장했습니다"); }
  });

  /* ---------------- 상세 보기 ---------------- */
  var CUR = null, CURKEY = "", CURSC = null, ZOOM = 1, BASE_W = 0, imgTok = 0;

  function openSong(i, preferKey, originLabel){
    VIEW_FROM = originLabel || "";
    var s = songDetail(i);
    if(!s) return;
    paintViewer(s, preferKey);
  }

  function paintViewer(s, preferKey){
    CUR = s;
    if($("viewer").hidden && (!history.state || !history.state.viewer)){
      try { history.pushState({tab: P.tab, viewer: true, i: s.i}, "", "#song=" + s.i); } catch(e){}
    }
    $("viewer").hidden = false;
    document.body.style.overflow = "hidden";
    $("v-title").textContent = s.n;
    $("v-back").textContent = VIEW_FROM ? "‹ 콘티" : "‹ 서재";
    $("v-img").alt = s.n + " 악보";
    var sub = [];
    if(s.c==="h") sub.push("찬송가 " + (s.h||"–") + "장");
    else sub.push("CCM");
    if(s.hc) sub.push(s.hc + (s.hs ? " · " + s.hs : ""));
    sub.push("악보 " + s.scores.length + "장");
    $("v-sub").textContent = sub.join(" · ");

    var line = [];
    if(s.ok) line.push('<span>원곡 키 <b>'+esc(s.ok)+'</b>'+(s.ik&&s.ik!==s.ok?' → 인도 <b>'+esc(s.ik)+'</b>':'')+'</span>');
    if(s.p) line.push('<span class="pc">'+esc(s.p)+'</span>');
    $("v-line").innerHTML = line.join('<span class="sep">·</span>');
    var tags = [];
    if(VIEW_FROM) tags.push('<span class="tag ctorg">📅 '+esc(VIEW_FROM)+(preferKey?' · 지정 키 '+esc(preferKey):'')+'</span>');
    if(s.fl) tags.push('<span class="tag">첫 소절 “'+esc(s.fl)+'”</span>');
    if(s.a) tags.push('<span class="tag">'+esc(s.a)+'</span>');
    (s.t||[]).forEach(function(t){ tags.push('<span class="tag">'+esc(t)+'</span>'); });
    if(!s.ok && !s.p && s.c !== "h") tags.push('<span class="tag warn">원곡 키·빠르기 미확인</span>');
    if(preferKey && ["기타장조","단조"].indexOf(preferKey) < 0 && !pickOfKey(preferKey))
      tags.push('<span class="tag warn">지정 키 '+esc(preferKey)+' 악보 없음 — 있는 키로 열었습니다</span>');
    $("v-tags").innerHTML = tags.join("");

    // 키 버튼 — 제공되는 모든 키를 한 번씩 (같은 키의 다른 판은 아래 '같은 키 다른 판' 줄에서)
    var seen = {}, keys = [];
    (s.k||[]).forEach(function(k){ if(!seen[k]){ seen[k] = 1; keys.push(k); } });
    s.scores.forEach(function(sc){
      var k = sc.k || "키없음";
      if(!seen[k]){ seen[k] = 1; keys.push(k); }
    });
    $("v-keys").innerHTML = keys.map(function(k){
      return '<button type="button" class="key" data-k="'+esc(k)+'">'+esc(k)+'</button>';
    }).join("");

    // 기본 선택: 필터에서 고른 키 → 첫 악보
    var pick = null;
    if(preferKey && preferKey!=="기타장조" && preferKey!=="단조"){
      pick = pickOfKey(preferKey);
    } else if(preferKey === "단조"){
      pick = s.scores.filter(function(sc){ return /m$/.test(sc.k); })[0];
    } else if(preferKey === "기타장조"){
      pick = s.scores.filter(function(sc){ return sc.k && !/m$/.test(sc.k) && ["C","D","E","F","G","A","Bb"].indexOf(sc.k)<0; })[0];
    }
    if(!pick) pick = s.scores[0];

    $("v-yt").hidden = false;
    $("v-yt").onclick = function(){ openExternalOrSheet(s.yt || ("https://www.youtube.com/results?search_query=" + encodeURIComponent(s.n + " 찬양 악보")), "▶ 유튜브에서 듣기"); };
    $("v-add").classList.toggle("on", bagEntries().some(function(x){ return x.i===s.i; }));
    $("v-add").textContent = bagEntries().some(function(x){ return x.i===s.i; }) ? "✓ 콘티에 담김" : "🧺 콘티에 담기";
    paintStar();
    if(pick) selectScore(pick.id);
    updateToTop();
  }
  function paintStar(){
    var on = CUR && isFav(CUR.i);
    $("v-star").textContent = on ? "★" : "☆";
    $("v-star").classList.toggle("on", !!on);
  }
  function pickOfKey(k){
    if(!CUR) return null;
    var base = CUR.scores.filter(function(sc){ return (sc.k||"키없음")===k; });
    return base.filter(function(sc){ return !sc.v; })[0] || base[0] || null;
  }
  function selectScore(id){
    if(!CUR) return;
    var sc = CUR.scores.filter(function(x){ return x.id===id; })[0];
    if(!sc) return;
    CURSC = sc;
    Array.prototype.forEach.call($("v-keys").children, function(b){
      b.classList.toggle("on", b.getAttribute("data-k") === (sc.k || "키없음"));
    });
    // 같은 키의 다른 판
    var sib = CUR.scores.filter(function(x){ return x.k === sc.k; });
    var vers = $("v-vers"), chips = $("v-vers-chips");
    if(sib.length > 1){
      vers.hidden = false;
      chips.innerHTML = sib.map(function(x){
        return '<button type="button" class="vchip'+(x.id===id?" on":"")+'" data-sc="'+esc(x.id)+'">'
          + esc(x.v || "기본") + '</button>';
      }).join("");
    } else { vers.hidden = true; chips.innerHTML = ""; }
    var fn = (sc.f||"").split("/").pop();
    $("v-file").textContent = fn ? "악보 파일 · " + fn : "";
    loadScore(id);
  }
  function showScoreErr(id, retry, extra){
    var msg = $("v-msg");
    if(!msg) return;
    msg.hidden = false;
    msg.innerHTML = '악보를 불러오지 못했습니다.' + (extra ? '<br><span style="font-size:11.5px;color:var(--ink3)">'+esc(extra)+'</span>' : '')
      + '<br><button type="button" id="retry" style="margin-top:10px;padding:8px 14px;border-radius:9px;border:1px solid var(--line);background:var(--card)">다시 시도</button>';
    var rb = $("retry"); if(rb) rb.onclick = function(){ loadScore(id, (retry||0)+1); };
  }
  function loadScore(id, retry){
    var tok = ++imgTok;
    var img = $("v-img"), msg = $("v-msg");
    msg.hidden = false; msg.innerHTML = '<span class="spin"></span> 악보를 불러오는 중…';
    img.style.visibility = "hidden";
    ZOOM = 1; applyZoom();
    img.onload = function(){
      if(tok !== imgTok) return;
      msg.hidden = true; img.style.visibility = "visible";
      BASE_W = img.clientWidth || img.naturalWidth;
      applyZoom();
      $("v-sheet").scrollTop = 0; $("v-sheet").scrollLeft = 0;
    };
    img.onerror = function(){
      if(tok !== imgTok) return;
      showScoreErr(id, retry);
    };
    if(!window.PRAISE || !PRAISE.Data){ showScoreErr(id, retry); return; }
    PRAISE.Data.score(id, !!retry).then(function(r){
      if(tok !== imgTok) return;
      img.src = r.url;
    }).catch(function(e){
      if(tok !== imgTok) return;
      if(e && e.code === "AUTH"){
        PRAISE.Auth.expired(function(){ if(CURSC) loadScore(CURSC.id); });
        return;
      }
      showScoreErr(id, retry, e && e.message);
    });
  }
  function applyZoom(){
    var img = $("v-img");
    var box = Math.min($("v-sheet").clientWidth - 12, 900);
    var w = Math.round(box * ZOOM);
    img.style.width = w + "px";
  }
  $("v-keys").addEventListener("click", function(e){
    var b = e.target.closest("[data-k]"); if(!b) return;
    var sc = pickOfKey(b.getAttribute("data-k"));
    if(sc) selectScore(sc.id);
  });
  $("v-vers-chips").addEventListener("click", function(e){
    var b = e.target.closest("[data-sc]"); if(!b) return;
    selectScore(b.getAttribute("data-sc"));
  });
  var zoomTimer = null, tapTimer = null;
  function showZoom(ms){
    var z = $("v-zoom"); if(!z) return;
    z.classList.add("show");
    clearTimeout(zoomTimer);
    zoomTimer = setTimeout(function(){ z.classList.remove("show"); }, ms || 3500);
  }
  function hideZoom(){
    clearTimeout(zoomTimer);
    var z = $("v-zoom"); if(z) z.classList.remove("show");
  }
  function setFull(on, fromPop){
    var vw = $("viewer"); if(!vw) return;
    var next = !!on;
    if(!next && !fromPop && history.state && history.state.fs){
      try { history.back(); return; } catch(e){}
    }
    vw.classList.toggle("fs", next);
    if(next){
      if(!fromPop && (!history.state || !history.state.fs)){
        try { history.pushState({tab: P.tab, viewer: true, fs: true, i: CUR ? CUR.i : ""}, "", "#fs=" + (CUR ? CUR.i : "")); } catch(e){}
      }
      showZoom(2800);
    }
    setTimeout(function(){ if(!$("viewer").hidden) applyZoom(); }, 40);
  }
  if($("v-full")) $("v-full").addEventListener("click", function(){ setFull(!$("viewer").classList.contains("fs"), false); });
  if($("v-fs-exit")) $("v-fs-exit").addEventListener("click", function(e){ e.stopPropagation(); setFull(false, false); });
  $("v-sheet").addEventListener("click", function(e){
    if(e.target.closest("#v-zoom") || e.target.closest("#v-fs-exit")) return;
    clearTimeout(tapTimer);
    tapTimer = setTimeout(function(){
      if(!$("viewer").hidden) setFull(!$("viewer").classList.contains("fs"), false);
    }, 250);
  });
  $("z-in").addEventListener("click", function(){ ZOOM = Math.min(5, ZOOM * 1.35); applyZoom(); showZoom(3500); });
  $("z-out").addEventListener("click", function(){ ZOOM = Math.max(1, ZOOM / 1.35); applyZoom(); showZoom(3500); });
  $("z-fit").addEventListener("click", function(){ ZOOM = 1; applyZoom(); $("v-sheet").scrollTop=0; $("v-sheet").scrollLeft=0; showZoom(3500); });
  $("v-star").addEventListener("click", function(){ if(CUR) toggleFav(CUR.i); });
  $("v-add").addEventListener("click", function(){
    if(!CUR) return;
    var have = bagEntries().some(function(x){ return x.i===CUR.i; });
    if(have){ delBag(CUR.i); $("v-add").classList.remove("on"); $("v-add").textContent = "🧺 콘티에 담기"; }
    else { addBag(CUR, CURSC ? CURSC.k : ""); $("v-add").classList.add("on"); $("v-add").textContent = "✓ 콘티에 담김"; }
  });
  function closeViewer(fromPop){
    if(!$("viewer").hidden && !fromPop && history.state && history.state.viewer){
      try {
        if(history.state.fs) history.go(-2);
        else history.back();
        return;
      } catch(e){}
    }
    clearTimeout(tapTimer);
    setFull(false, true);
    $("viewer").hidden = true;
    hideZoom();
    document.body.style.overflow = "";
    CUR = null; imgTok++; VIEW_FROM = "";
    $("v-img").removeAttribute("src");
    updateToTop();
  }
  $("v-back").addEventListener("click", function(){ closeViewer(false); });
  $("v-back-foot").addEventListener("click", function(){ closeViewer(false); });
  try {
    if(!history.state || !history.state.tab){
      history.replaceState({tab: P.tab || "shelf"}, "", "#tab=" + (P.tab || "shelf"));
    }
  } catch(e){}
  window.addEventListener("popstate", function(e){
    var st = e && e.state ? e.state : {};
    var vw = $("viewer");
    if(vw && !vw.hidden){
      if(!st.viewer){ closeViewer(true); }
      else if(vw.classList.contains("fs") && !st.fs){ setFull(false, true); return; }
      else if(!vw.classList.contains("fs") && st.fs){ setFull(true, true); return; }
      else return;
    }
    if(st.tab && st.tab !== P.tab) setTab(st.tab, true);
    else if(!st.tab && P.tab !== "shelf") setTab("shelf", true);
  });

  /* 확대: 두 손가락 / 두 번 누르기 */
  (function(){
    var box = $("v-sheet"), startD = 0, startZ = 1, pinch = false, lastTap = 0;
    box.addEventListener("touchstart", function(e){
      if(e.touches.length === 2){
        pinch = true;
        startD = Math.hypot(e.touches[0].clientX-e.touches[1].clientX, e.touches[0].clientY-e.touches[1].clientY);
        startZ = ZOOM;
      }
    }, {passive:true});
    box.addEventListener("touchmove", function(e){
      if(pinch && e.touches.length === 2 && startD > 0){
        var d = Math.hypot(e.touches[0].clientX-e.touches[1].clientX, e.touches[0].clientY-e.touches[1].clientY);
        var z = Math.max(1, Math.min(5, startZ * d / startD));
        if(Math.abs(z - ZOOM) > 0.02){ ZOOM = z; applyZoom(); }
        if(e.cancelable) e.preventDefault();
      }
    }, {passive:false});
    box.addEventListener("touchend", function(e){
      if(e.touches.length < 2) pinch = false;
      if(!pinch && e.changedTouches && e.changedTouches.length === 1 && e.touches.length === 0){
        var now = Date.now();
        if(now - lastTap < 300){
          clearTimeout(tapTimer);
          ZOOM = ZOOM > 1.2 ? 1 : 2.2; applyZoom();
          if(ZOOM === 1){ box.scrollTop = 0; box.scrollLeft = 0; }
        }
        lastTap = now;
      }
    }, {passive:true});
    window.addEventListener("resize", function(){ if(!$("viewer").hidden) applyZoom(); });
  })();

  /* 행 누르기 */
  $("list").addEventListener("click", function(e){
    if(e.target.closest("[data-star]")) return;
    var row = e.target.closest(".row");
    if(row) openSong(Number(row.getAttribute("data-i")), P.key);
  });
  $("fav-list").addEventListener("click", function(e){
    if(e.target.closest("[data-star]")) { setTimeout(paintFav, 10); return; }
    var row = e.target.closest(".row");
    if(row) openSong(Number(row.getAttribute("data-i")), "");
  });
  $("list").addEventListener("keydown", function(e){
    if(e.key === "Enter" || e.key === " "){
      var row = e.target.closest(".row");
      if(row){ e.preventDefault(); openSong(Number(row.getAttribute("data-i")), P.key); }
    }
  });

  /* ================= 예배 콘티 (찬양 콘티 허브 통합) ================= */
  var CT_CHK_PREFIX = "pch.jan27.chk.";
  function ctSets(){ return (CONTI && CONTI.jan) || []; }
  function ctFindSet(id){ var a = ctSets(); for(var i=0;i<a.length;i++) if(a[i].id===id) return a[i]; return null; }
  function ctSuns(){ var seen = [], a = ctSets(); for(var i=0;i<a.length;i++) if(seen.indexOf(a[i].date)<0) seen.push(a[i].date); return seen; }
  function ctSunLabel(d){
    var sets = ctSets().filter(function(s){ return s.date===d; });
    if(!sets.length) return "";
    if(sets[0].season === "신년") return "신년주일";
    var dd = d.split("-");
    return d === "2027-01-10" ? "주현절" : "주현절 " + ((Number(dd[2]) - 10) / 7 + 1) + "주";
  }
  function ctTempoFlow(set){ return set.songs.map(function(s){ return s.tempo; }).join(" → "); }
  function ctKeyFlow(set){ return set.songs.map(function(s){ return s.key; }).join(" → "); }
  function ctSongLabel(s){ return s.title + (s.type === "hymn" && s.hymn ? " (" + s.hymn + "장)" : ""); }
  function ctChkKey(setId, itemId){ return CT_CHK_PREFIX + setId + "." + itemId; }
  function ctIsChk(setId, itemId){ return lsGet(ctChkKey(setId, itemId), "0") === "1"; }
  function ctChkItems(){ return (CONTI && CONTI.chk) || []; }
  function ctTotalChk(){ return ctChkItems().length; }
  function ctDoneCount(setId){ var n = 0, it = ctChkItems(); for(var i=0;i<it.length;i++) if(ctIsChk(setId, it[i][0])) n++; return n; }

  function ctKakaoText(set){
    var d = set.date.split("-");
    var head = "[금천중앙교회 " + d[0] + "년 " + Number(d[1]) + "월 " + Number(d[2]) + "일(주일) " +
      (set.service === "주일 오전" ? "오전" : "오후") + " 예배 찬양]";
    var lines = [head, "주제 · " + set.theme, "본문 · " + set.scripture, ""];
    set.songs.forEach(function(s, i){
      lines.push((i + 1) + ". " + ctSongLabel(s) + " · " + s.key + " · " + s.tempo);
      if(s.yt) lines.push("   " + s.yt);
    });
    lines.push("");
    lines.push("흐름 · " + ctTempoFlow(set) + " / " + ctKeyFlow(set));
    lines.push("악보·PPT · " + set.folderName);
    lines.push("※ 악보는 지정 키, PPT는 16:9 Wide 원본입니다.");
    if(set.lead){ lines.push(""); lines.push("인도 묵상 · " + set.lead); }
    return lines.join("\n");
  }
  function ctLinkText(set){
    var d = set.date.split("-");
    var lines = ["[자료 링크] " + d[0] + "-" + d[1] + "-" + d[2] + " " + set.label];
    lines.push("드라이브 폴더 · " + set.folder);
    set.songs.forEach(function(s, i){
      lines.push("");
      lines.push((i + 1) + ". " + ctSongLabel(s) + " (" + s.key + ")");
      lines.push("  Wide PPT · " + (s.ppt || "없음"));
      lines.push("  악보 · " + (s.sheet || "없음"));
      if(s.yt) lines.push("  참고 영상 · " + s.yt);
    });
    return lines.join("\n");
  }

  function ctSongHTML(set, s){
    var tipId = set.id + "-" + s.slot;
    var mapped = (typeof s.si === "number" && s.si >= 0);
    var tipOpen = !!CT.openTips[tipId];
    var keyOK = mapped && s.hk !== false;
    var meta = '<span class="ct-k">' + esc(s.key) + ' 키</span><span class="ct-tempo">' + esc(s.tempo) + '</span>';
    if(!mapped) meta += '<span class="ct-ppt off">서재에 없음</span>';
    else if(!keyOK) meta += '<span class="ct-ppt off">지정 키 악보 없음</span>';
    meta += s.ppt ? '<span class="ct-ppt">16:9 Wide PPT</span>' : '<span class="ct-ppt off">Wide PPT 없음</span>';
    var hy = (s.type === "hymn" && s.hymn) ? '<em class="ct-hy">' + esc(s.hymn) + '장</em>' : "";
    var go = mapped ? "악보 ›" : "서재에 없음 ›";
    var acts = "";
    if(s.ppt) acts += '<button type="button" class="ct-mini drv" data-open-url="' + esc(s.ppt) + '" data-open-title="Wide PPT 주소 (' + esc(s.title) + ')">Wide PPT</button>';
    else acts += '<span class="ct-mini off">Wide PPT 없음</span>';
    acts += '<button type="button" class="ct-mini drv" data-open-url="' + esc(s.yt || ("https://www.youtube.com/results?search_query=" + encodeURIComponent(s.title + " 찬양 악보"))) + '" data-open-title="▶ 유튜브에서 듣기 (' + esc(s.title) + ')">▶ 유튜브</button>';
    acts += '<button type="button" class="ct-mini' + (tipOpen ? " on" : "") + '" data-ct-tip="' + esc(tipId) + '" aria-expanded="' + (tipOpen ? "true" : "false") + '">송폼·브릿지 팁</button>';
    var tip = '<div class="ct-tip" data-tipbox="' + esc(tipId) + '"' + (tipOpen ? "" : " hidden") + '>'
      + '<b>송폼</b> · ' + esc(s.sf || "") + '<br><b>브릿지</b> · ' + esc(s.bridge || "")
      + (s.ytTitle ? '<br><b>참고 영상</b> · ' + esc(s.ytTitle) + (s.ytCh ? " / " + esc(s.ytCh) : "") : "")
      + '</div>';
    return '<li class="ct-song' + (mapped ? "" : " nomap") + '">'
      + '<div class="ct-srow" role="button" tabindex="0" data-ct-song="1" data-si="' + (mapped ? s.si : "") + '"'
      + ' data-key="' + esc(s.key) + '" data-title="' + esc(s.title) + '" data-origin="' + esc(set.label) + '"'
      + ' aria-label="' + esc(ctSongLabel(s) + " " + s.key + "키 악보 열기") + '">'
      + '<span class="ct-no">' + s.slot + '</span>'
      + '<span class="ct-stt"><span class="ct-stitle">' + esc(s.title) + hy + '</span>'
      + '<span class="ct-smeta">' + meta + '</span></span>'
      + '<span class="ct-go">' + go + '</span></div>'
      + '<div class="ct-sact">' + acts + '</div>' + tip + '</li>';
  }

  function ctCardHTML(set){
    var done = ctDoneCount(set.id), total = ctTotalChk();
    var pct = total ? Math.round(done / total * 100) : 0;
    var chips = ctChkItems().map(function(it){
      var on = ctIsChk(set.id, it[0]);
      return '<label class="ct-chkrow' + (on ? " on" : "") + '"><input type="checkbox" data-ct-chk="1" data-set="' + esc(set.id) + '" data-item="' + esc(it[0]) + '"' + (on ? " checked" : "") + '><span>' + esc(it[1]) + '</span></label>';
    }).join("");
    var songs = set.songs.map(function(s){ return ctSongHTML(set, s); }).join("");
    return '<article class="ct-card' + (done === total ? " done" : "") + '" data-ct-card="' + esc(set.id) + '">'
      + '<div class="ct-chead"><h3>' + esc(set.service) + ' <span class="ct-season">' + esc(set.season) + '</span></h3><span class="ct-date">' + esc(set.date) + '</span></div>'
      + '<p class="ct-theme">' + esc(set.theme) + '</p>'
      + '<div class="ct-scr">📖 ' + esc(set.scripture) + '</div>'
      + '<div class="ct-flow"><span>흐름 · ' + esc(ctTempoFlow(set)) + '</span><span>조성 · ' + esc(ctKeyFlow(set)) + '</span></div>'
      + '<div class="ct-lead"><b>인도자 가이드</b>' + esc(set.lead) + '</div>'
      + '<ol class="ct-songs">' + songs + '</ol>'
      + '<div class="ct-acts">'
      + '<button type="button" class="ct-btn pri" data-ct-kakao="' + esc(set.id) + '">💬 찬양팀 카톡 공지</button>'
      + '<button type="button" class="ct-btn" data-ct-links="' + esc(set.id) + '">자료 링크</button>'
      + '<button type="button" class="ct-btn" data-open-url="' + esc(set.folder) + '" data-open-title="📁 드라이브 폴더 주소">📁 드라이브 폴더</button>'
      + '</div>'
      + '<div class="ct-folder">📁 ' + esc(set.folderName) + '</div>'
      + '<div class="ct-chk"><div class="ct-chkhead"><span>준비 체크리스트</span><span data-ct-chkcount="' + esc(set.id) + '">' + done + '/' + total + '</span></div>'
      + '<div class="ct-bar" data-ct-bar="' + esc(set.id) + '"><i style="width:' + pct + '%"></i></div>'
      + '<div>' + chips + '</div></div>'
      + '</article>';
  }

  function ctSunsHTML(){
    return ctSuns().map(function(d){
      var dd = d.split("-");
      return '<button type="button" class="ct-sun' + (d === CT.sun ? " on" : "") + '" data-ct-sun="' + esc(d) + '">'
        + '<b>' + dd[1] + '/' + dd[2] + ' 주일</b><span>' + esc(ctSunLabel(d)) + '</span></button>';
    }).join("");
  }
  function ctOverviewHTML(){
    return ctSets().map(function(s){
      var done = ctDoneCount(s.id), total = ctTotalChk(), pct = total ? Math.round(done / total * 100) : 0;
      var d = s.date.split("-");
      return '<div class="ct-ovrow" role="button" tabindex="0" data-ct-jump="' + esc(s.date) + '">'
        + '<div class="ct-ovtop"><b>' + d[1] + '/' + d[2] + ' ' + (s.service === "주일 오전" ? "오전" : "오후") + '</b>'
        + '<span data-ct-ovcount="' + esc(s.id) + '">' + done + '/' + total + '</span></div>'
        + '<div class="ct-bar" data-ct-ovbar="' + esc(s.id) + '"><i style="width:' + pct + '%"></i></div></div>';
    }).join("");
  }
  function ctPaintHeader(){
    if(!CONTI) return;
    var done = 0, total = 0, all = [];
    ctSets().forEach(function(s){ total += ctTotalChk(); done += ctDoneCount(s.id); s.songs.forEach(function(x){ all.push(x); }); });
    var mapped = all.filter(function(x){ return typeof x.si === "number" && x.si >= 0; }).length;
    var keyed = all.filter(function(x){ return typeof x.si === "number" && x.si >= 0 && x.hk !== false; }).length;
    var ppt = all.filter(function(x){ return !!x.ppt; }).length;
    $("ct-prog").innerHTML = '<b>준비 ' + done + '/' + total + '</b> · 1월 ' + ctSets().length + '예배 · ' + all.length + '곡<br>악보 연결 ' + keyed + '/' + all.length + ' · Wide PPT ' + ppt + '/' + all.length + (mapped < all.length ? ' · 서재 미매칭 ' + (all.length - mapped) : '');
  }

  function ctArcSets(){
    var f = CT.arcFilter, out = [];
    if(f !== "2026") ctSets().forEach(function(s){
      out.push({ kind:"jan", id:s.id, label:s.label, service:s.service, season:s.season, theme:s.theme,
        scripture:s.scripture, ym:"2027-01", folder:s.folder,
        items:s.songs.map(function(x){ return { title:ctSongLabel(x), key:x.key, tempo:x.tempo, note:"", si:x.si, hk:x.hk }; }) });
    });
    if(f !== "2027") ((CONTI && CONTI.dec) || []).forEach(function(s){
      out.push({ kind:"dec", id:s.id, label:s.label, service:s.service, season:s.season, theme:s.theme,
        scripture:s.scripture, ym:s.year + "-" + s.month, folder:s.folder,
        items:s.items.map(function(x){ return { title:x.title, key:x.key, tempo:x.tempo, note:x.note || "", si:x.si, hk:x.hk }; }) });
    });
    return out;
  }
  function ctArcCardHTML(s){
    var items = s.items.map(function(it){
      var mapped = (typeof it.si === "number" && it.si >= 0);
      return '<li class="ct-arcitem">'
        + '<button type="button" class="ct-arcsong' + (mapped ? "" : " nomap") + '" data-ct-song="1" data-si="' + (mapped ? it.si : "") + '"'
        + ' data-key="' + esc(it.key) + '" data-title="' + esc(it.title) + '" data-origin="' + esc(s.label) + '">' + esc(it.title) + '</button>'
        + '<span class="ct-k">' + esc(it.key) + '</span> <span class="ct-tempo">' + esc(it.tempo) + '</span>'
        + (it.note ? '<span class="ct-arcnote">' + esc(it.note) + '</span>' : "")
        + '</li>';
    }).join("");
    return '<article class="ct-arcard"><h4>' + esc(s.label) + ' <span class="ct-season">' + esc(s.season) + '</span></h4>'
      + '<div class="ct-arcmeta">' + esc(s.service) + ' · ' + esc(s.ym) + (s.scripture ? ' · ' + esc(s.scripture) : '') + '</div>'
      + '<p class="ct-theme" style="font-size:13.5px">' + esc(s.theme) + '</p>'
      + '<ul class="ct-arcitems">' + items + '</ul>'
      + '<div class="ct-acts">'
      + (s.kind === "jan" ? '<button type="button" class="ct-btn" data-ct-gotojan="' + esc(s.id) + '">1월 콘티 카드 보기</button>' : "")
      + '<button type="button" class="ct-btn" data-open-url="' + esc(s.folder) + '" data-open-title="📁 드라이브 폴더 주소">📁 드라이브 폴더</button>'
      + '</div></article>';
  }
  function ctRenderArc(){
    var list = ctArcSets();
    $("ct-arccount").textContent = list.length + "세트";
    $("ct-arclist").innerHTML = list.length ? list.map(ctArcCardHTML).join("") : '<div class="empty">조건에 맞는 콘티가 없습니다.</div>';
  }

  function ctRender(){
    if(!CONTI) return;
    var a = ctSets();
    if(!CT.sun || !a.some(function(s){ return s.date === CT.sun; })) CT.sun = a.length ? a[0].date : "";
    $("ct-arc-n").textContent = ((CONTI.summary && CONTI.summary.archive_sets) || (a.length + ((CONTI.dec||[]).length))) + "세트";
    $("ct-seg-jan").classList.toggle("on", CT.seg === "jan");
    $("ct-seg-arc").classList.toggle("on", CT.seg === "arc");
    $("ct-jan").hidden = CT.seg !== "jan";
    $("ct-arc").hidden = CT.seg !== "arc";
    if(CT.seg === "jan"){
      $("ct-suns").innerHTML = ctSunsHTML();
      $("ct-cards").innerHTML = a.filter(function(s){ return s.date === CT.sun; }).map(ctCardHTML).join("");
      $("ct-ovlist").innerHTML = ctOverviewHTML();
      ctPaintHeader();
    } else {
      ctRenderArc();
    }
  }

  function ensureConti(){
    if(CONTI) return Promise.resolve(CONTI);
    if(ctLoadPromise) return ctLoadPromise;
    ctLoadPromise = Promise.reject(new Error("예배 콘티 자료가 없습니다"));
    ctLoadPromise.catch(function(){});
    return ctLoadPromise;
  }
  function ctLoad(){
    if(CONTI){ $("ct-loading").hidden = true; $("ct-err").hidden = true; ctRender(); return; }
    $("ct-loading").hidden = false; $("ct-err").hidden = true;
    $("ct-jan").hidden = true; $("ct-arc").hidden = true;
    ensureConti().then(function(){
      $("ct-loading").hidden = true; ctRender();
    }).catch(function(){
      $("ct-loading").hidden = true; $("ct-err").hidden = false;
    });
  }

  function ctRefreshProgress(setId){
    if(!CONTI) return;
    var total = ctTotalChk(), done = ctDoneCount(setId), pct = total ? Math.round(done / total * 100) : 0;
    var c = document.querySelector('[data-ct-chkcount="' + setId + '"]'); if(c) c.textContent = done + '/' + total;
    var b = document.querySelector('[data-ct-bar="' + setId + '"] i'); if(b) b.style.width = pct + '%';
    var o = document.querySelector('[data-ct-ovcount="' + setId + '"]'); if(o) o.textContent = done + '/' + total;
    var ob = document.querySelector('[data-ct-ovbar="' + setId + '"] i'); if(ob) ob.style.width = pct + '%';
    var card = document.querySelector('[data-ct-card="' + setId + '"]'); if(card) card.classList.toggle("done", done === total);
    ctPaintHeader();
  }

  function ctToggleTip(btn){
    var id = btn.getAttribute("data-ct-tip");
    var box = document.querySelector('[data-tipbox="' + id + '"]');
    if(!box) return;
    var open = box.hidden;
    box.hidden = !open;
    CT.openTips[id] = open;
    btn.classList.toggle("on", open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function ctOpenMappedSong(el){
    var si = el.getAttribute("data-si");
    var key = el.getAttribute("data-key") || "";
    var title = el.getAttribute("data-title") || "";
    var origin = el.getAttribute("data-origin") || "예배 콘티";
    if(si !== "" && si !== null && !isNaN(Number(si))){
      openSong(Number(si), key, origin);
    } else {
      var q = title.replace(/\s*\([^()]*\)\s*$/, "").trim() || title;
      setTab("shelf");
      $("q").value = q; P.q = q; $("qclear").hidden = false;
      P.cat = ""; P.key = ""; P.pace = ""; P.theme = ""; HC_SEL = "";
      buildFilters(); fetchList(false);
      ctToast("서재에서 ‘" + q + "’ 검색");
      window.scrollTo({top:0, behavior:"smooth"});
    }
  }

  var ctSheetText = "";
  function ctOpenSheet(title, text){
    ctSheetText = text;
    $("ct-stop").textContent = title;
    $("ct-shtext").textContent = text;
    $("ct-sheet").hidden = false;
    document.body.style.overflow = "hidden";
  }
  function ctCloseSheet(){
    $("ct-sheet").hidden = true;
    if($("viewer").hidden) document.body.style.overflow = "";
  }
  function ctExecCopy(text){
    try {
      var ta = document.createElement("textarea");
      ta.value = text; ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
      var ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch(e){ return false; }
  }
  function ctSelectSheetText(){
    try {
      var r = document.createRange(); r.selectNodeContents($("ct-shtext"));
      var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    } catch(e){}
  }
  var ctToastTimer = null;
  function ctToast(msg){
    var el = $("ct-toast"); if(!el) return;
    el.textContent = msg; el.classList.add("on");
    clearTimeout(ctToastTimer);
    ctToastTimer = setTimeout(function(){ el.classList.remove("on"); }, 2400);
  }

  $("ct-shtext").addEventListener("click", ctSelectSheetText);
  $("ct-shcopy").addEventListener("click", function(){
    var text = ctSheetText || "";
    if(ctExecCopy(text)){ ctToast("복사됨 — 찬양팀 단톡방에 붙여 넣으세요"); return; }
    ctSelectSheetText(); ctToast("상자가 선택되었습니다 — 길게 눌러 복사하세요");
  });
  $("ct-sheet").addEventListener("click", function(e){
    if(e.target.closest("[data-ct-close]")) ctCloseSheet();
  });
  $("ct-seg-jan").addEventListener("click", function(){ CT.seg = "jan"; ctRender(); });
  $("ct-seg-arc").addEventListener("click", function(){ CT.seg = "arc"; ctRender(); });
  $("ct-arcfilter").addEventListener("change", function(){ CT.arcFilter = this.value; ctRenderArc(); });
  $("ct-retry").addEventListener("click", function(){ CONTI = (DATA && DATA.conti) || null; ctLoad(); });
  document.addEventListener("keydown", function(e){ if(e.key === "Escape" && !$("ct-sheet").hidden) ctCloseSheet(); });

  function openExternalOrSheet(url, title){
    if(!url) return;
    try {
      var w = window.open(url, "_blank", "noopener");
      if(w){ try { w.opener = null; } catch(e){} return; }
    } catch(e){}
    ctOpenSheet(title || "링크 주소", url);
  }
  document.addEventListener("click", function(e){
    var u = e.target.closest("[data-open-url]");
    if(u){ e.preventDefault(); openExternalOrSheet(u.getAttribute("data-open-url"), u.getAttribute("data-open-title")); }
  });
  $("conti-view").addEventListener("click", function(e){
    var el;
    if((el = e.target.closest("[data-ct-sun]"))){ CT.sun = el.getAttribute("data-ct-sun"); ctRender(); return; }
    if((el = e.target.closest("[data-ct-jump]"))){ CT.sun = el.getAttribute("data-ct-jump"); ctRender(); window.scrollTo({top:0, behavior:"smooth"}); return; }
    if((el = e.target.closest("[data-ct-gotojan]"))){
      var gs = ctFindSet(el.getAttribute("data-ct-gotojan")); if(gs) CT.sun = gs.date;
      CT.seg = "jan"; ctRender(); window.scrollTo({top:0, behavior:"smooth"}); return;
    }
    if((el = e.target.closest("[data-ct-tip]"))){ ctToggleTip(el); return; }
    if((el = e.target.closest("[data-ct-kakao]"))){ var s1 = ctFindSet(el.getAttribute("data-ct-kakao")); if(s1) ctOpenSheet("찬양팀 카톡 공지", ctKakaoText(s1)); return; }
    if((el = e.target.closest("[data-ct-links]"))){ var s2 = ctFindSet(el.getAttribute("data-ct-links")); if(s2) ctOpenSheet("자료 링크", ctLinkText(s2)); return; }
    if((el = e.target.closest("[data-ct-song]"))){ ctOpenMappedSong(el); return; }
  });
  $("conti-view").addEventListener("change", function(e){
    var el = e.target;
    if(!el.matches || !el.matches("input[data-ct-chk]")) return;
    var setId = el.getAttribute("data-set"), itemId = el.getAttribute("data-item");
    lsSet(ctChkKey(setId, itemId), el.checked ? "1" : "0");
    var row = el.closest(".ct-chkrow"); if(row) row.classList.toggle("on", el.checked);
    ctRefreshProgress(setId);
  });
  $("conti-view").addEventListener("keydown", function(e){
    if(e.key !== "Enter" && e.key !== " ") return;
    var t = e.target.closest("[data-ct-song],[data-ct-jump]");
    if(!t || t.tagName === "BUTTON" || t.tagName === "A") return;
    e.preventDefault(); t.click();
  });

  /* ---------------- 설정·밝기 ---------------- */
  var THM = lsGet("praise.theme") || "auto";
  function applyAppTheme(){
    if(THM === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", THM);
    var b = $("themeBtn");
    if(b) b.textContent = THM === "dark" ? "☾" : (THM === "light" ? "☀" : "◐");
  }
  $("themeBtn").addEventListener("click", function(){
    THM = THM === "auto" ? "light" : (THM === "light" ? "dark" : "auto");
    lsSet("praise.theme", THM); applyAppTheme();
    toast(THM === "auto" ? "기기 설정 따름" : (THM === "light" ? "밝게" : "어둡게"));
  });
  applyAppTheme();

  $("setBtn").addEventListener("click", function(){
    $("setBack").hidden = false;
    $("who").textContent = (window.PRAISE && PRAISE.Auth && PRAISE.Auth.email()) || "—";
    $("appVer").textContent = "찬양 서재 · GitHub Pages 판 · " + (window.__APP_BUILD || "");
  });
  $("setClose").addEventListener("click", function(){ $("setBack").hidden = true; });
  $("setBack").addEventListener("click", function(e){ if(e.target === this) $("setBack").hidden = true; });
  $("signOut").addEventListener("click", function(){
    $("setBack").hidden = true;
    if(window.PRAISE && PRAISE.Auth) PRAISE.Auth.signOut();
  });
  $("swUpdate").addEventListener("click", function(){
    if(!("serviceWorker" in navigator)){ toast("이 브라우저는 지원하지 않습니다"); return; }
    navigator.serviceWorker.getRegistration().then(function(r){
      if(r){ r.update(); toast("새 판을 확인했습니다"); } else toast("등록된 앱이 없습니다");
    }).catch(function(){ toast("확인하지 못했습니다"); });
  });

  /* ---------------- 맨 위로 버튼 ---------------- */
  function updateToTop(){
    var b = $("toTop"), vt = $("viewerTop");
    if (b) {
      var y = window.pageYOffset || document.documentElement.scrollTop || 0;
      b.classList.toggle("show", y > 260 && $("viewer").hidden && $("ct-sheet").hidden);
    }
    if (vt) {
      var sh = $("v-sheet");
      vt.classList.toggle("show", !$("viewer").hidden && !!sh && sh.scrollTop > 260);
    }
  }
  if ($("toTop")) $("toTop").addEventListener("click", function(){ window.scrollTo({ top: 0, behavior: "smooth" }); });
  if ($("viewerTop")) $("viewerTop").addEventListener("click", function(){ var sh = $("v-sheet"); if (sh) sh.scrollTo({ top: 0, behavior: "smooth" }); });
  window.addEventListener("scroll", updateToTop, { passive: true });
  if ($("v-sheet")) $("v-sheet").addEventListener("scroll", updateToTop, { passive: true });
  window.addEventListener("resize", updateToTop);

  /* ---------------- 시작 ---------------- */
  window.__APP_BUILD = "2026-12-21.11";

  function bootApp(){
    paintMeta(); paintCounts(); buildFilters(); setTab("shelf");
    var first = DATA.songs.slice(0, 30).map(itemOf);
    if(first.length){
      renderList(first, false);
      P.total = META.total; P.offset = first.length; P.more = P.total > P.offset;
      $("more").hidden = !P.more;
      $("more-sub").textContent = "남은 " + nf(P.total - P.offset) + "곡";
      paintCount();
    } else {
      fetchList(false);
    }
    updateToTop();
  }

  var booting = false;
  function startApp(){
    if(!window.PRAISE || !PRAISE.Data){ return; }
    booting = true;
    $("list").innerHTML = '<div class="empty"><span class="spin"></span> 찬양 서재를 불러오는 중…</div>';
    PRAISE.Data.load().then(function(d){
      booting = false;
      DATA = d;
      prepData();
      bootApp();
      window.__praiseReady = true;
    }).catch(function(e){
      booting = false;
      if(e && (e.code === "AUTH" || e.code === "ACCOUNT")){
        PRAISE.Auth.expired(startApp, e.code === "ACCOUNT" ? e.message : "");
        return;
      }
      $("list").innerHTML = '<div class="boot-err">찬양 서재를 불러오지 못했습니다.<br>'+esc(e && e.message ? e.message : e)+'<br><button type="button" id="bootRetry">다시 시도</button></div>';
      var b = $("bootRetry"); if(b) b.onclick = startApp;
      $("count").textContent = "불러오지 못했습니다";
    });
  }

  // 진단·검수용 (읽기 전용)
  window.PRAISE_APP = {
    state: function(){
      return { tab:P.tab, q:P.q, cat:P.cat, key:P.key, pace:P.pace, theme:P.theme, total:P.total, offset:P.offset,
        loaded: !!DATA, ready: !!window.__praiseReady, view:!$("viewer").hidden, cur: CUR ? CUR.i : null,
        curKey: CURSC ? CURSC.k : null, curSc: CURSC ? CURSC.id : null, conti: !!CONTI,
        ctSeg:CT.seg, ctSun:CT.sun, favorites:favKeys().length, bag:bagEntries().length,
        favOrder:favOrderRead(), bagOrder:bagEntries().map(function(x){ return x.i; }) };
    },
    query: querySongs,
    song: songDetail,
    open: openSong,
    tab: setTab
  };

  applyAppTheme();
  if(window.PRAISE && PRAISE.Auth) PRAISE.Auth.init(startApp);
})();
