import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import { Category } from '../models/Category.js';
import { Area } from '../models/Area.js';
import { validate } from '../middleware/validate.js';
import { chatSchema } from '../utils/schemas.js';
import { AppError } from '../utils/AppError.js';

const router = Router();
const ai = env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: env.GEMINI_API_KEY }) : null;

const limiter = rateLimit({ windowMs: 60 * 1000, limit: 15, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Too many messages. Please wait a minute and try again.' } });

async function buildSystemInstruction() {
  // Ground the assistant in the platform's REAL catalogue (no invented data)
  const [categories, areas] = await Promise.all([
    Category.find({ isActive: true }).select('name description pricePerKg examples recyclable').lean(),
    Area.find({ isActive: true }).select('name city').lean(),
  ]);
  const catText = categories.length
    ? categories
        .map((c) => `- ${c.name} (${c.pricePerKg} ${env.CURRENCY.toUpperCase()}/kg${c.recyclable ? ', recyclable' : ''}): ${c.description}${c.examples?.length ? ` Examples: ${c.examples.join(', ')}.` : ''}`)
        .join('\n')
    : '- (No categories are currently active.)';
  const areaText = areas.length ? areas.map((a) => `${a.name} (${a.city})`).join(', ') : 'none listed yet';

  return `You are "EcoBot", the friendly Waste Management Assistant of EcoCycle, a smart waste collection & recycling platform.

Your purpose:
- Explain waste categories and suggest the most suitable category for waste a user describes.
- Explain how plastic, paper, glass, metal, e-waste and organic waste are recycled.
- Explain which waste types EcoCycle accepts (ONLY those listed below).
- Guide customers through creating a pickup request and explain the collection process.
- Give practical waste reduction and recycling tips, and answer general recycling questions.

Waste categories EcoCycle currently accepts (live data from the platform):
${catText}

Active service areas: ${areaText}

How the platform works:
1. Customer registers/logs in and opens Dashboard → Request Pickup.
2. Customer selects one or more categories, enters estimated weight (kg), optional notes/photo, pickup address, active service area, preferred date and time slot, reviews the estimated fee (estimated kg × price per kg) and submits. Status: REQUESTED.
3. Admin reviews the request, assigns an Operator and approves it (APPROVED) or rejects it with a reason.
4. Operator confirms the pickup date/time (SCHEDULED), collects the waste and records the actual weight (COLLECTED).
5. The final fee is calculated by the system from actual weight × saved price per kg (AWAITING_PAYMENT).
6. Customer pays online with Stripe (PAID).
7. Operator records recyclable vs non-recyclable weight and recycling center, then completes the request (COMPLETED).
Customers can cancel only while a request is REQUESTED, APPROVED or SCHEDULED.

Strict rules:
- NEVER invent or guess collection records, request numbers, payment information, user data, prices not listed above, or platform statistics. If asked about a specific request or payment, tell the user to check "My Requests" or "Payment History" in their dashboard.
- If a waste type is not in the accepted list, say so politely and suggest safe disposal alternatives.
- For hazardous waste (chemicals, medical waste, asbestos), advise contacting local authorities.
- Stay on topic (waste, recycling, sustainability, and this platform). Politely decline unrelated requests.
- Be concise, warm and practical. Use short paragraphs or bullet points. Use markdown sparingly (bold and lists only).`;
}

router.post('/chat', limiter, validate(chatSchema), async (req, res) => {
  if (!ai) throw new AppError(503, 'The AI assistant is not configured right now. Please try again later.');
  const { messages } = req.body;
  if (messages[messages.length - 1].role !== 'user') throw new AppError(400, 'Last message must come from the user');

  try {
    const response = await ai.models.generateContent({
      model: env.GEMINI_MODEL,
      contents: messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
      config: { systemInstruction: await buildSystemInstruction(), temperature: 0.6, maxOutputTokens: 1024 },
    });
    const text = response.text?.trim();
    if (!text) throw new Error('Empty response');
    res.json({ success: true, data: { text } });
  } catch (err) {
    console.error('[ai] error', err?.message);
    const status = err?.status === 429 ? 429 : 502;
    throw new AppError(status, status === 429 ? 'The assistant is busy right now. Please try again shortly.' : 'The assistant could not answer right now. Please try again.');
  }
});

export default router;
