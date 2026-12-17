import { Router } from 'express';
import express from 'express';
import { stripe } from '../config/stripe.js';
import { env } from '../config/env.js';
import { Payment } from '../models/Payment.js';
import { CollectionRequest } from '../models/CollectionRequest.js';
import { verifyToken, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { checkoutSchema, sessionSchema, cancelPaymentSchema } from '../utils/schemas.js';
import { AppError } from '../utils/AppError.js';
import { assertId, escapeRegex, getPagination, getSort, paginated } from '../utils/helpers.js';
import { notify, notifyAdmins } from '../utils/notify.js';

const router = Router();

const toMinor = (amount) => Math.round(Number(amount) * 100);

function requireStripe() {
  if (!stripe) throw new AppError(503, 'Payment gateway is not configured');
}

/**
 * Single source of truth for confirming a payment.
 * - Always re-fetches the Checkout Session from Stripe (never trusts the browser).
 * - Validates amount, currency and metadata against our own records.
 * - Atomic, idempotent state transitions: a session / transaction is processed once only.
 */
export async function finalizeSession(sessionId) {
  requireStripe();
  const payment = await Payment.findOne({ sessionId });
  if (!payment) throw new AppError(404, 'Payment record not found');
  if (payment.status === 'PAID') return { status: 'PAID', payment, alreadyProcessed: true };

  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent.payment_method'] });

  const amountOk = session.amount_total === toMinor(payment.amount);
  const currencyOk = session.currency === payment.currency;
  const metaOk = session.metadata?.paymentId === String(payment._id) && session.metadata?.requestId === String(payment.request);
  if (!amountOk || !currencyOk || !metaOk) {
    await Payment.updateOne({ _id: payment._id, status: { $ne: 'PAID' } }, { status: 'FAILED', failureReason: 'Verification mismatch' });
    throw new AppError(400, 'Payment verification failed: transaction details do not match');
  }

  if (session.status === 'complete' && session.payment_status === 'paid') {
    const pi = session.payment_intent;
    const transactionId = typeof pi === 'string' ? pi : pi?.id;
    const pm = typeof pi === 'object' ? pi?.payment_method : null;
    const method = pm?.card ? `${pm.card.brand} •••• ${pm.card.last4}` : pm?.type || session.payment_method_types?.[0] || 'card';

    let updated;
    try {
      // Only one caller can flip PENDING -> PAID (prevents duplicate processing)
      updated = await Payment.findOneAndUpdate(
        { _id: payment._id, status: { $ne: 'PAID' } },
        { $set: { status: 'PAID', transactionId, method, paidAt: new Date(), failureReason: '' } },
        { new: true }
      );
    } catch (err) {
      if (err.code === 11000) throw new AppError(409, 'This request has already been paid or the transaction was already processed');
      throw err;
    }
    if (!updated) return { status: 'PAID', payment: await Payment.findById(payment._id), alreadyProcessed: true };

    const request = await CollectionRequest.findOneAndUpdate(
      { _id: payment.request, status: 'AWAITING_PAYMENT', paymentStatus: { $ne: 'PAID' } },
      {
        $set: { status: 'PAID', paymentStatus: 'PAID', paidAt: new Date() },
        $push: { statusHistory: { status: 'PAID', by: 'Stripe', note: `Transaction ${transactionId}`, at: new Date() } },
        $inc: { __v: 1 },
      },
      { new: true }
    );
    if (request) {
      await Promise.all([
        notify(request.customer.id, {
          title: 'Payment completed',
          message: `Payment of ${payment.amount} ${payment.currency.toUpperCase()} for ${request.requestNumber} was verified. Thank you!`,
          type: 'payment',
          link: `/dashboard/payments`,
        }),
        request.operator?.id &&
          notify(request.operator.id, {
            title: 'Payment received',
            message: `${request.requestNumber} is paid. Please record sorting & recycling.`,
            type: 'payment',
            link: `/operator/recycling`,
          }),
        notifyAdmins({ title: 'Payment received', message: `${request.requestNumber} paid (${payment.amount} ${payment.currency.toUpperCase()}).`, type: 'payment', link: `/admin/requests/${request._id}` }),
      ]);
    }
    return { status: 'PAID', payment: updated };
  }

  if (session.status === 'expired') {
    await markFailed(payment, 'FAILED', 'Checkout session expired');
    return { status: 'FAILED', payment: await Payment.findById(payment._id) };
  }

  return { status: 'PENDING', payment };
}

async function markFailed(payment, status, reason) {
  const res = await Payment.updateOne({ _id: payment._id, status: 'PENDING' }, { status, failureReason: reason });
  if (res.modifiedCount) {
    // A failed payment must never mark the request as paid
    await CollectionRequest.updateOne({ _id: payment.request, paymentStatus: { $ne: 'PAID' } }, { paymentStatus: 'FAILED' });
  }
}

/* --------------------------- Stripe webhook --------------------------- */
// Mounted with a raw body parser in index.js (signature verification needs raw bytes)
export const webhookRouter = Router();
webhookRouter.post('/', express.raw({ type: 'application/json' }), async (req, res) => {
  if (!stripe || !env.STRIPE_WEBHOOK_SECRET) return res.status(503).send('Webhook not configured');
  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }
  try {
    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.expired'].includes(event.type)) {
      await finalizeSession(event.data.object.id);
    }
  } catch (err) {
    console.error('[webhook]', err.message);
  }
  res.json({ received: true });
});

/* ------------------------------ API routes ----------------------------- */
router.use(verifyToken);

router.post('/checkout', requireRole('customer'), validate(checkoutSchema), async (req, res) => {
  requireStripe();
  const request = await CollectionRequest.findById(assertId(req.body.requestId, 'request'));
  if (!request) throw new AppError(404, 'Collection request not found');
  if (String(request.customer.id) !== req.user.id) throw new AppError(403, 'You can only pay for your own requests');
  if (request.paymentStatus === 'PAID' || (await Payment.exists({ request: request._id, status: 'PAID' }))) {
    throw new AppError(409, 'This request has already been paid');
  }
  if (request.status !== 'AWAITING_PAYMENT') throw new AppError(400, 'This request is not awaiting payment');
  if (!(request.finalFee > 0)) throw new AppError(400, 'Final fee has not been calculated yet');

  // Close previous attempts so the customer can never pay twice for the same request
  const pending = await Payment.find({ request: request._id, status: 'PENDING' });
  for (const p of pending) {
    const s = await stripe.checkout.sessions.retrieve(p.sessionId);
    if (s.payment_status === 'paid') {
      await finalizeSession(p.sessionId);
      throw new AppError(409, 'A previous payment attempt for this request has already succeeded');
    }
    if (s.status === 'open') await stripe.checkout.sessions.expire(p.sessionId);
    await Payment.updateOne({ _id: p._id, status: 'PENDING' }, { status: 'CANCELLED', failureReason: 'Superseded by a new attempt' });
  }

  const payment = new Payment({
    request: request._id,
    requestNumber: request.requestNumber,
    customer: req.user._id,
    customerName: req.user.name,
    amount: request.finalFee,
    currency: env.CURRENCY,
    sessionId: `pending_${request._id}_${Date.now()}`,
  });

  const session = await stripe.checkout.sessions.create(
    {
      mode: 'payment',
      customer_email: req.user.email,
      client_reference_id: String(request._id),
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: env.CURRENCY,
            unit_amount: toMinor(request.finalFee),
            product_data: {
              name: `Waste collection fee – ${request.requestNumber}`,
              description: request.items.map((i) => `${i.name}: ${i.actualWeight} kg × ${i.pricePerKg}/kg`).join(' | '),
            },
          },
        },
      ],
      metadata: { requestId: String(request._id), paymentId: String(payment._id), requestNumber: request.requestNumber },
      success_url: `${env.CLIENT_URL}/dashboard/payments/result?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${env.CLIENT_URL}/dashboard/payments/result?payment_id=${payment._id}&cancelled=1`,
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
    },
    { idempotencyKey: `checkout_${payment._id}` }
  );

  payment.sessionId = session.id;
  await payment.save();
  await CollectionRequest.updateOne({ _id: request._id, paymentStatus: { $ne: 'PAID' } }, { paymentStatus: 'PENDING' });

  res.status(201).json({ success: true, data: { url: session.url, sessionId: session.id } });
});

router.post('/verify', requireRole('customer'), validate(sessionSchema), async (req, res) => {
  const payment = await Payment.findOne({ sessionId: req.body.sessionId }).lean();
  if (!payment) throw new AppError(404, 'Payment not found');
  if (String(payment.customer) !== req.user.id) throw new AppError(403, 'Not your payment');
  const result = await finalizeSession(req.body.sessionId);
  res.json({ success: true, data: { status: result.status, payment: result.payment } });
});

router.post('/cancel', requireRole('customer'), validate(cancelPaymentSchema), async (req, res) => {
  requireStripe();
  const payment = await Payment.findById(req.body.paymentId);
  if (!payment) throw new AppError(404, 'Payment not found');
  if (String(payment.customer) !== req.user.id) throw new AppError(403, 'Not your payment');
  if (payment.status !== 'PENDING') return res.json({ success: true, data: { status: payment.status, payment } });

  const session = await stripe.checkout.sessions.retrieve(payment.sessionId);
  if (session.payment_status === 'paid') {
    // The gateway says it was paid - honour that instead of cancelling
    const result = await finalizeSession(payment.sessionId);
    return res.json({ success: true, data: { status: result.status, payment: result.payment } });
  }
  if (session.status === 'open') await stripe.checkout.sessions.expire(payment.sessionId);
  await markFailed(payment, 'CANCELLED', 'Cancelled by customer at checkout');
  res.json({ success: true, data: { status: 'CANCELLED', payment: await Payment.findById(payment._id) } });
});

router.get('/my', requireRole('customer'), async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = { customer: req.user._id };
  if (req.query.status && req.query.status !== 'ALL') filter.status = req.query.status;
  if (req.query.search) {
    const rx = { $regex: escapeRegex(req.query.search.trim()), $options: 'i' };
    filter.$or = [{ requestNumber: rx }, { transactionId: rx }];
  }
  const sort = getSort(req.query.sort, ['createdAt', 'amount', 'paidAt']);
  const [data, total] = await Promise.all([
    Payment.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Payment.countDocuments(filter),
  ]);
  res.json({ success: true, ...paginated(data, total, page, limit) });
});

router.get('/admin/all', requireRole('admin'), async (req, res) => {
  const { page, limit, skip } = getPagination(req.query);
  const filter = {};
  if (req.query.status && req.query.status !== 'ALL') filter.status = req.query.status;
  if (req.query.search) {
    const rx = { $regex: escapeRegex(req.query.search.trim()), $options: 'i' };
    filter.$or = [{ requestNumber: rx }, { transactionId: rx }, { customerName: rx }];
  }
  const sort = getSort(req.query.sort, ['createdAt', 'amount', 'paidAt']);
  const [data, total] = await Promise.all([
    Payment.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Payment.countDocuments(filter),
  ]);
  res.json({ success: true, ...paginated(data, total, page, limit) });
});

router.get('/:id', requireRole('customer', 'admin'), async (req, res) => {
  const payment = await Payment.findById(assertId(req.params.id, 'payment')).lean();
  if (!payment) throw new AppError(404, 'Payment not found');
  if (req.user.role === 'customer' && String(payment.customer) !== req.user.id) throw new AppError(403, 'Not your payment');
  const request = await CollectionRequest.findById(payment.request).select('requestNumber items status paymentStatus finalFee pickup').lean();
  res.json({ success: true, data: { ...payment, request } });
});

export default router;
