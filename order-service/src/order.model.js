const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true },
  userId: { type: String, required: true },
  product: { type: String, required: true },
  quantity: { type: Number, required: true, min: 1, validate: Number.isInteger },
  price: { type: Number, required: true, min: 0 },
});

// Serves the only query: a user's orders in a stable order.
orderSchema.index({ userId: 1, orderId: 1 });

module.exports = mongoose.model('Order', orderSchema);
