import mongoose from 'mongoose';

export const REQUEST_STATUS = [
  'REQUESTED',
  'APPROVED',
  'REJECTED',
  'SCHEDULED',
  'COLLECTED',
  'AWAITING_PAYMENT',
  'PAID',
  'COMPLETED',
  'CANCELLED',
];
export const PAYMENT_STATUS = ['UNPAID', 'PENDING', 'PAID', 'FAILED'];
export const PROCESSING_STATUS = ['PENDING', 'PROCESSED'];

const itemSchema = new mongoose.Schema({
  // Snapshot of the category at request time (kept even if the category changes later)
  category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true },
  name: { type: String, required: true },
  image: String,
  pricePerKg: { type: Number, required: true, min: 0 },
  estimatedWeight: { type: Number, required: true, min: 0.1 },
  description: { type: String, default: '' },
  wasteImage: { type: String, default: '' },
  actualWeight: { type: Number, min: 0, default: null },
  // Recycling / sorting
  recyclableWeight: { type: Number, min: 0, default: null },
  nonRecyclableWeight: { type: Number, min: 0, default: null },
  recyclingCenter: {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'RecyclingCenter', default: null },
    name: { type: String, default: '' },
  },
  processingNotes: { type: String, default: '' },
  processingStatus: { type: String, enum: PROCESSING_STATUS, default: 'PENDING' },
  processedAt: Date,
});

const personSchema = new mongoose.Schema(
  {
    id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    name: String,
    email: String,
    phone: String,
  },
  { _id: false }
);

const collectionRequestSchema = new mongoose.Schema(
  {
    requestNumber: { type: String, required: true, unique: true },
    customer: { type: personSchema, required: true },
    items: { type: [itemSchema], validate: (v) => v.length > 0 },
    pickup: {
      address: { type: String, required: true },
      area: { type: mongoose.Schema.Types.ObjectId, ref: 'Area', required: true },
      areaName: String,
      city: String,
      preferredDate: { type: Date, required: true },
      timeSlot: { type: String, required: true },
      instructions: { type: String, default: '' },
    },
    schedule: { date: Date, timeSlot: String },
    operator: { type: personSchema, default: null },
    status: { type: String, enum: REQUEST_STATUS, default: 'REQUESTED', index: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUS, default: 'UNPAID', index: true },
    estimatedFee: { type: Number, required: true, min: 0 },
    finalFee: { type: Number, default: null },
    collection: {
      collectedAt: Date,
      proofImage: { type: String, default: '' },
      notes: { type: String, default: '' },
    },
    rejectionReason: { type: String, default: '' },
    cancelReason: { type: String, default: '' },
    approvedAt: Date,
    paidAt: Date,
    completedAt: Date,
    statusHistory: [
      {
        _id: false,
        status: String,
        note: String,
        by: String,
        at: { type: Date, default: Date.now },
      },
    ],
  },
  // optimisticConcurrency: concurrent edits of the same request fail instead of overwriting each other
  { timestamps: true, optimisticConcurrency: true, suppressReservedKeysWarning: true }
);

collectionRequestSchema.index({ 'customer.id': 1, createdAt: -1 });
collectionRequestSchema.index({ 'operator.id': 1, status: 1 });

collectionRequestSchema.methods.pushStatus = function pushStatus(status, by, note = '') {
  this.status = status;
  this.statusHistory.push({ status, by, note, at: new Date() });
};

export const CollectionRequest =
  mongoose.models.CollectionRequest || mongoose.model('CollectionRequest', collectionRequestSchema);
