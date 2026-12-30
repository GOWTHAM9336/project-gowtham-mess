const mongoose = require("mongoose");
module.exports = mongoose.model("GroupBill", new mongoose.Schema({
  code: { type: String, unique: true }, hostKey: String, locked: { type: Boolean, default: false },
  items: [{ _id: false, name: String, price: Number, qty: Number }], total: Number, // total in paise
  members: [{ name: String, token: String, share: { type: Number, default: 0 }, orderId: String, paymentId: String,
    status: { type: String, default: "Pending" } }]
}, { timestamps: true }));
