#!/usr/bin/env python3
"""記事（article-*.html）の読みやすさの仕上げ。2026-12-17 作成（四宮さん「ブログをもっといい感じに」）。

build_circulation.py の後に実行する。何度流しても同じ結果になる（目印コメントの間だけ作り直す）。
  python3 scripts/build_circulation.py && python3 scripts/build_article_layout.py

やること（全部HTMLに直接書く＝後から画面が動かない）
  1. 記事の頭を作り直す：分類・日付・読む時間・題・写真を最初の画面に。上のシェアボタンは外す（下にはある）
  2. 最初の見出しの前に目次を入れる（見出し3つ以上の記事）
  3. 「第1位：◯◯」を順位つきの見出しにする
  4. 商品カードの値段を products.json の今の値段にそろえる。売っていないお試しの値段は消す
  5. SET3 に書いた記事に「この3本を比べる」の箱を入れる（動きは assets/js/article-set3.js）
見た目は assets/css/article-read.css。変えたら下の CSS_V を上げる。
"""
from __future__ import annotations
import glob, html, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
from build_circulation import parse_articles, disp_img  # noqa: E402

CSS_V = '20261226a'
CAT = {'REVIEW': 'レビュー', 'RANKING': 'ランキング', 'KNOWLEDGE': '香水の基礎', 'LIFESTYLE': '暮らしと香り',
       'TREND': 'トレンド', 'HOW TO': '使い方', 'TRIVIA': '豆知識'}
# 配信元で消えた写真（404）→ 一覧で使っている写真に替える
DEAD = ('photo-1594035910387-fea4779426e9', 'photo-1595867665659-620d3d84a320')
HS, HE = '<!-- CG-READ-HEAD START -->', '<!-- CG-READ-HEAD END -->'
TS, TE = '<!-- CG-READ-TOC START -->', '<!-- CG-READ-TOC END -->'
# 記事の中の「この3本を比べる」の箱（2026-12-26・まずマルジェラの記事だけ）。
# 記事 → (お試し3本の商品ID, この商品IDのカードの後ろに置く)。ひとことは assets/js/new-sheet.js の PROFILE と同じ文
SET3 = {
    'article-maison-margiela-perfume-ranking-2026.html': ((1, 3, 2), 3),
    'article-margiela-perfume-mens-recommended-guide.html': ((3, 1, 2), 1),
    'article-replica-perfume-all-types-guide.html': ((1, 3, 2), 3),
    'article-margiela-bubble-bath-review-clean-comfort.html': ((1, 3, 2), 1),
    'article-margiela-jazz-club-review-how-scent.html': ((3, 1, 2), 1),
}
SET3_NOTE = {1: '洗いたてのシーツのような、やわらかい清潔感', 3: 'ラム酒とタバコの、甘くて大人っぽい香り',
             2: '青いマンゴーと水辺の、みずみずしい爽やかさ'}
SET3_JS_V = '20261226a'
BS, BE = '<!-- CG-SET3 START -->', '<!-- CG-SET3 END -->'
CARD = r'<div class="product-card-inline">.*?</div>\s*</div>\s*</div>'
CS, CE = '<!-- CG-READ-CSS START -->', '<!-- CG-READ-CSS END -->'


def text(s: str) -> str:
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', '', s))).strip()


def put(t: str, s: str, e: str, block: str, pos: int | None = None) -> str:
    i, j = t.find(s), t.find(e)
    if i >= 0 and j > i:
        return t[:i] + s + block + e + t[j + len(e):]
    assert pos is not None and pos >= 0
    return t[:pos] + s + block + e + '\n' + t[pos:]


def body_range(t: str) -> tuple[int, int]:
    a = t.index('<div class="article-body"')
    b = t.index('</article>', a) if '</article>' in t[a:] else t.index('<!-- CG-AUTO-CIRCULATION START', a)
    c = t.find('share-bar-bottom', a)
    return a, min(b, c) if c > 0 else b


def set3_html(ids: tuple, P: dict, S: dict) -> str:
    li = ''.join(
        f'<li data-id="{i}" data-price="{P[str(i)]["samplePrice"]}"><img src="/{S[str(i)]["img"]}.webp" alt="" width="42" height="56" loading="lazy">'
        f'<span><small>{html.escape(P[str(i)]["brand"])}</small><b>{html.escape(P[str(i)].get("nameJa") or P[str(i)]["name"])}</b><em>{SET3_NOTE[i]}</em></span></li>' for i in ids)
    return (f'<aside class="as3" data-ids="{".".join(map(str, ids))}" hidden><p class="as3-t">迷ったら、この3本を並べて</p>'
            '<p class="as3-s">香りの方向がちがう3本です。並べてつけると、自分の好みが分かりやすくなります。3本目は、比べやすいように別のブランドから選びました。</p>'
            f'<ul>{li}</ul><div class="as3-price"></div>'
            f'<a class="as3-go" href="/?set3={".".join(map(str, ids))}" rel="nofollow">お試し3本をカートに入れる</a>'
            '<p class="as3-n">各1.5mL。カートで1本ずつ変えられます。</p></aside>'
            f'<script src="/assets/js/article-set3.js?v={SET3_JS_V}" defer></script>')


def main() -> None:
    arts = {a['link']: a for a in parse_articles()}
    prods = json.load(open(os.path.join(ROOT, 'products.json'), encoding='utf-8'))
    prods = prods if isinstance(prods, list) else prods['products']
    P = {str(p['id']): p for p in prods}
    S = json.load(open(os.path.join(ROOT, 'data/samples.json'), encoding='utf-8'))['items']
    n = dict(記事=0, 写真を頭へ=0, 目次=0, 順位の見出し=0, 値段の直し=0, お試しの値段を消した=0, **{'3本の箱': 0})

    for path in sorted(glob.glob(os.path.join(ROOT, 'article-*.html'))):
        name = os.path.basename(path)
        t = open(path, encoding='utf-8').read()
        art = arts.get(name)
        n['記事'] += 1

        # --- 4. 商品カードの値段 ---
        def card(m: re.Match) -> str:
            c = m.group(0)
            pm = re.search(r'\?product=(\d+)', c)
            p = P.get(pm.group(1)) if pm else None
            if not p:
                return c
            s = S.get(pm.group(1))
            live = bool(s and not s.get('soldOut') and not s.get('archived') and p.get('samplePrice'))
            o = c
            if p.get('sellPrice'):
                c = re.sub(r'フルボトル\s*¥[\d,]+', 'フルボトル ¥{:,}'.format(p['sellPrice']), c)
            if live:
                c = re.sub(r'(小分け|お試し)\s*¥[\d,]+', r'\1 ¥{:,}'.format(p['samplePrice']), c)
                c = re.sub(r'お試し1\.5mL ¥[\d,]+', 'お試し1.5mL ¥{:,}'.format(p['samplePrice']), c)
            elif re.search(r'\s*/\s*小分け\s*¥[\d,]+', c):
                c = re.sub(r'\s*/\s*小分け\s*¥[\d,]+', '', c)
                n['お試しの値段を消した'] += 1
            c = re.sub(r'class="pci-btn-sample"([^>]*>[^<]*品切れ中)', r'class="pci-btn-sample pci-off"\1', c)
            n['値段の直し'] += c != o
            return c
        t = re.sub(CARD, card, t, flags=re.S)

        # --- 5. 「この3本を比べる」の箱 ---
        if BS in t:
            t = t[:t.index(BS)] + t[t.index(BE) + len(BE):].lstrip('\n')
        if name in SET3:
            ids, after = SET3[name]
            hit = [m for m in re.finditer(CARD, t, re.S) if f'?product={after}"' in m.group(0)]
            assert hit, f'{name}: 商品{after}のカードが無い'
            t = put(t, BS, BE, set3_html(ids, P, S), hit[0].end())
            n['3本の箱'] += 1

        # --- 記事の外（</article>の後ろ）に書かれた本文を中に戻す ---
        m = re.search(r'</article>\s*(<h2>.*?)\s*(?=<style>|<!-- CG-AUTO)', t, re.S)
        if m:
            t = t[:m.start()] + '</article>\n\n' + t[m.end():]
            k = t.index('<div class="article-body"')
            k = t.index('<div class="share-bar share-bar-bottom"', k)
            t = t[:k] + m.group(1) + '\n' + t[k:]
            print('本文を中に戻した:', name)

        # --- 3. 順位の見出し ---
        t, k = re.subn(r'<p>\s*<strong>\s*第\s*(\d+)\s*位\s*[：:]\s*(.*?)</strong>\s*<br\s*/?>',
                       r'<h3 class="ar-rank"><span class="ar-no">\1</span>\2</h3><p>', t, flags=re.S)
        n['順位の見出し'] += k

        # --- 1. 記事の頭 ---
        a, b = body_range(t)
        if HS in t:
            hero = re.search(r'<img class="ar-hero"[^>]*>', t)
            hero_tag = hero.group(0) if hero else ''
            cap = re.search(r'<figcaption>(.*?)</figcaption>', t, re.S)
            cap_html = cap.group(1) if cap else ''
        else:
            body = t[a:b]
            h2 = body.find('<h2')
            pc = body.find('product-card-inline')
            lim = min(x for x in (h2, pc, len(body)) if x >= 0)
            im = re.search(r'(?:<p>\s*|<figure[^>]*>\s*)?<img\b[^>]*>(?:\s*</p>)?', body[:lim])
            hero_tag = cap_html = ''
            src = alt = ''
            if im and '<figure' not in im.group(0):
                src = re.search(r'src="([^"]+)"', im.group(0)).group(1)
                al = re.search(r'alt="([^"]*)"', im.group(0))
                alt = al.group(1) if al else ''
                end = im.end()
                cp = re.match(r'\s*<p[^>]*text-align:\s*center[^>]*>(.*?)</p>', body[end:], re.S)
                if cp and len(text(cp.group(1))) < 90 and '<img' not in cp.group(1) and '<a' not in cp.group(1):
                    cap_html = cp.group(1).strip()
                    end += cp.end()
                t = t[:a + im.start()] + t[a + end:]
                n['写真を頭へ'] += 1
            elif art and '<figure' not in body[:lim]:
                src, alt = disp_img(art['image']), html.escape(art['title'])
            if src:
                if not src.startswith(('http', '/')):
                    src = '/' + src
                webp = re.sub(r'\.(png|jpe?g)$', '.webp', src)
                if src.startswith('/') and os.path.exists(os.path.join(ROOT, webp.lstrip('/'))):
                    src = webp
                hero_tag = f'<img class="ar-hero" src="{src}" alt="{alt}" width="1200" height="800" fetchpriority="high">'
        if art and any(d in hero_tag for d in DEAD):
            hero_tag = re.sub(r'src="[^"]+"', f'src="{disp_img(art["image"])}"', hero_tag)
        title = re.search(r'<h1[^>]*class="article-title"[^>]*>(.*?)</h1>', t, re.S).group(1).strip()
        a, b = body_range(t)
        mins = max(1, round(len(text(re.sub(r'<(script|style).*?</\1>', '', t[a:b], flags=re.S))) / 550))
        cat = CAT.get(art['category'], art['category']) if art else ''
        date = art['date'].replace('-', '.') if art else ''
        old = t[t.index(HS):t.index(HE)] if HS in t else t[t.index('<header class="article-header"'):t.index('<div class="article-body"')]
        up = re.search(r'更新\s*(\d{4}\.\d{2}\.\d{2})', old)
        if up:
            date += f'（更新 {up.group(1)}）'
        meta = ''.join(f'<span>{x}</span>' for x in (cat and f'<b>{cat}</b>', date, f'約{mins}分で読めます') if x)
        head = ('\n<header class="article-header ar-head">\n'
                f'  <div class="ar-meta">{meta}</div>\n'
                f'  <h1 class="article-title">{title}</h1>\n'
                + (f'  <figure class="ar-fig">{hero_tag}' + (f'<figcaption>{cap_html}</figcaption>' if cap_html else '') + '</figure>\n' if hero_tag else '')
                + '</header>\n')
        if HS in t:
            t = put(t, HS, HE, head)
        else:
            i = t.index('<header class="article-header"')
            j = t.index('</header>', i) + len('</header>')
            t = t[:i] + HS + head + HE + t[j:]

        # --- 2. 目次 ---
        if TS in t:
            t = t[:t.index(TS)] + t[t.index(TE) + len(TE):].lstrip('\n')
        a, b = body_range(t)
        body = t[a:b]
        items = []

        def h2id(m: re.Match) -> str:
            attrs, inner = m.group(1), m.group(2)
            attrs = re.sub(r'\s*id="sec-\d+"', '', attrs)
            own = re.search(r'id="([^"]+)"', attrs)
            hid = own.group(1) if own else f'sec-{len(items) + 1}'
            items.append((hid, text(re.sub(r'<span class="sec-en">.*?</span>', '', inner))))
            return f'<h2{attrs}' + ('' if own else f' id="{hid}"') + f'>{inner}</h2>'
        body = re.sub(r'<h2([^>]*)>(.*?)</h2>', h2id, body, flags=re.S)
        t = t[:a] + body + t[b:]
        if len(items) >= 3 and '目次' not in text(body):
            li = ''.join(f'<li><a href="#{i}">{html.escape(re.sub(r"^[0-9０-９]+[.．、]\s*", "", x))}</a></li>' for i, x in items)
            toc = f'<nav class="ar-toc" aria-label="目次"><p>この記事の内容</p><ol>{li}</ol></nav>'
            t = put(t, TS, TE, toc, t.index('<h2', a))
            n['目次'] += 1

        t = put(t, CS, CE, f'<link rel="stylesheet" href="/assets/css/article-read.css?v={CSS_V}">', t.index('</head>'))
        open(path, 'w', encoding='utf-8').write(t)
    print(' / '.join(f'{k} {v}' for k, v in n.items()))


if __name__ == '__main__':
    main()
