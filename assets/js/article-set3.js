/* 記事の中の「この3本を比べる」の箱（2026-12-26）。箱のHTMLは scripts/build_article_layout.py の SET3 が作る。
 * 押すと /?set3=1.3.2 → トップが3本をカートに足してカートを開く（index.html の applySet3FromUrl）。
 * 値段：1本の値段は箱の data-price（products.json）、割引の率と品切れは data/samples.json を読む。
 *       1本でも品切れ・設定が読めない時は箱を出さない（違う値段や買えない物を見せないため）。
 * 計測：article_set3_view（1回）／article_set3_click。カートに入った数は add_to_cart の placement=article_set3 */
(function(){
  var box = document.querySelector('.as3');
  if(!box) return;
  function ga(name){ try { if(typeof gtag === 'function') gtag('event', name, { page: location.pathname, set_ids: box.getAttribute('data-ids') }); } catch(e){} }
  fetch('/data/samples.json', { cache: 'no-cache' }).then(function(r){ return r.ok ? r.json() : null; }).then(function(cfg){
    if(!cfg || !cfg.items) return;
    var rows = Array.prototype.slice.call(box.querySelectorAll('[data-id]'));
    var ok = rows.every(function(x){ var it = cfg.items[x.getAttribute('data-id')]; return it && !it.soldOut; });
    if(!ok) return;
    var tiers = cfg.bundle || [], s = cfg.sale, now = Date.now();
    if(s && s.bundle && now >= Date.parse(s.start) && now < Date.parse(s.end)) tiers = s.bundle;
    var rate = tiers.reduce(function(m, t){ return rows.length >= t.min ? Math.max(m, t.rate) : m; }, 0);
    var full = 0, total = 0;
    rows.forEach(function(x){ var p = +x.getAttribute('data-price'); full += p; total += Math.round(p * (1 - rate)); });
    box.querySelector('.as3-price').innerHTML = (rate ? '<s>¥' + full.toLocaleString() + '</s> ' : '') + '<b>¥' + total.toLocaleString() + '</b>'
      + '<small>' + (rate ? Math.round(rate * 100) + '%引き・' : '') + '送料無料</small>';
    box.hidden = false;
    if('IntersectionObserver' in window){
      var io = new IntersectionObserver(function(es){ if(es[0].isIntersecting){ io.disconnect(); ga('article_set3_view'); } }, { threshold: .5 });
      io.observe(box);
    }
    box.querySelector('.as3-go').addEventListener('click', function(){ ga('article_set3_click'); });
  }).catch(function(){});
})();
