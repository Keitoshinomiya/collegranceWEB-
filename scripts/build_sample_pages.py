#!/usr/bin/env python3
"""お試し1.5mLの軽い商品ページ（/sample/<商品ID>.html）を作る。2026-12-06 作成。

目的：Googleショッピング（広告・無料掲載）の行き先。今まではトップ（index.html 約343KB）を読んでから
おすすめの画面を重ねていたので重く、商品データと説明も食い違っていた。

元データ（ここを直してから再実行すれば反映される）:
  products.json            … 香水名・濃度・お試し価格（samplePrice）・ASINなど
  data/samples.json        … サイトで売るお試しの一覧・品切れ（soldOut）・アーカイブ・瓶の写真・ケース料金・まとめ買い割引・セール
  data/gift-set.json       … ケースの色と品切れ
  data/diagnosis-scents.json … 香りの系統・ひとこと・ノート（日本語）・甘さ等の目安
  assets/js/articles.js    … 関連記事（1本）

使い方:  python3 scripts/build_sample_pages.py
出力:    sample/<商品ID>.html（アーカイブした香りは作らず、前に作ったファイルがあれば消す）

表記は netlify/functions/merchant-feed.js の商品データと揃える：
  ・回数は「1回1プッシュで約20〜25回分」
  ・元のブランド名はページに出さない（11/30 四宮さん「ブランド名表示は消しておけ」「商品名は残して！」）。brand は COLLEGRANCE
  ・「正規品」と書かない。並行輸入品・当社が独自に詰め替え・ブランドとは無関係、を書く
  ・「匂い」ではなく「香り」
ページは開いたときに /data/samples.json と /data/gift-set.json を読み直し、品切れ・セールの割引表を最新にする
（再実行を忘れても、品切れの香りをカートに入れられないように）。決済金額はサーバー（create-checkout）が再計算する。
"""
from __future__ import annotations

import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'sample'
SITE = 'https://collegrance.com'
IMG_HOST = 'https://images.collegrance.com/'  # /assets/images/ は Cloudflare へ302転送しているので直接指す
GA4_ID = 'G-6DM95225F6'  # index.html と同じ
EXCLUDE_ARTICLE_FALLBACK = 'article-full-vs-trial.html'  # 2026-12-06 article-trial-perfume を統合


def load(p):
    return json.loads((ROOT / p).read_text(encoding='utf-8'))


def esc(s):
    return html.escape(str(s if s is not None else ''), quote=True)


def articles():
    src = (ROOT / 'assets/js/articles.js').read_text(encoding='utf-8')
    out = []
    for m in re.finditer(r"\{\s*id:\s*'([^']*)'(.*?)\n\s*\}", src, re.S):
        body = m.group(2)
        def g(k):
            mm = re.search(k + r":\s*'((?:[^'\\]|\\.)*)'", body)
            return mm.group(1).replace("\\'", "'") if mm else ''
        out.append({'title': g('title'), 'link': g('link'), 'image': g('image'), 'category': g('category')})
    return out


def pick_article(p, arts):
    """香水名が題に入っている記事を1本。レビュー・どんな香り を優先、ランキング・似た香り は後回し。無ければお試しの選び方の記事"""
    nm, en = p.get('nameJa') or '', (p.get('name') or '').lower()
    best, score = None, -99
    for a in arts:
        t = a['title']
        if not ((nm and nm in t) or (en and en in t.lower())):
            continue
        s = 2
        if 'レビュー' in t or 'どんな香り' in t:
            s += 1
        if 'ランキング' in t or '似' in t:
            s -= 1
        if s > score:
            best, score = a, s
    if best:
        return best
    return next((a for a in arts if a['link'] == EXCLUDE_ARTICLE_FALLBACK), None)


def bundle_steps_html(tiers, free_case_min, case_price):
    if not tiers:
        return ''
    cells = []
    for i, t in enumerate(tiers):
        last = i == len(tiers) - 1
        hi = ' is-hi' if t['min'] == 3 else ''
        gift = ''
        if free_case_min and t['min'] >= free_case_min and (i == 0 or tiers[i - 1]['min'] < free_case_min):
            gift = '<small>＋ケース</small>'
        cells.append('<div class="st%s"><span>%d本%s</span><b>%d%%</b>%s</div>' % (
            hi, t['min'], '〜' if last else '', round(t['rate'] * 100), gift))
    note = ''
    if free_case_min:
        note = '<p class="st-note">%d本以上は、香水ケース（通常＋%s円）も1個プレゼント</p>' % (free_case_min, format(case_price, ','))
    return '<div class="steps">' + ''.join(cells) + '</div>' + note


def rate_at(tiers, n):
    return max([t['rate'] for t in tiers if n >= t['min']] or [0])


METER = [('sweet', '甘さ'), ('fresh', '爽やかさ'), ('deep', '深み'), ('last', '持ち')]


def page(p, cfg, scfg, cases, diag, gift_scent, art):
    pid = str(p['id'])
    nm = p.get('nameJa') or p['name']
    conc = p.get('concentration') or ''
    price = int(p['samplePrice'])
    case_price = int(scfg.get('casePrice') or 300)
    sold = bool(cfg.get('soldOut'))
    img = IMG_HOST + cfg['img']
    url = SITE + '/sample/' + pid + '.html'
    tiers = scfg.get('bundle') or []
    free_min = (scfg.get('freeCase') or {}).get('min')
    r3 = rate_at(tiers, 3)
    title = nm + ' 香水 お試し 1.5mL 小分け アトマイザー' + (' ' + conc if conc else '') + ' | COLLEGRANCE'
    family = (diag or {}).get('family', '')
    line = (diag or {}).get('line', '')
    notes = (diag or {}).get('notes') or []
    scene = (gift_scent or {}).get('scene', '')
    meta_desc = ('お試し香水「%s」1.5mL（1回1プッシュで約20〜25回分）。%s%s全品送料無料。並行輸入品を当社が独自に詰め替えた商品で、元の香水のブランドとは関係ありません。'
                 % (nm, (line + '。') if line else '', ('3本で%d%%引き。' % round(r3 * 100)) if r3 else ''))
    ld = {
        '@context': 'https://schema.org', '@type': 'Product',
        'name': nm + ' お試し香水 1.5mL' + (' ' + conc if conc else ''),
        'image': [img + '.jpg'], 'description': meta_desc, 'sku': 'sample-' + pid,
        'brand': {'@type': 'Brand', 'name': 'COLLEGRANCE'},
        'offers': {'@type': 'Offer', 'url': url, 'priceCurrency': 'JPY', 'price': str(price),
                   'availability': 'https://schema.org/' + ('OutOfStock' if sold else 'InStock'),
                   'itemCondition': 'https://schema.org/NewCondition',
                   'shippingDetails': {'@type': 'OfferShippingDetails',
                                       'shippingRate': {'@type': 'MonetaryAmount', 'value': '0', 'currency': 'JPY'},
                                       'shippingDestination': {'@type': 'DefinedRegion', 'addressCountry': 'JP'}}},
    }
    meters = ''
    if diag:
        meters = '<dl class="meter">' + ''.join(
            '<dt>%s</dt><dd><i style="width:%d%%"></i></dd>' % (lab, int(diag.get(k, 0)) * 20) for k, lab in METER if k in diag) + '</dl>'
    swatches = ''.join(
        '<label class="sw%s"><input type="radio" name="case" value="%s"%s><i style="background:%s"></i><span>%s%s</span></label>' % (
            ' is-out' if c.get('soldOut') else '', esc(c['id']), ' disabled' if c.get('soldOut') else '',
            esc(c.get('hex', '#ccc')), esc(c['name']), '（品切れ）' if c.get('soldOut') else '')
        for c in cases)
    art_html = ''
    if art:
        ai = art['image']
        if ai.endswith('.png') and (ROOT / (ai[:-4] + '.webp')).exists():
            ai = ai[:-4] + '.webp'  # 記事の写真は1.6MB級のPNGがあるので、小さいwebpを使う
        art = dict(art, image=ai)
        aimg = art['image'] if art['image'].startswith('http') else IMG_HOST + art['image'] if art['image'].startswith('assets/images/') else '/' + art['image']
        # 記事の題には元のブランド名が入っているので、ページには出さず香水名だけの文言にする（お試しの選び方の記事は題のまま）
        atext = art['title'] if art['link'] == EXCLUDE_ARTICLE_FALLBACK else '「%s」はどんな香り？ 口コミ・使い方をくわしく読む' % nm
        art_html = ('<section class="sec"><h2>この香りの読みもの</h2><a class="art" href="/%s" data-ga="related_article">'
                    '<img src="%s" alt="" width="64" height="64" loading="lazy" decoding="async"><span><small>JOURNAL</small>%s</span></a></section>'
                    % (esc(art['link']), esc(aimg), esc(atext)))
    boot = {
        'id': p['id'], 'no': cfg.get('no', ''), 'name': nm, 'price': price, 'casePrice': case_price,
        # GA4 の item_id は index.html と同じ商品ID。元のブランド名はページのソースにも出さない
        'gaName': p.get('name') or nm, 'gaBrand': 'COLLEGRANCE',
        'gaCat': (p.get('tags') or [''])[0],
    }
    return '''<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<!-- このファイルは scripts/build_sample_pages.py が作ります。直接直さず、元データを直して再実行してください -->
<script async src="https://www.googletagmanager.com/gtag/js?id={ga}"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){{dataLayer.push(arguments);}}gtag('js',new Date());gtag('config','{ga}');</script>
<script src="/assets/js/tracking.js" defer></script>
<title>{title}</title>
<meta name="description" content="{mdesc}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="product">
<meta property="og:title" content="{ogt}">
<meta property="og:description" content="{mdesc}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{img}.jpg">
<meta property="og:site_name" content="COLLEGRANCE">
<meta name="twitter:card" content="summary">
<link rel="icon" href="/favicon.ico">
<link rel="preload" as="image" href="{img}.webp" type="image/webp">
<script type="application/ld+json">{ld}</script>
<style>
:root{{--bg:#fff;--bg2:#f6f6f4;--ink:#1a1a1a;--sub:#5f5f5c;--mute:#8d8d89;--line:#e6e5e1;--acc:#1a1a1a;--ok:#3a7d44}}
*{{box-sizing:border-box}}
html{{-webkit-text-size-adjust:100%}}
body{{margin:0;background:var(--bg);color:var(--ink);font-family:"Noto Sans JP","Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic",Meiryo,sans-serif;font-size:15px;line-height:1.75}}
a{{color:inherit}}
.hd{{position:sticky;top:0;z-index:10;display:flex;align-items:center;justify-content:space-between;height:52px;padding:0 16px;background:rgba(255,255,255,.96);border-bottom:1px solid var(--line)}}
.logo{{font-size:15px;letter-spacing:.24em;font-weight:500;text-decoration:none}}
.cartlink{{display:flex;align-items:center;gap:6px;font-size:12px;letter-spacing:.06em;text-decoration:none}}
.cartlink b{{min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:var(--ink);color:#fff;font-size:11px;font-weight:500;display:inline-flex;align-items:center;justify-content:center}}
main{{max-width:560px;margin:0 auto;padding:0 16px 40px}}
.hero{{margin:0 -16px;background:var(--bg2);display:flex;justify-content:center;padding:20px 0 12px}}
.hero img{{width:min(62vw,260px);height:auto;aspect-ratio:1/1;object-fit:contain;display:block}}
.fam{{display:inline-block;margin:18px 0 4px;padding:2px 10px;border:1px solid var(--line);border-radius:999px;font-size:12px;color:var(--sub)}}
h1{{font-size:24px;line-height:1.4;margin:4px 0 2px;font-weight:700;letter-spacing:.02em}}
.kind{{font-size:13px;color:var(--sub);margin:0 0 8px}}
.catch{{font-size:15px;margin:8px 0 12px}}
.price{{font-size:26px;font-weight:700;margin:0}}
.price small{{font-size:12px;font-weight:400;color:var(--sub);margin-left:6px}}
.buy{{margin:14px 0 6px;padding:14px;border:1px solid var(--line);border-radius:8px}}
.opt{{display:flex;gap:8px}}
.opt label{{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:46px;border:1px solid var(--line);border-radius:6px;font-size:14px;cursor:pointer;text-align:center;line-height:1.3}}
.opt input{{position:absolute;opacity:0;pointer-events:none}}
.opt small{{font-size:12px;font-weight:400;color:var(--sub)}}
.opt label.on{{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink);font-weight:700}}
.cases{{display:none;margin-top:12px}}
.cases.show{{display:block}}
.cases p{{margin:0 0 8px;font-size:13px;color:var(--sub)}}
.swgrid{{display:grid;grid-template-columns:repeat(4,1fr);gap:8px 4px}}
.sw{{display:flex;flex-direction:column;align-items:center;gap:3px;font-size:11px;cursor:pointer;line-height:1.3;text-align:center}}
.sw input{{position:absolute;opacity:0;pointer-events:none}}
.sw i{{width:34px;height:34px;border-radius:50%;border:1px solid rgba(0,0,0,.15);display:block}}
.sw input:checked+i{{box-shadow:0 0 0 2px #fff,0 0 0 4px var(--ink)}}
.sw input:focus-visible+i{{outline:2px solid #2a78d6;outline-offset:3px}}
.sw.is-out{{opacity:.4;cursor:not-allowed}}
.cta{{display:block;width:100%;margin-top:14px;min-height:54px;border:0;border-radius:6px;background:var(--ink);color:#fff;font:inherit;font-size:16px;font-weight:700;letter-spacing:.04em;cursor:pointer}}
.cta[disabled]{{background:#bdbdb8;cursor:not-allowed}}
.cta-sum{{text-align:center;font-size:13px;color:var(--sub);margin:8px 0 0}}
.soldnote{{display:none;margin:10px 0 0;font-size:13px;color:#a33;text-align:center}}
.is-sold .soldnote{{display:block}}
.err{{min-height:1em;margin:6px 0 0;font-size:13px;color:#a33;text-align:center}}
.trust{{list-style:none;margin:10px 0 0;padding:0;font-size:13px;color:var(--sub)}}
.trust li{{padding-left:18px;position:relative;margin:2px 0}}
.trust li:before{{content:"";position:absolute;left:2px;top:.62em;width:8px;height:4px;border-left:1.5px solid var(--ok);border-bottom:1.5px solid var(--ok);transform:rotate(-45deg)}}
.sec{{margin-top:28px;padding-top:20px;border-top:1px solid var(--line)}}
.sec h2{{font-size:16px;margin:0 0 10px;font-weight:700}}
.steps{{display:flex;gap:4px}}
.st{{flex:1;min-width:0;text-align:center;padding:7px 0 6px;border:1px solid #d6d6d6;border-radius:3px;line-height:1.3}}
.st span{{display:block;font-size:11px;color:var(--sub)}}
.st b{{display:block;font-size:15px}}
.st small{{display:block;font-size:10px;font-weight:700;color:#8a6a1f}}
.st.is-hi{{border-color:var(--ink);background:var(--ink);color:#fff}}
.st.is-hi span{{color:#ddd}}
.st.is-hi small{{color:#f3d98b}}
.st-note,.lead{{font-size:13px;color:var(--sub);margin:8px 0 0}}
.salebar{{display:none;margin:0 0 8px;font-size:13px;font-weight:700;color:#b3302f}}
.scene{{margin:0 0 10px}}
.notes{{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px;padding:0;list-style:none}}
.notes li{{padding:3px 10px;background:var(--bg2);border-radius:999px;font-size:13px}}
.meter{{display:grid;grid-template-columns:5.5em 1fr;gap:6px 10px;align-items:center;margin:0;font-size:13px}}
.meter dt{{color:var(--sub)}}
.meter dd{{margin:0;height:6px;background:var(--bg2);border-radius:3px;overflow:hidden}}
.meter i{{display:block;height:100%;background:var(--ink)}}
.spec{{display:grid;grid-template-columns:6em 1fr;gap:6px 10px;margin:0;font-size:14px}}
.spec dt{{color:var(--sub)}}
.spec dd{{margin:0}}
.fine{{font-size:12px;color:var(--mute);margin:12px 0 0}}
.art{{display:flex;gap:12px;align-items:center;text-decoration:none;padding:4px 0}}
.art img{{width:64px;height:64px;object-fit:cover;border-radius:4px;flex:none;background:var(--bg2)}}
.art span{{font-size:14px;line-height:1.55}}
.art small{{display:block;font-size:11px;color:var(--mute);letter-spacing:.08em}}
.more{{display:block;margin:28px 0 0;padding:14px;border:1px solid var(--ink);border-radius:6px;text-align:center;text-decoration:none;font-size:14px}}
.ft{{max-width:560px;margin:0 auto;padding:20px 16px 40px;border-top:1px solid var(--line);font-size:12px;color:var(--mute);display:flex;flex-wrap:wrap;gap:6px 16px}}
.ft a{{text-decoration:none}}
.toast{{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:var(--ink);color:#fff;padding:10px 18px;border-radius:8px;font-size:13px;display:none;z-index:20}}
</style>
</head>
<body>
<header class="hd"><a class="logo" href="/">COLLEGRANCE</a><a class="cartlink" href="/?cart=1" data-ga="header_cart">カート<b id="cart-count">0</b></a></header>
<main id="pg" class="{soldcls}">
  <div class="hero"><picture><source srcset="{img}.webp" type="image/webp"><img src="{img}.jpg" alt="{nm_e} お試し香水 1.5mL" width="360" height="360" fetchpriority="high"></picture></div>
  {famhtml}
  <h1>{nm_e}</h1>
  <p class="kind">お試し香水 1.5mL{conc_e}・1回1プッシュで約20〜25回分</p>
  {catchhtml}
  <p class="price">&yen;<span id="price">{price_s}</span><small>税込・送料無料</small></p>

  <div class="buy">
    <div class="opt" role="radiogroup" aria-label="ケースの有無">
      <label class="on"><input type="radio" name="withcase" value="0" checked>お試しだけ</label>
      <label><input type="radio" name="withcase" value="1">ケース付き<small>＋&yen;{casep_s}・12色</small></label>
    </div>
    <div class="cases" id="cases"><p>ケースの色を選んでください</p><div class="swgrid">{swatches}</div></div>
    <button type="button" class="cta" id="cta"{disabled}>{ctatext}</button>
    <p class="cta-sum" id="cta-sum">&yen;{price_s}（税込・送料無料）</p>
    <p class="soldnote">ただいま品切れです。入荷までお待ちください。</p>
    <p class="err" id="err" role="status"></p>
    <ul class="trust">
      <li>全品送料無料・ポストに届くネコポス</li>
      <li>並行輸入品を自社の製造所で詰め替え</li>
    </ul>
  </div>

  <section class="sec">
    <h2>まとめて試すほどお得</h2>
    <p class="salebar" id="salebar"></p>
    <div id="steps">{steps}</div>
    <p class="lead" id="lead3">{lead3}</p>
  </section>

  <section class="sec">
    <h2>どんな香り？</h2>
    {scenehtml}
    {noteshtml}
    {meters}
  </section>

  <section class="sec">
    <h2>商品について</h2>
    <dl class="spec">
      <dt>内容</dt><dd>お試し香水 1.5mL（アトマイザー入り）{conc_e}</dd>
      <dt>使える回数</dt><dd>1回1プッシュで約20〜25回分</dd>
      <dt>送料</dt><dd>無料（ネコポス・ポストにお届け）</dd>
      <dt>ケース</dt><dd>＋&yen;{casep_s}で香水ケース付き（12色）</dd>
    </dl>
    <p class="fine">並行輸入品の香水「{nm_e}」を、当社（合同会社ヤシノミ）が自社の製造所で独自に1.5mLへ詰め替えた商品です。元の香水のブランドとは関係ありません。</p>
  </section>

  {art_html}

  <a class="more" href="/#sample" data-ga="more_samples">ほかの香りも見る</a>
</main>
<footer class="ft"><span>&copy; COLLEGRANCE（合同会社ヤシノミ）</span><a href="/tokushoho.html">特定商取引法に基づく表記</a><a href="/privacy.html">プライバシーポリシー</a><a href="/contact.html">お問い合わせ</a></footer>
<div class="toast" id="toast"></div>
<script>
(function(){{
  /* カートは index.html と同じ localStorage「clg_cart_v1」に入れて /?cart=1 へ移動する（index.html の persistCart / restoreCart と同じ形）。
     お試しの行は {{id, qty, s:1}}、ケース付きは {{id, qty, s:1, c:"色ID"}}。価格は表示用で、決済金額はサーバーが再計算する */
  var P = {boot};
  var CART_KEY = 'clg_cart_v1';
  var $ = function(id){{ return document.getElementById(id); }};
  var yen = function(n){{ return n.toLocaleString('ja-JP'); }};
  var sold = {sold_js};
  function ga(name, p){{ try {{ gtag('event', name, p || {{}}); }} catch(e){{}} }}
  function readCart(){{ try {{ var s = JSON.parse(localStorage.getItem(CART_KEY) || 'null'); return (s && Array.isArray(s.items)) ? s.items : []; }} catch(e){{ return []; }} }}
  function badge(){{ $('cart-count').textContent = readCart().reduce(function(n, it){{ return n + (it && it.qty || 0); }}, 0); }}
  function withCase(){{ var r = document.querySelector('input[name=withcase]:checked'); return r && r.value === '1'; }}
  function caseId(){{ var r = document.querySelector('input[name=case]:checked'); return r ? r.value : ''; }}
  function unit(){{ return P.price + (withCase() ? P.casePrice : 0); }}
  function gaItem(){{ var c = withCase(); return {{ item_id: String(P.id), item_name: P.gaName, item_brand: P.gaBrand, item_category: P.gaCat, price: unit(), item_variant: c ? 'sample_case' : 'sample', quantity: 1 }}; }}
  function render(){{
    var c = withCase();
    Array.prototype.forEach.call(document.querySelectorAll('.opt label'), function(l){{ l.classList.toggle('on', l.querySelector('input').checked); }});
    $('cases').classList.toggle('show', c);
    $('cta-sum').textContent = '¥' + yen(unit()) + '（税込・送料無料）' + (c && caseId() ? '・ケース：' + caseName(caseId()) : '');
    $('pg').classList.toggle('is-sold', sold);
    $('cta').disabled = sold;
    $('cta').textContent = sold ? '品切れ中' : (c ? 'ケース付きでカートに入れる' : 'カートに入れる');
  }}
  function caseName(id){{ var i = document.querySelector('input[name=case][value="' + id + '"]'); return i ? i.parentNode.querySelector('span').textContent : ''; }}
  Array.prototype.forEach.call(document.querySelectorAll('input[name=withcase],input[name=case]'), function(i){{ i.addEventListener('change', function(){{ $('err').textContent = ''; render(); }}); }});
  $('cta').addEventListener('click', function(){{
    if(sold) return;
    var c = withCase() ? caseId() : '';
    if(withCase() && !c){{ $('err').textContent = 'ケースの色を選んでください'; $('cases').scrollIntoView({{ block: 'center' }}); return; }}
    var items = readCart();
    var same = items.find(function(it){{ return it && it.s && it.id === P.id && (it.c || '') === c; }});
    if(same){{ same.qty = Math.min((same.qty || 1) + 1, 20); }}
    else {{ items.push(c ? {{ id: P.id, qty: 1, s: 1, c: c }} : {{ id: P.id, qty: 1, s: 1 }}); }}
    try {{ localStorage.setItem(CART_KEY, JSON.stringify({{ items: items, updated_at: Date.now() }})); }}
    catch(e){{ $('err').textContent = 'カートに保存できませんでした。ブラウザの設定（プライベートモード等）をご確認ください。'; return; }}
    ga('add_to_cart', {{ currency: 'JPY', value: unit(), items: [gaItem()], item_variant: c ? 'sample_case' : 'sample', placement: 'sample_page' }});
    var t = $('toast'); t.textContent = 'カートに入れました。カートを開きます…'; t.style.display = 'block';
    setTimeout(function(){{ location.href = '/?cart=1'; }}, 250);
  }});
  Array.prototype.forEach.call(document.querySelectorAll('[data-ga]'), function(a){{ a.addEventListener('click', function(){{ ga('sample_page_click', {{ target: a.getAttribute('data-ga'), product_id: P.id }}); }}); }});
  /* 最新の品切れ・ケース在庫・セールの割引表を読み直す（ページを作り直し忘れても売れない香りを入れないため） */
  function pct(r){{ return Math.round(r * 100) + '%'; }}
  function stepsHtml(t, fmin, cp){{
    return '<div class="steps">' + t.map(function(x, i){{
      var last = i === t.length - 1, gift = fmin && x.min >= fmin && (i === 0 || t[i - 1].min < fmin);
      return '<div class="st' + (x.min === 3 ? ' is-hi' : '') + '"><span>' + x.min + '本' + (last ? '〜' : '') + '</span><b>' + pct(x.rate) + '</b>' + (gift ? '<small>＋ケース</small>' : '') + '</div>';
    }}).join('') + '</div>' + (fmin ? '<p class="st-note">' + fmin + '本以上は、香水ケース（通常＋' + yen(cp) + '円）も1個プレゼント</p>' : '');
  }}
  function rateAt(t, n){{ return t.filter(function(x){{ return n >= x.min; }}).reduce(function(r, x){{ return Math.max(r, x.rate); }}, 0); }}
  fetch('/data/samples.json', {{ cache: 'no-cache' }}).then(function(r){{ return r.ok ? r.json() : null; }}).then(function(cfg){{
    if(!cfg || !cfg.items) return;
    var it = cfg.items[String(P.id)];
    sold = !it || !!it.soldOut || !!it.archived;
    var t = cfg.bundle || [], fc = cfg.freeCase, sl = cfg.sale, now = Date.now();
    if(sl && sl.bundle && now >= Date.parse(sl.start) && now < Date.parse(sl.end)){{
      t = sl.bundle; if(sl.freeCase) fc = sl.freeCase;
      $('salebar').textContent = (sl.name || 'セール') + '（' + (sl.label || '') + '）の割引中';
      $('salebar').style.display = 'block';
    }}
    if(t.length){{
      $('steps').innerHTML = stepsHtml(t, fc && fc.min, cfg.casePrice || P.casePrice);
      var r3 = rateAt(t, 3);
      $('lead3').textContent = r3 ? '3本まとめると' + pct(r3) + '引き。ほかの香りと組み合わせて、カートの本数で割引が決まります。' : '';
    }}
    render();
  }}).catch(function(){{}});
  fetch('/data/gift-set.json', {{ cache: 'no-cache' }}).then(function(r){{ return r.ok ? r.json() : null; }}).then(function(g){{
    if(!g || !g.cases) return;
    g.cases.forEach(function(k){{
      var i = document.querySelector('input[name=case][value="' + k.id + '"]'); if(!i) return;
      i.disabled = !!k.soldOut; i.parentNode.classList.toggle('is-out', !!k.soldOut);
      if(k.soldOut && i.checked) i.checked = false;
    }});
    render();
  }}).catch(function(){{}});
  badge(); render();
  window.addEventListener('pageshow', badge);
  ga('view_item', {{ currency: 'JPY', value: P.price, items: [{{ item_id: String(P.id), item_name: P.gaName, item_brand: P.gaBrand, item_category: P.gaCat, price: P.price, item_variant: 'sample', quantity: 1 }}], placement: 'sample_page' }});
}})();
</script>
</body>
</html>
'''.format(
        ga=GA4_ID, title=esc(title), mdesc=esc(meta_desc), url=esc(url), ogt=esc(nm + ' お試し香水 1.5mL | COLLEGRANCE'),
        img=esc(img), ld=json.dumps(ld, ensure_ascii=False).replace('</', '<\\/'),
        soldcls='is-sold' if sold else '', nm_e=esc(nm), conc_e=esc('・' + conc if conc else ''),
        famhtml=('<span class="fam">%s</span>' % esc(family)) if family else '',
        catchhtml=('<p class="catch">%s</p>' % esc(line)) if line else '',
        price_s=format(price, ','), casep_s=format(case_price, ','), swatches=swatches,
        disabled=' disabled' if sold else '', ctatext='品切れ中' if sold else 'カートに入れる',
        steps=bundle_steps_html(tiers, free_min, case_price),
        lead3=('3本まとめると%d%%引き。ほかの香りと組み合わせて、カートの本数で割引が決まります。' % round(r3 * 100)) if r3 else '',
        scenehtml=('<p class="scene">%s</p>' % esc(scene)) if scene else '',
        noteshtml=('<ul class="notes">' + ''.join('<li>%s</li>' % esc(n) for n in notes) + '</ul>') if notes else '',
        meters=meters, art_html=art_html,
        boot=json.dumps(boot, ensure_ascii=False).replace('</', '<\\/'), sold_js='true' if sold else 'false',
    )


def main():
    products = {str(p['id']): p for p in load('products.json')}
    scfg = load('data/samples.json')
    cases = load('data/gift-set.json').get('cases') or []
    gift_scents = {s['no']: s for s in (load('data/gift-set.json').get('scents') or [])}
    diag = load('data/diagnosis-scents.json').get('scents') or {}
    arts = articles()
    OUT.mkdir(exist_ok=True)
    made, removed = [], []
    for sid, cfg in (scfg.get('items') or {}).items():
        p = products.get(str(sid))
        f = OUT / (str(sid) + '.html')
        if not p or not cfg or not cfg.get('img') or cfg.get('archived') or not p.get('samplePrice'):
            if f.exists():
                f.unlink()
                removed.append(f.name)
            continue
        f.write_text(page(p, cfg, scfg, cases, diag.get(str(sid)), gift_scents.get(cfg.get('no')), pick_article(p, arts)), encoding='utf-8')
        made.append((f.name, p.get('nameJa'), p['samplePrice'], '品切れ' if cfg.get('soldOut') else ''))
    for m in made:
        print('作成', *m)
    for r in removed:
        print('削除', r)
    print('合計 %d ページ → %s' % (len(made), OUT))


if __name__ == '__main__':
    main()
