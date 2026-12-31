// ご注文履歴（2026-12-31）。orders.html から呼ぶ。契約書「ご注文履歴ページ」
//   引換券 t（LINEログイン後に Worker が発行・30分有効）→ Worker で友だち番号に引き換え → その人の注文だけを Stripe から読む
//   返すのは 日付・金額・商品・発送の状況・追跡番号だけ。名前・住所・電話・メール・注文番号は返さない（ログにも出さない）
const REDEEM = 'https://line-crm-worker.shinomiya-keito.workers.dev/order/history/redeem';
const ORIGINS = ['https://collegrance.com', 'https://www.collegrance.com'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SID = /^cs_(live|test)_[A-Za-z0-9]{20,200}$/;
const MAX = 20;
const RECENT_DAYS = 14; // これより古くて追跡番号の記録が無い注文は「準備中」と言わない（11/17より前は記録が無いため）
const TRACK = {
  yamato: { name: 'ヤマト運輸', url: (n) => 'https://jizen.kuronekoyamato.co.jp/jizen/servlet/crjz.b.NQ0010?id=' + n },
  sagawa: { name: '佐川急便', url: (n) => 'https://k2k.sagawa-exp.co.jp/p/web/okurijosearch.do?okurijoNo=' + n },
};
let CASES = {};
try { CASES = require('../lib/gift-set').CASE_BY_ID || {}; } catch (e) { console.error('[order-history] gift-set:', e.message); }
let PRODUCTS = new Map();
try { PRODUCTS = new Map(require('../../products.json').map((p) => [String(p.id), p])); } catch (e) { console.error('[order-history] products:', e.message); }
let SAMPLES = {};
try { SAMPLES = require('../../data/samples.json').items || {}; } catch (e) { console.error('[order-history] samples:', e.message); }

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  body: JSON.stringify(body),
});

async function stripe(path, key) {
  const r = await fetch('https://api.stripe.com/v1/' + path, { headers: { Authorization: 'Bearer ' + key } });
  if (!r.ok) throw new Error('stripe ' + r.status);
  return r.json();
}

function toItem(li) {
  const prod = (li.price && li.price.product) || {};
  const md = prod.metadata || {};
  const qty = li.quantity || 1;
  const desc = String(li.description || prod.name || '商品');
  if (md.gift_scents) {
    return { title: '選べる3本ギフトセット', sub: desc.replace(/^.*?（/, '').replace(/）$/, ''), qty, img: '/assets/images/gift/gift_contents.jpg' };
  }
  const p = PRODUCTS.get(String(md.collegrance_product_id || ''));
  if (!p) return { title: desc.replace(/（[^（）]*引き）$/, ''), sub: '', qty, img: '' };
  const title = p.nameJa || p.name;
  if (md.variant === 'sample') {
    const kase = md.case && CASES[md.case] ? '・ケース ' + CASES[md.case].name : '';
    const s = SAMPLES[String(p.id)];
    return { title, brand: p.brand || '', sub: 'お試し 1.5mL' + kase, qty, img: s && s.img ? '/' + s.img + '.jpg' : '' };
  }
  return { title, brand: p.brand || '', sub: 'フルボトル' + (p.size ? ' ' + p.size : ''), qty, img: p.img ? (/^https?:/.test(p.img) ? p.img : '/' + p.img.replace(/^\//, '')) : '' };
}

// もう一度買う（reorder.js と同じ書き方。ギフトセットは中身が特殊なので対象外）
function reorderToken(items) {
  const toks = [];
  for (const it of items) {
    const md = (it.price && it.price.product && it.price.product.metadata) || {};
    const id = parseInt(md.collegrance_product_id, 10);
    if (!id || md.gift_scents) continue;
    const qty = Math.min(Math.max(it.quantity || 1, 1), 20);
    if (md.variant === 'sample') toks.push('s' + id + (/^[A-Z]{3}$/.test(md.case || '') ? md.case : '') + '.' + qty);
    else toks.push(id + '.' + qty);
  }
  return toks.slice(0, 20).join('_');
}

function toOrder(s, items, charge) {
  const md = s.metadata || {};
  const refunded = (charge && charge.amount_refunded) || 0;
  const total = s.amount_total || 0;
  const tracking = /^\d{10,14}$/.test(md.tracking_number || '') ? md.tracking_number : '';
  const car = TRACK[md.ship_carrier];
  const ageDays = (Date.now() / 1000 - s.created) / 86400;
  const status = refunded > 0 && refunded >= total ? 'refunded' : tracking ? 'shipped' : ageDays <= RECENT_DAYS ? 'preparing' : 'ordered';
  return {
    date: s.created,
    total,
    refunded,
    status,
    items: items.map(toItem),
    freeCase: md.free_case && CASES[md.free_case] ? CASES[md.free_case].name : '',
    carrier: tracking && car ? car.name : '',
    tracking,
    trackUrl: tracking && car ? car.url(tracking) : '',
    ro: reorderToken(items),
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { error: 'method' });
  const h = event.headers || {};
  if (!ORIGINS.includes(h.origin || h.Origin || '')) return json(403, { error: 'forbidden' });
  let t = '';
  try { t = String(JSON.parse(event.body || '{}').t || ''); } catch (e) { /* 下で断る */ }
  if (!/^[A-Za-z0-9_-]{43}$/.test(t)) return json(401, { error: 'login' });
  const key = process.env.STRIPE_SECRET_KEY;
  try {
    const rr = await fetch(REDEEM, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ticket: t }) });
    if (rr.status === 401) return json(401, { error: 'login' });
    if (!rr.ok) throw new Error('redeem ' + rr.status);
    const who = (await rr.json()).data || {};
    if (!UUID.test(who.friendId || '')) throw new Error('redeem shape');

    const q = encodeURIComponent(`metadata['line_friend_id']:'${who.friendId}' AND status:'succeeded'`);
    const found = await stripe(`payment_intents/search?query=${q}&limit=100&expand[]=data.latest_charge`, key);
    const pis = (found.data || []).sort((a, b) => b.created - a.created).slice(0, MAX);
    const sids = (who.sessionIds || []).filter((x) => SID.test(x)).slice(0, MAX);
    const got = await Promise.all([
      ...pis.map(async (pi) => {
        const s = ((await stripe(`checkout/sessions?payment_intent=${pi.id}&limit=1`, key)).data || [])[0];
        return s ? { s, charge: pi.latest_charge } : null;
      }),
      ...sids.map(async (id) => {
        const s = await stripe(`checkout/sessions/${id}?expand[]=payment_intent.latest_charge`, key);
        return { s, charge: s.payment_intent && s.payment_intent.latest_charge };
      }),
    ]);
    const uniq = new Map();
    for (const g of got) if (g && g.s.payment_status === 'paid' && !uniq.has(g.s.id)) uniq.set(g.s.id, g);
    const list = [...uniq.values()].sort((a, b) => b.s.created - a.s.created).slice(0, MAX);
    const orders = await Promise.all(list.map(async (g) => {
      const li = await stripe(`checkout/sessions/${g.s.id}/line_items?limit=100&expand[]=data.price.product`, key);
      return toOrder(g.s, li.data || [], g.charge);
    }));
    return json(200, { orders });
  } catch (e) {
    console.error('[order-history]', e.message);
    return json(502, { error: 'temporary' });
  }
};
