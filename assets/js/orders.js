/* ご注文履歴（orders.html・2026-12-31）。引換券（window.__oh.t）を関数に渡し、返ってきた注文を並べる。
   文字はすべて textContent で入れる（注文の文字をHTMLとして解釈させない） */
(function(){
  var LOGIN = 'https://line-crm-worker.shinomiya-keito.workers.dev/order/history';
  var body = document.getElementById('oh-body'), st = window.__oh || {};
  function el(tag, cls, text){ var e = document.createElement(tag); if(cls) e.className = cls; if(text != null) e.textContent = text; return e; }
  function link(cls, text, href, ext){ var a = el('a', cls, text); a.href = href; if(ext){ a.target = '_blank'; a.rel = 'noopener noreferrer'; } return a; }
  function ga(n, p){ try { gtag('event', n, p || {}); } catch(e){} }
  function yen(n){ return '¥' + Number(n || 0).toLocaleString('ja-JP'); }
  function show(node){ body.textContent = ''; body.appendChild(node); }
  function box(msg, btns, small){
    var b = el('div', 'oh-box'); b.appendChild(el('p', '', msg));
    btns.forEach(function(x, i){ if(i) x.style.marginTop = '10px'; b.appendChild(x); });
    if(small) b.appendChild(el('p', 'oh-small', small));
    show(b);
  }
  function loginBtn(t){ var a = link('oh-btn line', t || 'LINEでログインして見る', LOGIN); a.addEventListener('click', function(){ ga('order_history_login_click'); }); return a; }
  var LOGIN_NOTE = 'ご注文の時にLINEとつながった方のご注文が表示されます。ログインしても、LINEにメッセージが届いたり、友だちの登録が変わったりすることはありません。';

  function jst(sec){ return new Date(sec * 1000 + 9 * 3600000); }
  function dateText(sec){ var d = jst(sec); return d.getUTCFullYear() + '年' + (d.getUTCMonth() + 1) + '月' + d.getUTCDate() + '日'; }
  function yearEnd(){ var d = jst(Date.now() / 1000), y = d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate(); return y >= 20261229 && y <= 20270103; }
  var LABEL = { shipped: '発送済み', preparing: '発送準備中', refunded: '返金済み', ordered: 'ご注文済み' };

  function card(o){
    var c = el('section', 'oh-card'), top = el('div', 'oh-top'), d = el('div', 'oh-date', dateText(o.date));
    d.appendChild(el('b', '', yen(o.total))); top.appendChild(d);
    top.appendChild(el('span', 'oh-st ' + (LABEL[o.status] ? o.status : ''), LABEL[o.status] || 'ご注文済み'));
    c.appendChild(top);
    var ul = el('ul', 'oh-items');
    (o.items || []).forEach(function(i){
      var li = el('li'), t = el('div');
      if(i.img){ var im = el('img'); im.src = i.img; im.alt = ''; im.width = 60; im.height = 60; im.loading = 'lazy'; im.onerror = function(){ im.replaceWith(el('span', 'oh-ph')); }; li.appendChild(im); }
      else li.appendChild(el('span', 'oh-ph'));
      t.appendChild(document.createTextNode(i.brand || '')); t.appendChild(el('b', '', i.title)); t.appendChild(document.createTextNode(i.sub || ''));
      li.appendChild(t); li.appendChild(el('span', 'oh-q', '×' + i.qty)); ul.appendChild(li);
    });
    c.appendChild(ul);
    if(o.freeCase) c.appendChild(el('p', 'oh-note', 'プレゼント：香水ケース（' + o.freeCase + '）1個'));
    if(o.refunded > 0 && o.status !== 'refunded') c.appendChild(el('p', 'oh-note', '一部返金：' + yen(o.refunded)));
    var s = el('div', 'oh-ship');
    if(o.tracking){
      s.appendChild(el('div', '', (o.carrier || '配送') + 'の追跡番号')); s.appendChild(el('div', 'n', o.tracking));
      if(o.trackUrl){ var a = link('oh-btn sub', '配送状況を見る', o.trackUrl, true); a.addEventListener('click', function(){ ga('order_history_track'); }); s.appendChild(a); }
      c.appendChild(s);
    } else if(o.status === 'preparing'){
      s.textContent = yearEnd() ? '12/31〜1/2は発送をお休みします。1/4から順番に発送し、発送したら追跡番号をここに表示します。' : 'ご注文から2営業日以内（土日祝は休み）に発送します。発送したら、追跡番号をここに表示します。';
      c.appendChild(s);
    } else if(o.status === 'ordered'){
      s.textContent = 'このご注文は、追跡番号の記録がありません。発送についてはLINEでお問い合わせください。';
      c.appendChild(s);
    }
    if(o.ro && /^[0-9A-Za-z_.]+$/.test(o.ro)){
      var r = link('oh-btn', '同じものをもう一度カートへ', '/?ro=' + o.ro + '&utm_source=line&utm_medium=order_history&utm_campaign=reorder');
      r.addEventListener('click', function(){ ga('order_history_reorder'); }); c.appendChild(r);
      c.appendChild(el('p', 'oh-note', '今の価格でカートに入ります。すでにカートに商品がある時は、入れ替わります。'));
    }
    return c;
  }

  function load(){
    fetch('/.netlify/functions/order-history', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ t: st.t }), cache: 'no-store' })
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ return { s: r.status, j: j }; }); })
      .then(function(x){
        if(x.s === 401){ try { sessionStorage.removeItem('clg_oh'); } catch(e){} box('安全のため、30分で表示を終了しています。もう一度ログインしてください。', [loginBtn('もう一度LINEでログイン')]); return; }
        if(x.s !== 200 || !Array.isArray(x.j.orders)) throw new Error('bad');
        ga('order_history_view', { orders: x.j.orders.length });
        if(!x.j.orders.length){ box('このLINEにつながっているご注文は見つかりませんでした。', [link('oh-btn', 'お問い合わせ', '/contact.html'), link('oh-btn sub', '香りを見る', '/')], 'ご注文の時にLINEとつながっていないと、ここには表示されません。ご注文の状況は、確認メールをご覧いただくか、お問い合わせください。'); return; }
        var f = document.createDocumentFragment(); x.j.orders.forEach(function(o){ f.appendChild(card(o)); }); show(f);
      })
      .catch(function(){ var b = el('button', 'oh-btn', 'もう一度読み込む'); b.type = 'button'; b.onclick = function(){ box('読み込んでいます…', []); load(); }; box('ただいま読み込めませんでした。少し時間をおいてお試しください。', [b]); });
  }

  if(st.t) load();
  else if(st.e === 'nofriend') box('このLINEアカウントでは、ご注文が見つかりませんでした。', [link('oh-btn', 'お問い合わせ', '/contact.html')], 'COLLEGRANCEのLINEに登録していない方のご注文は、ここには表示されません。');
  else if(st.e === 'cancel') box('ログインが完了しませんでした。', [loginBtn('もう一度LINEでログイン')], LOGIN_NOTE);
  else if(st.e) box('ログインできませんでした。少し時間をおいてお試しください。', [loginBtn('もう一度LINEでログイン')]);
  else box('LINEでログインすると、ご注文の内容と発送の状況が見られます。', [loginBtn()], LOGIN_NOTE);
})();
