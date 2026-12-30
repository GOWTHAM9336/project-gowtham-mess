const mongoose = require("mongoose");
const schema = new mongoose.Schema({
  code: { type: String, unique: true }, name: String, phone: String, guests: Number,
  table: Number, date: String, slot: String,
  status: { type: String, enum: ["Reserved", "Occupied", "Completed", "Cancelled"], default: "Reserved" },
  active: { type: Boolean, default: true }, checkedInAt: Date
}, { timestamps: true });
// The database itself blocks two active bookings for one table and slot.
schema.index({ table: 1, date: 1, slot: 1 }, { unique: true, partialFilterExpression: { active: true } });
module.exports = mongoose.model("Booking", schema);
