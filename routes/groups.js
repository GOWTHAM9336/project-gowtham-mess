const router = require("express").Router();
const crypto = require("crypto");
const Razorpay = require("razorpay");
const Bill = require("../models/GroupBill");
const loadMenu = require("../models/Menu");
const rz = () => new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
const id = () => crypto.randomBytes(12).toString("hex");
const hmac = (secret, data) => crypto.createHmac("sha256", secret).update(data).digest("hex");
const same = (a, b) => a.length === String(b).length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(String(b)));
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(400).json({ error: e.userMessage || "Request failed" }); });
const need = (ok, userMessage) => { if (!ok) throw Object.assign(new Error(userMessage), { userMessage }); };
const view = (b) => ({ code: b.code, locked: b.locked, items: b.items, total: b.total,
  members: b.members.map((m) => ({ id: m._id, name: m.name, share: m.share, status: m.status })) });
const find = async (code) => { const b = await Bill.findOne({ code: String(code) }); need(b, "Group not found"); return b; };
const person = (name) => { const n = String(name || "").trim().slice(0, 40); need(n, "Enter your name"); return { name: n, token: id() }; };
// Marks a member paid once; repeats do nothing.
const markPaid = (orderId, paymentId, amount) => Bill.updateOne(
  { members: { $elemMatch: { orderId, share: amount, status: "Pending" } } },
  { $set: { "members.$.status": "Paid", "members.$.paymentId": paymentId } });

router.get("/menu", wrap(async (req, res) => res.json((await loadMenu()).filter((m) => m.available))));

router.post("/", wrap(async (req, res) => {
  const menu = await loadMenu();
  const items = (req.body.items || []).slice(0, 40).map((i) => {
    const qty = Number(i.qty), price = Number(i.price);
    need(menu.some((m) => m.name === i.name && m.available && m.offers.some((o) => o.price === price)) && Number.isInteger(qty) && qty > 0 && qty <= 50, "Invalid item");
    return { name: i.name, price, qty };
  });
  need(items.length, "Add at least one item");
  const b = await Bill.create({ code: id(), hostKey: id(), items, members: [person(req.body.name)],
    total: items.reduce((s, i) => s + i.price * i.qty * 100, 0) });
  res.json({ code: b.code, hostKey: b.hostKey, token: b.members[0].token });
}));

router.get("/:code", wrap(async (req, res) => res.json(view(await find(req.params.code)))));

router.post("/:code/join", wrap(async (req, res) => {
  const m = person(req.body.name);
  const r = await Bill.updateOne({ code: req.params.code, locked: false, "members.19": { $exists: false } }, { $push: { members: m } });
  need(r.modifiedCount, "This group is closed to new members");
  res.json({ token: m.token });
}));

// mode: equal | custom (amounts: {memberId: rupees}) | items (owners: [[memberId,...] per item line])
router.post("/:code/split", wrap(async (req, res) => {
  const b = await find(req.params.code);
  need(req.body.hostKey === b.hostKey, "Only the host can split");
  need(!b.locked, "The split is already final");
  const { mode, amounts = {}, owners = [] } = req.body;
  const shares = new Map(b.members.map((m) => [String(m._id), 0]));
  const divide = (paise, ids) => ids.forEach((k, i) => shares.set(k, shares.get(k) + Math.floor(paise / ids.length) + (i < paise % ids.length ? 1 : 0)));
  if (mode === "equal") divide(b.total, [...shares.keys()]);
  else if (mode === "custom") for (const k of shares.keys()) shares.set(k, Math.round(Number(amounts[k] || 0) * 100));
  else b.items.forEach((item, i) => {
    const ids = (owners[i] || []).filter((k) => shares.has(k));
    need(ids.length, `Choose who had ${item.name}`);
    divide(item.price * item.qty * 100, ids);
  });
  const values = [...shares.values()];
  need(values.every((v) => v === 0 || v >= 100) && values.reduce((a, v) => a + v, 0) === b.total, "Shares must add up to the total, each ₹0 or at least ₹1");
  b.members.forEach((m) => { m.share = shares.get(String(m._id)); if (!m.share) m.status = "Paid"; });
  b.locked = true; await b.save();
  res.json(view(b));
}));

router.post("/:code/pay", wrap(async (req, res) => {
  const b = await find(req.params.code), m = b.members.find((x) => x.token === req.body.token);
  need(b.locked && m && m.status === "Pending", "Nothing to pay");
  let orderId = m.orderId;
  if (!orderId) {
    const order = await rz().orders.create({ amount: m.share, currency: "INR", receipt: id() });
    await Bill.updateOne({ code: b.code, members: { $elemMatch: { _id: m._id, orderId: null } } }, { $set: { "members.$.orderId": order.id } });
    orderId = (await find(b.code)).members.id(m._id).orderId;
  }
  res.json({ key: process.env.RAZORPAY_KEY_ID, orderId, amount: m.share, name: m.name });
}));

router.post("/verify", wrap(async (req, res) => {
  const { razorpay_order_id: o, razorpay_payment_id: p, razorpay_signature: s } = req.body;
  need(same(hmac(process.env.RAZORPAY_KEY_SECRET, `${o}|${p}`), s), "Payment could not be verified");
  const pay = await rz().payments.fetch(p);
  if (pay.order_id === o && pay.status === "captured") await markPaid(o, p, pay.amount);
  res.json({ ok: true });
}));

router.post("/webhook", wrap(async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  need(secret && req.rawBody && same(hmac(secret, req.rawBody), req.get("x-razorpay-signature")), "Bad signature");
  if (req.body.event === "payment.captured") { const p = req.body.payload.payment.entity; await markPaid(p.order_id, p.id, p.amount); }
  res.json({ ok: true });
}));
module.exports = router;
