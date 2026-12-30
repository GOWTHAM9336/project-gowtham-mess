const express = require("express");
const Order = require("../models/Order");
const { redeemCoupon } = require("./coupons");

const router = express.Router();
const loadMenu = require("../models/Menu");

// Prices come from the database, never from the browser.
async function priceItems(items) {
  const menu = new Map((await loadMenu()).map((m) => [m.name, m]));
  return items.map((it) => {
    const dish = menu.get(it.item);
    const price = Number(it.price), qty = Number(it.qty || 1);
    if (!dish || !dish.available || !dish.offers.some((o) => o.price === price) || !Number.isInteger(qty) || qty < 1 || qty > 50)
      return null;
    return { item_name: dish.name, price, qty };
  });
}

// "Paid" only if Razorpay confirms this payment, for this amount, not used before.
async function isPaid(orderId, paymentId, total) {
  if (!orderId || !paymentId || (await Order.exists({ razorpay_payment_id: paymentId }))) return false;
  try {
    const rz = new (require("razorpay"))({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
    const p = await rz.payments.fetch(paymentId);
    return p.order_id === orderId && p.amount === Math.round(total * 100) && ["authorized", "captured"].includes(p.status);
  } catch (err) {
    console.error("Payment check failed:", err.message);
    return false;
  }
}

async function generateOrderNo() {
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, "");

  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);

  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);

  const countToday = await Order.countDocuments({
    created_at: { $gte: startOfDay, $lte: endOfDay }
  });

  const seq = String(countToday + 1).padStart(3, "0");
  return `GM-${dateStr}-${seq}`;
}

router.post("/", async (req, res) => {
  const {
    customer_name,
    phone,
    email,
    delivery_type,
    address,
    items,
    subtotal,
    coupon_code,
    payment_method,
    razorpay_order_id,
    razorpay_payment_id
  } = req.body;

  // `total` may still be sent by older clients; subtotal is the source of truth now.
  if (!customer_name || !phone || !Array.isArray(items) || items.length === 0 || items.length > 100) {
    return res.status(400).json({ error: "Missing required order fields" });
  }

  let lines;
  try {
    lines = await priceItems(items);
  } catch (err) {
    console.error("Menu check failed:", err);
    return res.status(500).json({ error: "Could not check the menu" });
  }
  if (lines.includes(null)) {
    return res.status(400).json({ error: "An item or price has changed. Please refresh and try again." });
  }
  const cartSubtotal = lines.reduce((sum, l) => sum + l.price * l.qty, 0);

  let discount_amount = 0;
  let appliedCode = null;

  // Re-validate and redeem the coupon here — never trust a discount amount
  // computed on the client, since that's easy to tamper with in devtools.
  if (coupon_code) {
    const result = await redeemCoupon(coupon_code, cartSubtotal);

    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }

    discount_amount = result.discount_amount;
    appliedCode = result.code;
  }

  const finalTotal = Math.round((cartSubtotal - discount_amount) * 100) / 100;

  try {
    const order_no = await generateOrderNo();

    const order = await Order.create({
      order_no,
      customer_name,
      phone,
      email: email || undefined,
      delivery_type: delivery_type || "Table Delivery",
      address: address || undefined,
      subtotal: cartSubtotal,
      coupon_code: appliedCode || undefined,
      discount_amount,
      total: finalTotal,
      payment_method: payment_method || "Cash",
      payment_status: (await isPaid(razorpay_order_id, razorpay_payment_id, finalTotal)) ? "Paid ✅" : "Pending",
      razorpay_order_id: razorpay_order_id || undefined,
      razorpay_payment_id: razorpay_payment_id || undefined,
      items: lines
    });

    res.status(201).json({ success: true, order_no: order.order_no, total: order.total });
  } catch (err) {
    console.error("Order save error:", err);
    res.status(500).json({ error: "Failed to save order" });
  }
});

module.exports = router;
