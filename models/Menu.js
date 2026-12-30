const mongoose = require("mongoose");
const Menu = mongoose.model("Menu", new mongoose.Schema({
  name: { type: String, unique: true }, label: String, image: String, description: String,
  veg: Boolean, available: Boolean, offers: [{ _id: false, section: String, price: { type: Number, min: 0 } }]
}));

// Fills the collection from menu.json the first time only.
module.exports = async function loadMenu() {
  let items = await Menu.find().lean();
  if (!items.length) {
    await Menu.insertMany(require("../menu.json"), { ordered: false }).catch((e) => { if (e.code !== 11000) throw e; });
    items = await Menu.find().lean();
  }
  return items;
};
