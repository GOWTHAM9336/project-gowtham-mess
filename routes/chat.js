const router = require('express').Router();
const Order = require('../models/Order');
const loadMenu = require('../models/Menu');
const { GEMINI_API_KEY, GEMINI_MODEL = 'gemini-flash-latest' } = process.env;
const hits = new Map(); setInterval(() => hits.clear(), 60000).unref();

async function popularity() {
  const rows = await Order.aggregate([{ $unwind: '$items' }, { $group: { _id: '$items.item_name', n: { $sum: '$items.qty' } } }]);
  return Object.fromEntries(rows.map(r => [r._id, r.n]));
}

// Fill in your serving hours, e.g. '<start> - <end>'. Empty ones are never guessed.
const HOURS = { morning: '', afternoon: '', night: '' };
const when = s => HOURS[s] ? `${s} ${HOURS[s]}` : s;

// Hotel and delivery answers. More specific questions come first.
const CALL = 'I do not have that detail yet. Please call +91 9080149926.';
const INFO = [
  [/how (to|do i|can i) order/i, 'Add dishes to your cart, then open the cart and place your order.'],
  [/^\s*menu\s*$/i, 'See Our Menu on this page, or ask me for veg dishes or a budget.'],
  [/deliver.*(charge|fee|cost)|(charge|fee).*deliver/i, ''],
  [/deliver.*(time|long|minutes)|how long/i, ''],
  [/deliver.*(area|km|distance)|where.*deliver/i, ''],
  [/deliver|parcel|take ?away/i, 'We offer Table Delivery and Home Delivery. Choose one at checkout.'],
  [/e-?mail/i, 'Email: gowthammessofficail@gmail.com'],
  [/phone|contact|mobile|\bcall\b|number/i, 'Call us on +91 9080149926.'],
  [/\bwhere\b|location|address|located/i, 'We are at Thippasamuthiram, Vellore.'],
  [/\b(pay|payment|upi|cash|card)\b/i, 'You can see the payment options at checkout.'],
  [/\bbook|reserv|\btable\b/i, 'Book a table at /booking.html.'],
];

function infoReply(message, menu) {
  const found = INFO.find(([pattern]) => pattern.test(message));
  if (found) return found[1] || CALL;
  if (/^\s*(hi|hii|hello|hey|vanakkam)\b[\s!.]*$/i.test(message)) return 'Hello! Ask me about food, prices, timings or delivery.';
  const dish = menu.some(m => message.toLowerCase().includes(m.name.toLowerCase()));
  if (!dish && /timing|hours|what time|\bopen|\bclose/i.test(message)) {
    const lines = Object.entries(HOURS).filter(([, h]) => h).map(([s, h]) => `${s}: ${h}`);
    return lines.join('\n') || CALL;
  }
  return null;
}

// Used when Gemini is unavailable: keyword matching on the real menu.
function basicUnderstand(message, menu) {
  const text = message.toLowerCase();
  const words = text.split(/[^a-z]+/).filter(w => w.length > 2 && !['veg', 'non', 'rice', 'food'].includes(w));
  const names = menu.map(m => m.name).filter(n => text.includes(n.toLowerCase()) || words.some(w => n.toLowerCase().split(' ').includes(w)));
  const diet = /non[ -]?veg/.test(text) ? 'non-veg' : /\bveg/.test(text) ? 'veg' : 'any';
  const maxPrice = Number(text.match(/(?:under|below|₹|rs\.?)\s*(\d+)/)?.[1] || 0);
  const popular = /popular|best/.test(text), history = /usual/.test(text);
  return { names, diet, maxPrice, popular, history, unknown: !names.length && diet === 'any' && !maxPrice && !popular && !history };
}

// Gemini only interprets the question. All facts in the answer come from MongoDB.
async function understand(message, previous, menu) {
  const prompt = `Interpret a restaurant customer's message (any language). Menu: ${JSON.stringify(menu.map(m => [m.name, m.veg ? 'veg' : 'non-veg', m.offers.map(o => o.section)]))}.
Previously shown: ${JSON.stringify(previous)}.
Return JSON: names (exact menu names that match the request or preference, [] if no specific dishes), unknown (true if they ask for a dish or topic not covered by this menu),
diet ("veg","non-veg" or "any"), maxPrice (rupees per item, 0 if none), popular (boolean), history (true if they ask for their usual).
Message: ${JSON.stringify(message)}`;

  for (const model of [GEMINI_MODEL, 'gemini-flash-lite-latest']) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST', signal: AbortSignal.timeout(8000),
        headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } })
      });
      if (!r.ok) throw new Error('Gemini ' + r.status + ' ' + await r.text());
      return JSON.parse((await r.json()).candidates[0].content.parts[0].text);
    } catch (e) {
      console.error(model, e.message);
    }
  }
  return basicUnderstand(message, menu);
}

router.post('/', async (req, res) => {
  try {
    const n = (hits.get(req.ip) || 0) + 1; hits.set(req.ip, n);
    if (n > 15) return res.status(429).json({ reply: 'Too many messages. Please wait a minute.', items: [] });
    const message = String(req.body.message || '').slice(0, 300);
    const list = v => Array.isArray(v) ? v.slice(0, 20).map(String) : [];
    const menu = await loadMenu(), counts = await popularity();
    const info = infoReply(message, menu);
    if (info) return res.json({ reply: info, items: [] });
    const q = await understand(message, list(req.body.previous), menu);
    const names = list(q.names), history = list(req.body.history);
    let items = menu.filter(m => names.length ? names.includes(m.name) : !q.unknown);
    if (q.history) items = menu.filter(m => history.includes(m.name));
    if (q.diet === 'veg') items = items.filter(m => m.veg);
    if (q.diet === 'non-veg') items = items.filter(m => !m.veg);
    if (q.maxPrice > 0) items = items.filter(m => m.available && m.offers.some(o => o.price <= q.maxPrice));
    if (!names.length) items = items.filter(m => m.available);
    items.sort((a, b) => (counts[b.name] || 0) - (counts[a.name] || 0));
    if (q.popular) items = items.filter(m => counts[m.name]);
    items = items.slice(0, 5);
    const reply = !items.length
      ? (q.popular ? 'I do not have order data to rank dishes yet.' : q.history ? 'I have no earlier picks from this browser yet.' : 'I could not find that on our current menu.')
      : items.map(m => m.available ? `${m.label}: ${m.offers.map(o => `₹${o.price} (${when(o.section)})`).join(', ')}${m.description ? '. ' + m.description : ''}` : `${m.label}: currently not available to order`).join('\n');
    res.json({ reply, items: items.map(m => ({ name: m.name, label: m.label, image: m.image, description: m.description, veg: m.veg, available: m.available,
      offers: m.offers, orders: counts[m.name] || 0 })) });
  } catch (e) {
    console.error(e.message);
    res.status(503).json({ reply: 'The assistant is unavailable right now. Please use the menu.', items: [] });
  }
});
module.exports = router;