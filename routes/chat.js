const router = require('express').Router();
const Order = require('../models/Order');
const loadMenu = require('../models/Menu');
const { GEMINI_API_KEY, GEMINI_MODEL = 'gemini-flash-latest' } = process.env;
const hits = new Map(); setInterval(() => hits.clear(), 60000).unref();

async function popularity() {
  const rows = await Order.aggregate([{ $unwind: '$items' }, { $group: { _id: '$items.item_name', n: { $sum: '$items.qty' } } }]);
  return Object.fromEntries(rows.map(r => [r._id, r.n]));
}

// Gemini only interprets the question. All facts in the answer come from MongoDB.
async function understand(message, previous, menu) {
  const prompt = `Interpret a restaurant customer's message (any language). Menu: ${JSON.stringify(menu.map(m => [m.name, m.veg ? 'veg' : 'non-veg', m.offers.map(o => o.section)]))}.
Previously shown: ${JSON.stringify(previous)}.
Return JSON: names (exact menu names that match the request or preference, [] if no specific dishes), unknown (true if they ask for a dish or topic not covered by this menu),
diet ("veg","non-veg" or "any"), maxPrice (rupees per item, 0 if none), popular (boolean), history (true if they ask for their usual).
Message: ${JSON.stringify(message)}`;
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`, {
    method: 'POST', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json' } })
  });
  if (!r.ok) throw new Error('Gemini ' + r.status);
  return JSON.parse((await r.json()).candidates[0].content.parts[0].text);
}

router.post('/', async (req, res) => {
  try {
    const n = (hits.get(req.ip) || 0) + 1; hits.set(req.ip, n);
    if (n > 15) return res.status(429).json({ reply: 'Too many messages. Please wait a minute.', items: [] });
    const message = String(req.body.message || '').slice(0, 300);
    const list = v => Array.isArray(v) ? v.slice(0, 20).map(String) : [];
    const menu = await loadMenu(), counts = await popularity();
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
      : items.map(m => m.available ? `${m.label}: ${m.offers.map(o => `₹${o.price} (${o.section})`).join(', ')}` : `${m.label}: currently not available to order`).join('\n');
    res.json({ reply, items: items.map(m => ({ name: m.name, label: m.label, image: m.image, description: m.description, veg: m.veg, available: m.available,
      offers: m.offers, orders: counts[m.name] || 0 })) });
  } catch (e) {
    console.error(e.message);
    res.status(503).json({ reply: 'The assistant is unavailable right now. Please use the menu.', items: [] });
  }
});
module.exports = router;
