import mongoose from 'mongoose';

const paymentSchema = new mongoose.Schema(
  {
    request: { type: mongoose.Schema.Types.ObjectId, ref: 'CollectionRequest', required: true },
    requestNumber: { type: String, required: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    customerName: String,
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'bdt' },
    method: { type: String, default: 'card' },
    gateway: { type: String, default: 'stripe' },
    sessionId: { type: String, required: true, unique: true },
    // Stripe PaymentIntent id: unique so one transaction can never be processed twice
    transactionId: { type: String, default: undefined },
    status: { type: String, enum: ['PENDING', 'PAID', 'FAILED', 'CANCELLED'], default: 'PENDING' },
    failureReason: String,
    paidAt: Date,
  },
  { timestamps: true }
);

paymentSchema.index({ transactionId: 1 }, { unique: true, partialFilterExpression: { transactionId: { $type: 'string' } } });
// At most ONE successful payment per collection request
paymentSchema.index({ request: 1 }, { unique: true, partialFilterExpression: { status: 'PAID' } });
paymentSchema.index({ customer: 1, createdAt: -1 });

export const Payment = mongoose.models.Payment || mongoose.model('Payment', paymentSchema);
