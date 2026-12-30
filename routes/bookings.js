const express = require("express");
const { randomUUID } = require("crypto");
const Booking = require("../models/Booking");
const adminAuth = require("../middleware/adminAuth");

const TABLES = { 1: 2, 2: 4, 3: 6 };   // table: seats
const SLOTS = ["08:00", "09:00", "12:00", "13:00", "14:00", "19:00", "20:00", "21:00"];
const start = (date, slot) => new Date(`${date}T${slot}:00+05:30`).getTime();
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ error: "Something went wrong" }); });
const fail = (res, code, error) => res.status(code).json({ error });

const open = express.Router(), admin = express.Router();

open.get("/availability", wrap(async (req, res) => {
  const { date, slot } = req.query;
  const taken = await Booking.find({ date: String(date), slot: String(slot), active: true }).lean();
  res.json({ slots: SLOTS, tables: Object.entries(TABLES).map(([n, seats]) => ({
    table: +n, seats, status: taken.find((b) => b.table === +n)?.status || "Available" })) });
}));

open.post("/", wrap(async (req, res) => {
  const name = String(req.body.name || "").trim().slice(0, 60), phone = String(req.body.phone || "");
  const { date, slot } = req.body, table = Number(req.body.table), guests = Number(req.body.guests);
  const when = start(date, slot);
  if (!name || !/^[6-9]\d{9}$/.test(phone)) return fail(res, 400, "Enter your name and a 10-digit mobile number");
  if (!SLOTS.includes(slot) || !(when > Date.now() && when < Date.now() + 30 * 864e5)) return fail(res, 400, "Choose a future time within 30 days");
  if (!TABLES[table] || !Number.isInteger(guests) || guests < 1 || guests > TABLES[table]) return fail(res, 400, "That table cannot seat this group");
  await Booking.init();
  const upcoming = await Booking.countDocuments({ phone, active: true, date: { $gte: new Date(Date.now() + 19800000).toISOString().slice(0, 10) } });
  if (upcoming >= 2) return fail(res, 429, "You already have two upcoming bookings");
  try {
    const b = await Booking.create({ code: randomUUID(), name, phone, guests, table, date, slot });
    res.status(201).json({ code: b.code, table, date, slot, guests });
  } catch (e) {
    if (e.code === 11000) return fail(res, 409, "That table was just booked. Pick another.");
    throw e;
  }
}));

admin.use(adminAuth);
admin.get("/", wrap(async (req, res) => res.json(await Booking.find().sort({ date: -1, slot: -1 }).limit(100).lean())));

admin.post("/checkin", wrap(async (req, res) => {
  const b = await Booking.findOne({ code: String(req.body.code) });
  if (!b) return fail(res, 404, "Booking not found");
  if (b.status !== "Reserved") return fail(res, 409, `Booking is already ${b.status}`);
  const diff = Date.now() - start(b.date, b.slot);
  if (diff < -30 * 60000 || diff > 60 * 60000) return fail(res, 409, `Booking is for ${b.date} ${b.slot}`);
  const done = await Booking.findOneAndUpdate({ _id: b._id, status: "Reserved" }, { status: "Occupied", checkedInAt: new Date() }, { new: true });
  if (!done) return fail(res, 409, "Already checked in");
  // Starts the five-minute service timer in the kitchen app, if connected.
  const { KITCHEN_URL, STAFF_KEY } = process.env;
  if (KITCHEN_URL) await fetch(`${KITCHEN_URL}/api/tickets`, { method: "POST", signal: AbortSignal.timeout(4000),
    headers: { "content-type": "application/json", "x-key": STAFF_KEY }, body: JSON.stringify({ table: done.table }) })
    .catch((e) => console.error("Kitchen app:", e.message));
  res.json(done);
}));

admin.post("/:id/:action", wrap(async (req, res) => {
  const status = { complete: "Completed", cancel: "Cancelled" }[req.params.action];
  if (!status) return fail(res, 400, "Unknown action");
  const b = await Booking.findOneAndUpdate({ _id: req.params.id, active: true }, { status, active: false }, { new: true });
  b ? res.json(b) : fail(res, 409, "Booking is already closed");
}));

module.exports = { open, admin };
