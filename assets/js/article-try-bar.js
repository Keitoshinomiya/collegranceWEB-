/* 記事の下に出す「この記事の香りを1.5mLで試す」バー（2026-12-15）
 * なぜ：記事から入った人（月約3,000件）がほぼ買っていない。記事の購入ボタンが本文の途中にしかなく、
 *       読み終えた時に手元にボタンが無かった。
 * 何をする：記事に出てくる商品カード（.product-card-inline の /?product=N）から、今サイトで売っている
 *       お試しだけを拾って最大3つ並べる。押すとトップの商品画面が開く。拾えない記事は「お試しを見る」。
 * いつ出る：本文の最初の商品カードを過ぎたら（無ければ25%読んだら）。フッターが見えたら隠す。×で閉じたらその回は出さない。
 * 計測：article_bar_view（1回）／article_bar_click（product_id・pos）／article_bar_close
 * 価格は出さない（記事のカードの価格は古いことがあるため）。割引の率は data/samples.json を読む。 */
/* LINEの配信から記事へ直接来た人の友だち番号を覚える（トップの ?lfid= 取り込みと同じ置き場所・2026-12-15） */
(function(){
  try {
    var f = new URLSearchParams(location.search).get('lfid');
    if(f && /^[a-zA-Z0-9-]{6,64}$/.test(f)) localStorage.setItem('clg_line_friend_id', f);
  } catch(e){}
})();
(function(){
  if(!document.querySelector('.article-body')) return;
  var KEY = 'clg_artbar_closed';
  try { if(sessionStorage.getItem(KEY) === '1') return; } catch(e){}

  function ga(name, p){ try { if(typeof gtag === 'function') gtag('event', name, p || {}); } catch(e){} }
  var page = location.pathname;

  /* 記事の商品カードから香りを拾う（記事に出てくる順・重複なし） */
  var found = [], seen = {};
  document.querySelectorAll('.article-body .product-card-inline').forEach(function(card){
    var a = card.querySelector('a[href*="?product="]');
    if(!a) return;
    var m = (a.getAttribute('href') || '').match(/[?&]product=(\d+)/);
    if(!m || seen[m[1]]) return;
    var nm = card.querySelector('.pci-name');
    seen[m[1]] = 1;
    found.push({ id: m[1], name: nm ? nm.textContent.trim() : '', card: card });
  });

  function rateText(cfg){
    try {
      var tiers = cfg.bundle || [];
      var s = cfg.sale, now = Date.now();
      if(s && s.bundle && now >= Date.parse(s.start) && now < Date.parse(s.end)) tiers = s.bundle;
      var max = 0, two = null;
      tiers.forEach(function(t){ if(t.rate > max) max = t.rate; if(t.min === 2) two = t.rate; });
      if(!max) return '';
      return (two ? '2本で' + Math.round(two * 100) + '%・' : '') + '最大' + Math.round(max * 100) + '%引き';
    } catch(e){ return ''; }
  }

  function css(){
    var st = document.createElement('style');
    st.textContent =
      '.atb{position:fixed;left:0;right:0;bottom:0;z-index:95;background:#fff;border-top:1px solid #e8e8e8;box-shadow:0 -6px 24px rgba(0,0,0,.08);'
      + 'padding:10px max(14px,env(safe-area-inset-right,0px)) calc(10px + env(safe-area-inset-bottom,0px)) max(14px,env(safe-area-inset-left,0px));'
      + 'transform:translateY(110%);transition:transform .35s ease;font-family:var(--brand-font,"Noto Sans JP",sans-serif)}'
      + '.atb.on{transform:none}'
      + '.atb-in{max-width:760px;margin:0 auto;display:flex;flex-direction:column;gap:8px}'
      + '.atb-hd{display:flex;align-items:baseline;gap:8px;padding-right:30px;white-space:nowrap;overflow:hidden}'
      + '.atb-t{font-size:14px;font-weight:700;color:#1a1a1a;letter-spacing:.02em}'
      + '.atb-t{flex-shrink:0}.atb-s{font-size:12px;color:#8a6d1f;white-space:nowrap;min-width:0;overflow:hidden;text-overflow:ellipsis}'
      + '.atb-row{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}'
      + '.atb-row::-webkit-scrollbar{display:none}'
      + '.atb-b{flex:1 0 auto;min-width:0;max-width:62%;display:flex;align-items:center;justify-content:center;gap:4px;min-height:44px;padding:0 14px;border-radius:8px;'
      + 'background:#1a1a1a;color:#fff;text-decoration:none;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}'
      + '.atb-b.sub{background:#fff;color:#1a1a1a;border:1px solid #1a1a1a}'
      + '.atb-x{position:absolute;top:6px;right:max(8px,env(safe-area-inset-right,0px));width:32px;height:32px;border:0;background:none;color:#999;font-size:20px;line-height:1;cursor:pointer}'
      /* バーが出ている間は「試」の丸ボタンを隠し、LINEの丸ボタンをバーの上へ */
      + 'body.atb-shown .sample-fab{display:none!important}'
      + 'body.atb-shown .fab-container{bottom:calc(var(--atb-h,110px) + 14px)!important;transition:bottom .35s ease}'
      + '@media(min-width:768px){.atb-b{flex:0 1 auto;max-width:none}}';
    document.head.appendChild(st);
  }

  function build(cfg){
    var items = cfg && cfg.items ? cfg.items : null;
    var list = found.filter(function(f){
      if(!items) return true;               /* 設定が読めない時は記事のカードを信じる */
      var it = items[f.id];
      return it && !it.soldOut;
    }).slice(0, 3);

    css();
    var bar = document.createElement('div');
    bar.className = 'atb';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'この記事の香りをお試し');
    var rt = rateText(cfg || {});
    var html = '<div class="atb-in"><div class="atb-hd"><span class="atb-t">'
      + (list.length ? 'この記事の香りをお試し' : '1.5mLのお試しから')
      + '</span>' + (rt ? '<span class="atb-s">' + rt + '</span>' : '') + '</div><div class="atb-row">';
    if(list.length){
      list.forEach(function(f, i){
        html += '<a class="atb-b' + (i ? ' sub' : '') + '" href="/?product=' + f.id + '" data-pid="' + f.id + '" data-pos="' + (i + 1) + '">'
          + (f.name || 'お試しを見る').replace(/[<>&"]/g, '') + '</a>';
      });
    } else {
      html += '<a class="atb-b" href="/#nt-bundle" data-pid="" data-pos="1">お試しサイズを見る</a>';
    }
    html += '</div></div><button type="button" class="atb-x" aria-label="閉じる">×</button>';
    bar.innerHTML = html;
    document.body.appendChild(bar);

    bar.querySelectorAll('.atb-b').forEach(function(a){
      a.addEventListener('click', function(){
        ga('article_bar_click', { product_id: a.getAttribute('data-pid') || 'bundle', pos: +a.getAttribute('data-pos'), page: page, items: list.length });
      });
    });
    bar.querySelector('.atb-x').addEventListener('click', function(){
      try { sessionStorage.setItem(KEY, '1'); } catch(e){}
      ga('article_bar_close', { page: page });
      hide(); closed = true;
      setTimeout(function(){ bar.remove(); }, 400);
    });

    var closed = false, viewed = false, footerSeen = false;
    function setH(){ document.documentElement.style.setProperty('--atb-h', bar.offsetHeight + 'px'); }
    function show(){
      if(closed || bar.classList.contains('on')) return;
      setH(); bar.classList.add('on'); document.body.classList.add('atb-shown');
      if(!viewed){ viewed = true; ga('article_bar_view', { page: page, items: list.length }); }
    }
    function hide(){ bar.classList.remove('on'); document.body.classList.remove('atb-shown'); }

    var first = found.length ? found[0].card : null;
    function check(){
      if(closed) return;
      var past = first ? first.getBoundingClientRect().bottom < innerHeight * 0.6
                       : (scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)) > 0.25;
      if(past && !footerSeen) show(); else hide();
    }
    var ft = document.querySelector('footer');
    if(ft && 'IntersectionObserver' in window){
      new IntersectionObserver(function(es){ footerSeen = es[0].isIntersecting; check(); }).observe(ft);
    }
    var tick = false;
    addEventListener('scroll', function(){ if(tick) return; tick = true; requestAnimationFrame(function(){ tick = false; check(); }); }, { passive: true });
    addEventListener('resize', function(){ if(bar.classList.contains('on')) setH(); });
    check();
  }

  function start(){
    fetch('/data/samples.json', { cache: 'force-cache' })
      .then(function(r){ return r.ok ? r.json() : null; })
      .catch(function(){ return null; })
      .then(build);
  }
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
