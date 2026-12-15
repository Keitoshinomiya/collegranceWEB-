const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
// ギフトセット定義（data/gift-set.json）。読めなくても通常商品の決済は止めない（ギフトセット行だけ400）
let giftSetLib = null;
try { giftSetLib = require('../lib/gift-set'); } catch (e) { console.error('[giftset] lib load failed:', e.message); }
const isGiftSetItem = (item) => !!item && (String(item.productId) === '9001' || (item.giftSet && typeof item.giftSet === 'object'));

// === メッセージカードの印字できない文字を除く（2026-10-07） ===
// gift-set.html の cleanCardText と同じ規則。絵文字（Extended_Pictographic）・異体字セレクタ・ZWJ・肌色修飾子・国旗・タグ・
// 制御文字・外字（私用領域）を消す。日本語・英数・全角記号と改行は残す。JIS の文字表にもある ©®™♥☀☎ などは文字として残す。
const KEEP_PICT = new Set('\u00A9\u00AE\u2122\u203C\u2049\u2194\u2196\u2197\u2198\u2199\u25B6\u25C0\u2600\u2601\u2602\u2603\u260E\u2640\u2642\u2660\u2663\u2665\u2666\u2668\u2934\u2935\u303D');
function stripUnprintable(s) {
  return String(s == null ? '' : s)
    .replace(/\r\n?/g, '\n')
    .replace(/\p{Extended_Pictographic}/gu, (c) => (KEEP_PICT.has(c) ? c : ''))
    .replace(/[\u{1F1E6}-\u{1F1FF}\u{1F3FB}-\u{1F3FF}\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}\u{F0000}-\u{10FFFF}]/gu, '')
    .replace(/[\uD800-\uDFFF]/gu, '')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u206F\u20E3\uE000-\uF8FF\uFE00-\uFE0F\uFEFF\uFFF0-\uFFFF]/g, '');
}

// === 価格はサーバー側で決める（2026-10-07） ===
// 従来は price_data.unit_amount にクライアントの price をそのまま使っていた（改ざんで1円決済が作れた）。
// ・ギフトセット … data/gift-set.json の価格表で再計算（香りNo・ケース色はホワイトリスト検証）
// ・通常商品   … products.json の sellPrice を使う（関数と同じデプロイで同梱される＝ページと同じ版）
// products.json が読めない時だけは、全決済を止めないためにクライアント値で通す（ログに残す）。
let PRODUCT_BY_ID = null;
try {
  const list = require('../../products.json');
  PRODUCT_BY_ID = new Map(list.map((p) => [String(p.id), p]));
} catch (e) {
  console.error('[price] products.json load failed — falling back to client prices:', e.message);
}

// 小分け1.5mL（2026-11-15）。data/samples.json に載っている香りだけ。価格は products.json の samplePrice
let SAMPLES = null;
try { SAMPLES = require('../../data/samples.json'); } catch (e) { console.error('[sample] samples.json load failed:', e.message); }
// 期間限定セール（2026-11-24）。sale の start〜end（endは含まない）の間だけ bundle と freeCase を置き換える。画面（index.html の applySampleSale）と同じ判定
function sampleTerms() {
  const base = { bundle: (SAMPLES && SAMPLES.bundle) || [], freeCase: (SAMPLES && SAMPLES.freeCase) || null, sale: null };
  const sl = SAMPLES && SAMPLES.sale;
  const now = Date.now();
  if (sl && sl.bundle && now >= Date.parse(sl.start) && now < Date.parse(sl.end)) {
    return { bundle: sl.bundle, freeCase: sl.freeCase || base.freeCase, sale: sl };
  }
  return base;
}
const isSampleItem = (item) => !!item && item.variant === 'sample';

/** index.html の doCheckout() と同じ組み立てで商品名を作る（伝票の品名もここから作られる） */
function productDisplayName(p) {
  return (p.brand ? p.brand + ' - ' : '') + p.name + (p.nameJa ? ' (' + p.nameJa + ')' : '') + (p.tester ? '【テスター品】' : '');
}

// 2026-05-13: 送料を全商品価格に内包したため、Stripe側送料は常に¥0
const FREE_SHIP_THRESHOLD = 0;
const SHIPPING_AMOUNT = 0;
const GIFT_WRAP_AMOUNT = 300;

// === クーポンはフルボトルだけのご注文に使える（2026-11-16） ===
// 抽選の2枚目（¥500/¥750 OFF・最低額なし）が、ギフトセット（2,980円）や今後の小分け（850円〜）にも効いて赤字になる穴があった。
// 2等の当選通知は以前から「フルボトル購入時に使えるクーポン」と案内しているので、それに揃える。
// ・カートがフルボトルだけ（ギフトラッピングは可）の時だけクーポンを適用する。決済画面のクーポン入力欄も、その時だけ出す
// ・それ以外のカートでは、クーポンは適用せずに決済へ進める（売上は止めない。カート画面で先に案内する）
// ・この日時より前に発行されたクーポンは、案内した時の条件（どのお買い物でも）のまま使える＝有効期限（最長7日）までの経過措置
const COUPON_FULLBOTTLE_ONLY_SINCE = Math.floor(Date.parse('2026-11-16T00:00:00+09:00') / 1000);
const SITE_URL = 'https://collegrance.com';
const ALLOWED_ORIGINS = ['https://collegrance.com', 'https://www.collegrance.com'];

// 簡易インメモリレート制限（Netlify Functionsは関数インスタンスごとに保持される）
// 同一IP+UAから60秒以内に30回まで（キャリア回線は多数の端末が同一IPを共有するため、IP単独・3回では正規ユーザーを弾く）
const rateLimitStore = new Map();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 30;

function getClientIp(event) {
  const xff = event.headers['x-forwarded-for'] || event.headers['X-Forwarded-For'];
  if (xff) return xff.split(',')[0].trim();
  return event.headers['client-ip'] || 'unknown';
}

function checkRateLimit(ip) {
  const now = Date.now();
  const record = rateLimitStore.get(ip) || { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };

  // 古いレコードを掃除（メモリリーク防止）
  if (rateLimitStore.size > 1000) {
    for (const [key, val] of rateLimitStore.entries()) {
      if (val.resetAt < now) rateLimitStore.delete(key);
    }
  }

  if (record.resetAt < now) {
    record.count = 0;
    record.resetAt = now + RATE_LIMIT_WINDOW_MS;
  }

  record.count += 1;
  rateLimitStore.set(ip, record);

  return record.count <= RATE_LIMIT_MAX;
}

exports.handler = async (event) => {
  // Only allow POST
  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, body: JSON.stringify({ error: 'Method Not Allowed' }) };
  }

  // === Bot対策1: Origin/Refererチェック ===
  const origin = event.headers.origin || event.headers.Origin || '';
  const referer = event.headers.referer || event.headers.Referer || '';
  const isAllowedOrigin = ALLOWED_ORIGINS.some(o =>
    origin === o || referer.startsWith(o + '/') || referer === o
  );
  if (!isAllowedOrigin) {
    console.warn('[BLOCKED] Invalid origin:', { origin, referer, ip: getClientIp(event) });
    return { statusCode: 403, body: JSON.stringify({ error: 'Forbidden' }) };
  }

  // === Bot対策2: User-Agentチェック（明らかなBotを弾く）===
  const ua = (event.headers['user-agent'] || event.headers['User-Agent'] || '').toLowerCase();
  if (!ua || /bot|crawler|spider|scrape|curl|wget|python-requests|postman|httpie/.test(ua)) {
    console.warn('[BLOCKED] Suspicious UA:', { ua, ip: getClientIp(event) });
    return { statusCode: 403, body: JSON.stringify({ error: 'Forbidden' }) };
  }

  // === Bot対策3: レート制限 ===
  const ip = getClientIp(event);
  const rateKey = ip + '|' + String(event.headers['user-agent'] || '').slice(0, 80);
  if (!checkRateLimit(rateKey)) {
    console.warn('[BLOCKED] Rate limit exceeded:', { ip });
    return { statusCode: 429, body: JSON.stringify({ error: '短時間にアクセスが集中しています。1分ほど待ってからもう一度お試しください。' }) };
  }

  try {
    const body = JSON.parse(event.body);
    const { items, giftWrap, metadata, couponCode } = body;

    // === Bot対策4: metadata必須化（フロントエンドからのリクエストには必ず付く）===
    if (!metadata || typeof metadata !== 'object' || !('channel' in metadata)) {
      console.warn('[BLOCKED] Missing metadata:', { ip, ua });
      return { statusCode: 400, body: JSON.stringify({ error: 'Invalid request' }) };
    }

    if (!items || !items.length) {
      return { statusCode: 400, body: JSON.stringify({ error: 'カートが空です' }) };
    }

    // === Bot対策5: items構造の妥当性チェック ===
    for (const item of items) {
      if (!item.name || typeof item.price !== 'number' || item.price <= 0 || item.price > 100000) {
        console.warn('[BLOCKED] Invalid item:', { item, ip });
        return { statusCode: 400, body: JSON.stringify({ error: 'Invalid item data' }) };
      }
      if (!item.quantity || item.quantity < 1 || item.quantity > 20) {
        return { statusCode: 400, body: JSON.stringify({ error: 'Invalid quantity' }) };
      }
    }
    if (items.length > 20) {
      return { statusCode: 400, body: JSON.stringify({ error: 'Too many items' }) };
    }

    // === 価格・商品名をサーバー側で確定 ===
    const giftSetRows = []; // session metadata の gs1, gs2… 用
    const resolved = [];
    for (const item of items) {
      if (isGiftSetItem(item)) {
        const gs = giftSetLib ? giftSetLib.resolveGiftSet(item.giftSet) : { ok: false, error: 'ギフトセットは現在お取り扱いできません。時間をおいてお試しください' };
        if (!gs.ok) {
          console.warn('[giftset] rejected:', { giftSet: item.giftSet, error: gs.error, ip });
          return { statusCode: 400, body: JSON.stringify({ error: gs.error }) };
        }
        if (item.price !== gs.unitAmount) {
          console.warn('[price] giftset client price mismatch:', { client: item.price, server: gs.unitAmount, key: gs.key });
        }
        // 同じ組み合わせが別行で来たらまとめる
        const same = resolved.find((r) => r.key === gs.key);
        if (same) { same.quantity += item.quantity; continue; }
        resolved.push({
          key: gs.key,
          name: gs.name,
          unitAmount: gs.unitAmount,
          quantity: item.quantity,
          image: giftSetLib.CONFIG.image,
          productMeta: {
            collegrance_product_id: String(giftSetLib.PRODUCT_ID),
            gift_scents: gs.scents.map((s) => s.no).join(','),
            gift_case: gs.kase.id,
          },
          giftSet: gs,
          kind: 'giftset',
        });
        continue;
      }

      if (isSampleItem(item)) {
        const p = PRODUCT_BY_ID ? PRODUCT_BY_ID.get(String(item.productId)) : null;
        const cfg = SAMPLES && SAMPLES.items ? SAMPLES.items[String(item.productId)] : null;
        if (!p || !cfg || typeof p.samplePrice !== 'number' || p.samplePrice <= 0) {
          console.warn('[sample] unknown sample:', { productId: item.productId, ip });
          return { statusCode: 400, body: JSON.stringify({ error: 'お取り扱いのない商品が含まれています。ページを再読み込みしてカートをご確認ください' }) };
        }
        if (cfg.soldOut) {
          return { statusCode: 400, body: JSON.stringify({ error: `「${p.nameJa || p.name}」のお試しは品切れになりました。カートから外してお進みください` }) };
        }
        // ケース付き（色はギフトセットと同じ12色・品切れも同じ設定を見る）
        let kase = null;
        if (item.case != null && item.case !== '') {
          kase = giftSetLib ? giftSetLib.CASE_BY_ID[String(item.case)] : null;
          if (!kase) return { statusCode: 400, body: JSON.stringify({ error: 'ケースの色が不正です。選び直してください' }) };
          if (kase.soldOut) return { statusCode: 400, body: JSON.stringify({ error: `ケース（${kase.name}）は品切れ中です。別の色をお選びください` }) };
        }
        const unit = p.samplePrice + (kase ? (SAMPLES.casePrice || 300) : 0);
        if (item.price !== unit) {
          console.warn('[price] sample client price mismatch:', { productId: item.productId, client: item.price, server: unit });
        }
        const key = `smp:${p.id}${kase ? ':' + kase.id : ''}`;
        const same = resolved.find((r) => r.key === key);
        if (same) { same.quantity += item.quantity; continue; }
        resolved.push({
          key,
          // フルボトルの「テスター品」表記は小分けには付けない
          name: `${(p.brand ? p.brand + ' - ' : '') + p.name + (p.nameJa ? ' (' + p.nameJa + ')' : '')}【お試し${SAMPLES.size || '1.5ml'}${kase ? '・ケース:' + kase.name : ''}】`,
          unitAmount: unit,
          quantity: item.quantity,
          image: cfg.img ? cfg.img + '.jpg' : (p.img || ''),
          productMeta: { collegrance_product_id: String(p.id), variant: 'sample', clg_no: String(cfg.no || ''), ...(kase ? { case: kase.id } : {}) },
          kind: 'sample',
          sampleNo: String(cfg.no || '') + (kase ? '-' + kase.id : ''),
        });
        continue;
      }

      let name = item.name;
      let unitAmount = item.price;
      let image = item.image || '';
      if (PRODUCT_BY_ID) {
        const p = PRODUCT_BY_ID.get(String(item.productId));
        if (!p || typeof p.sellPrice !== 'number' || p.sellPrice <= 0) {
          console.warn('[price] unknown product:', { productId: item.productId, ip });
          return { statusCode: 400, body: JSON.stringify({ error: 'お取り扱いのない商品が含まれています。ページを再読み込みしてカートをご確認ください' }) };
        }
        if (p.inStock === false || p.fullbottleOff) { /* fullbottleOff＝お試しだけ売る香り（2026-12-15） */
          return { statusCode: 400, body: JSON.stringify({ error: `「${p.nameJa || p.name}」は在庫切れになりました。カートから外してお進みください` }) };
        }
        if (item.price !== p.sellPrice) {
          console.warn('[price] client price mismatch:', { productId: item.productId, client: item.price, server: p.sellPrice });
        }
        unitAmount = p.sellPrice;
        name = productDisplayName(p);
        image = p.img || image;
      }
      resolved.push({
        name,
        unitAmount,
        quantity: item.quantity,
        image,
        productMeta: { collegrance_product_id: String(item.productId) },
        kind: 'fullbottle',
      });
    }

    for (const r of resolved) {
      if (r.giftSet) giftSetRows.push(r.giftSet.metaValue + (r.quantity > 1 ? `|x${r.quantity}` : ''));
    }
    const hasGiftSet = giftSetRows.length > 0;
    // 小分けの内訳（smp=030x2,018x1）。発送の分け方・LINEの購入タグ・集計に使う
    const sampleRows = resolved.filter((r) => r.kind === 'sample');
    const sampleCount = sampleRows.reduce((n, r) => n + r.quantity, 0);
    // まとめ買い割引（お試しの合計本数で率が決まる。お試しの行だけ・1本ずつ四捨五入＝カートの表示と同じ計算）
    const terms = sampleTerms();
    const bundleRate = (terms.bundle || [])
      .filter((t) => sampleCount >= t.min).reduce((r, t) => Math.max(r, t.rate), 0);
    let bundleDiscount = 0;
    if (bundleRate > 0) {
      const pct = Math.round(bundleRate * 100);
      for (const r of sampleRows) {
        const discounted = Math.round(r.unitAmount * (1 - bundleRate));
        bundleDiscount += (r.unitAmount - discounted) * r.quantity;
        r.unitAmount = discounted;
        r.name += terms.sale ? `（${terms.sale.name}${pct}%引き）` : `（まとめ買い${pct}%引き）`;
      }
    }
    // お試しが freeCase.min 本以上なら、香水ケースを1個プレゼント（2026-11-19）。色はお客さまがカートで選ぶ。
    // 選んだ色が不正・品切れの時は、品切れでない最初の色にする（決済は止めない）。値段は付けない＝session metadata の free_case に色を入れる
    let freeCase = null;
    const freeCaseMin = terms.freeCase && terms.freeCase.min;
    if (freeCaseMin && sampleCount >= freeCaseMin && giftSetLib && giftSetLib.CASE_BY_ID) {
      const want = body.freeCase != null ? String(body.freeCase) : '';
      const picked = want ? giftSetLib.CASE_BY_ID[want] : null;
      freeCase = (picked && !picked.soldOut) ? picked : (Object.values(giftSetLib.CASE_BY_ID).find((k) => !k.soldOut) || null);
    }
    // クーポンを使えるカートか（フルボトルだけ）。ギフトラッピングは line_items 側で足すので resolved には入らない
    const couponEligibleCart = resolved.length > 0 && resolved.every((r) => r.kind === 'fullbottle');
    // フルボトルとお試し・ギフトが混ざったカートは、クーポンをフルボトルの分だけに効かせる（2026-11-17 四宮さん指示）
    const fullbottleSubtotal = resolved.filter((r) => r.kind === 'fullbottle').reduce((s, r) => s + r.unitAmount * r.quantity, 0);

    // Build line_items from cart
    const line_items = resolved.map((item) => {
      const images = [];
      if (item.image) {
        if (item.image.startsWith('http')) {
          images.push(item.image);
        } else {
          images.push(SITE_URL + '/' + item.image.replace(/^\//, ''));
        }
      }

      return {
        price_data: {
          currency: 'jpy',
          product_data: {
            name: item.name,
            metadata: item.productMeta,
            ...(images.length ? { images } : {}),
          },
          unit_amount: item.unitAmount, // JPY is zero-decimal（サーバー側で確定した価格）
        },
        quantity: item.quantity,
      };
    });

    // ギフトセットは巾着・メッセージカード込みなので、ラッピング（+300円）は付けない
    if (giftWrap && hasGiftSet) {
      console.log('[giftset] giftWrap ignored (included in gift set)');
    }

    // Gift wrapping line item
    if (giftWrap && !hasGiftSet) {
      line_items.push({
        price_data: {
          currency: 'jpy',
          product_data: {
            name: 'ギフトラッピング',
          },
          unit_amount: GIFT_WRAP_AMOUNT,
        },
        quantity: 1,
      });
    }

    // Calculate subtotal for shipping logic
    const subtotal = resolved.reduce((sum, item) => sum + item.unitAmount * item.quantity, 0);
    const isFreeShipping = subtotal >= FREE_SHIP_THRESHOLD;

    // Shipping options
    const shipping_options = [
      {
        shipping_rate_data: {
          type: 'fixed_amount',
          fixed_amount: {
            amount: isFreeShipping ? 0 : SHIPPING_AMOUNT,
            currency: 'jpy',
          },
          display_name: '送料無料',
          delivery_estimate: {
            minimum: { unit: 'business_day', value: 2 },
            maximum: { unit: 'business_day', value: 5 },
          },
        },
      },
    ];

    // === クーポンコード事前適用 (2026-05-14: PRJ-001 Phase 1) ===
    // ユーザーがLINEで受け取った CLG-XXX 等のコードを Stripe Promotion Code に変換
    // promotion_code は ID 必要なので、code文字列から逆引きする
    let discounts = undefined;
    let appliedCouponInfo = null;
    if (couponCode && typeof couponCode === 'string') {
      const normalizedCode = couponCode.trim().toUpperCase();
      // 許可するプレフィックス（衝突回避用ホワイトリスト）
      const ALLOWED_PREFIXES = ['CLG-', 'AID-', 'LIN-', 'LCK-', 'FBL-'];
      const isKnownPrefix = ALLOWED_PREFIXES.some(p => normalizedCode.startsWith(p));
      if (isKnownPrefix) {
        try {
          const list = await stripe.promotionCodes.list({ code: normalizedCode, active: true, limit: 1 });
          if (list.data.length > 0) {
            const promo = list.data[0];
            const grandfathered = typeof promo.created === 'number' && promo.created < COUPON_FULLBOTTLE_ONLY_SINCE;
            // 2026-11-17 お試し（サイト販売は11/15〜）は、11/16より前に発行したクーポンでも対象外（旧クーポンでお試しが¥330になった事故の対策）
            if (!couponEligibleCart && fullbottleSubtotal > 0) {
              // フルボトル＋お試し/ギフトの混在カート：元のクーポンと同じ値引き額（％なら フルボトル分×％）を、
              // フルボトルの小計を上限にした1回限りのクーポンとして作って当てる。元のコードは決済完了時に stripe-webhook.js が無効化する（1回限りのコードのみ）
              const cid = (promo.coupon && (promo.coupon.id || promo.coupon)) || (promo.promotion && promo.promotion.coupon);
              const base = typeof cid === 'string' ? await stripe.coupons.retrieve(cid) : cid;
              const minAmt = promo.restrictions && promo.restrictions.minimum_amount;
              if (!base || base.valid === false || (minAmt && fullbottleSubtotal < minAmt)) {
                throw Object.assign(new Error('coupon_not_eligible'), { skip: true });
              }
              const off = base.amount_off
                ? Math.min(base.amount_off, fullbottleSubtotal)
                : Math.floor(fullbottleSubtotal * (base.percent_off || 0) / 100);
              if (!(off > 0)) throw Object.assign(new Error('coupon_not_eligible'), { skip: true });
              const partial = await stripe.coupons.create({
                amount_off: off, currency: 'jpy', duration: 'once', max_redemptions: 1,
                name: ('クーポン ' + promo.code + '（フルボトル分）').slice(0, 40),
                metadata: { source_promotion_code: promo.id, code: promo.code, scope: 'fullbottle_only' },
              });
              discounts = [{ coupon: partial.id }];
              appliedCouponInfo = { code: promo.code, id: promo.id, coupon_id: partial.id, partial: true, single: promo.max_redemptions === 1 };
              console.log('[coupon] partial (fullbottle only):', normalizedCode, off);
            } else if (!couponEligibleCart && (!grandfathered || sampleCount > 0)) {
              // フルボトルが入っていないカート → 適用しない（決済は止めない）。お試しは発行日に関係なく対象外（2026-11-17）
              console.log('[coupon] not applied (no fullbottle in cart):', normalizedCode);
              throw Object.assign(new Error('coupon_not_eligible'), { skip: true });
            } else {
            discounts = [{ promotion_code: promo.id }];
            appliedCouponInfo = {
              code: promo.code,
              id: promo.id,
              coupon_id: promo.coupon && promo.coupon.id,
            };
            }
            console.log('[coupon] pre-applied:', normalizedCode, '→', promo.id);
          } else {
            // 見つからないけど、Stripe checkout の手入力欄を残すので致命的ではない
            console.warn('[coupon] code not found:', normalizedCode);
          }
        } catch (couponErr) {
          // クーポンエラーで決済自体は止めない（手入力可能）
          if (!couponErr.skip) console.error('[coupon] lookup failed:', couponErr.message);
        }
      } else {
        console.warn('[coupon] rejected unknown prefix:', normalizedCode);
      }
    }

    // Session metadata
    // line_friend_id: LINE経由訪問時にlocalStorageから渡される。Stripe webhook → line-harness Worker で
    // friends と紐付けて customer_web タグ付与・購入資産化に使用される（INTEGRATION_CONTRACT.md参照）
    const rawLineFriendId = (metadata && metadata.line_friend_id) || '';
    const lineFriendId = (typeof rawLineFriendId === 'string' && /^[a-zA-Z0-9-]{6,64}$/.test(rawLineFriendId))
      ? rawLineFriendId
      : '';

    // ギフトのお渡し方法（2026-09-18 追加）
    //   self   = 購入者が受け取って手渡し → カードは未記入で同梱
    //   direct = 相手に直送 → カードに gift_message を記入、gift_sender を贈り主として記載
    // すべて任意入力。旧フロント（キャッシュされたページ）からは来ないので、未指定は 'self' 扱いにして決済は止めない。
    // Stripe metadata は1値500文字までなので、念のためここでも長さと制御文字を落とす。
    // 絵文字・異体字セレクタ・ZWJ・肌色・国旗・外字は印字できないので落とす（gift-set.html の cleanCardText と同じ規則・防御的に）
    const cleanGiftText = (v, max) => stripUnprintable(String(v == null ? '' : v))
      .replace(/\r?\n/g, ' / ')
      .replace(/[ -]/g, ' ')
      .trim()
      .slice(0, max);
    // ギフトセットはラッピングの有無に関係なくお渡し方法を持つ（メッセージは手渡しでもカードに印字する）
    const giftWrapCharged = !!giftWrap && !hasGiftSet;
    const giftMode = (giftWrapCharged || hasGiftSet) ? ((metadata && metadata.gift_mode) === 'direct' ? 'direct' : 'self') : '';
    const withMessage = giftMode === 'direct' || (hasGiftSet && giftMode === 'self');

    // LINE内ブラウザ → 外部ブラウザへ引き継いで来た決済か（2026-10-05）。効果測定用。既知の値だけ通す
    const handoff = (metadata && metadata.handoff === 'line_external') ? 'line_external' : '';

    const sessionMetadata = {
      channel: (metadata && metadata.channel) || 'direct',
      ...(handoff ? { handoff } : {}),
      gift_wrap: giftWrapCharged ? 'yes' : 'no',
      ...(giftMode ? { gift_mode: giftMode } : {}),
      ...(withMessage ? { gift_message: cleanGiftText(metadata.gift_message, 200) } : {}),
      ...(giftMode === 'direct' ? { gift_sender: cleanGiftText(metadata.gift_sender, 40) } : {}),
      // ギフトセットの内訳（gs1=030,018,039|エクリュ[|x2]）。Stripe metadata は50キー・1値500文字まで（行は最大20）
      ...(hasGiftSet ? { gift_set_count: String(giftSetRows.length) } : {}),
      ...(sampleCount ? { sample_count: String(sampleCount), smp: sampleRows.map((r) => `${r.sampleNo}x${r.quantity}`).join(',').slice(0, 500) } : {}),
      ...(bundleDiscount ? { sample_bundle_rate: String(bundleRate), sample_bundle_discount: String(bundleDiscount) } : {}),
      ...(terms.sale && sampleCount > 0 ? { sample_sale: String(terms.sale.name).slice(0, 40) } : {}),
      ...(freeCase ? { free_case: freeCase.id } : {}),
      ...Object.fromEntries(giftSetRows.map((v, i) => [`gs${i + 1}`, v.slice(0, 500)])),
      diagnosis_session_id: (metadata && metadata.diagnosis_session_id) || '',
      ...(lineFriendId ? { line_friend_id: lineFriendId } : {}),
      ...(appliedCouponInfo ? { applied_coupon_code: appliedCouponInfo.code } : {}),
      ...(appliedCouponInfo && appliedCouponInfo.partial ? { coupon_scope: 'fullbottle_only', coupon_promo_id: appliedCouponInfo.id, coupon_promo_single: appliedCouponInfo.single ? '1' : '0' } : {}),
      ...(couponCode && !appliedCouponInfo && !couponEligibleCart ? { coupon_skipped: 'not_fullbottle_only' } : {}),
    };

    // Create Checkout Session
    // 注意: discounts と allow_promotion_codes は同時指定不可
    // → 事前適用クーポンがある場合は手入力欄をオフ、ない場合のみオン
    const sessionParams = {
      mode: 'payment',
      locale: 'ja',
      line_items,
      shipping_address_collection: {
        allowed_countries: ['JP'],
      },
      shipping_options,
      success_url: SITE_URL + '/?ok=1&session_id={CHECKOUT_SESSION_ID}',
      // 決済画面の「戻る」はカートを開いた状態で戻す（2026-10-05。従来はトップに戻りカートが見えなかった）
      cancel_url: SITE_URL + '/?cart=1',
      // ⚠️ consent_collection.promotions は日本のアカウントでは使えない（Stripe が "not available in your country" で
      //    セッション作成ごと拒否する＝全決済が止まる。2026-10-05 実測）。Stripe のカゴ落ちメール回収は日本では不可
      metadata: sessionMetadata,
      // 決済画面の支払いボタンの上に、プレゼントの中身を出す
      ...(freeCase ? { custom_text: { submit: { message: `プレゼント：香水ケース（${freeCase.name}・通常＋${((SAMPLES && SAMPLES.casePrice) || 300).toLocaleString()}円）を1個お入れします。` } } } : {}),
      payment_intent_data: {
        metadata: sessionMetadata,
        receipt_email: undefined, // Will use customer email from checkout form
      },
      customer_creation: 'always',
      invoice_creation: {
        enabled: true,
      },
      // ヤマトB2クラウド伝票発行に必要なため電話番号を必須化
      phone_number_collection: {
        enabled: true,
      },
    };
    if (discounts) {
      sessionParams.discounts = discounts;
    } else if (couponEligibleCart) {
      // クーポン未指定かつフルボトルだけのカートの時だけ、決済画面にクーポン入力欄を出す
      sessionParams.allow_promotion_codes = true;
    }
    const session = await stripe.checkout.sessions.create(sessionParams);

    return {
      statusCode: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: session.url }),
    };
  } catch (err) {
    console.error('create-checkout error:', err);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: err.message || 'Internal Server Error' }),
    };
  }
};
