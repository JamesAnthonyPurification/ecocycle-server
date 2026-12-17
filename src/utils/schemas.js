import { z } from 'zod';

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const phone = z.string().trim().regex(/^\+?[0-9\s-]{8,16}$/, 'Enter a valid phone number');
const url = z.string().trim().url('Invalid image URL');
const optionalUrl = z.union([url, z.literal('')]).optional().default('');
const weight = z.coerce.number({ message: 'Weight must be a number' });

export const categorySchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(60),
  description: z.string().trim().min(10, 'Description must be at least 10 characters').max(600),
  image: url,
  pricePerKg: z.coerce.number().min(0, 'Price cannot be negative').max(100000),
  examples: z.array(z.string().trim().min(1)).max(20).optional().default([]),
  recyclable: z.boolean().optional().default(true),
  isActive: z.boolean().optional().default(true),
});
export const categoryUpdateSchema = categorySchema.partial();

export const areaSchema = z.object({
  name: z.string().trim().min(2, 'Area name is required').max(80),
  city: z.string().trim().min(2, 'City / district is required').max(80),
  description: z.string().trim().max(300).optional().default(''),
  isActive: z.boolean().optional().default(true),
});
export const areaUpdateSchema = areaSchema.partial();

export const centerSchema = z.object({
  name: z.string().trim().min(2, 'Name is required').max(100),
  address: z.string().trim().min(3, 'Address is required').max(200),
  city: z.string().trim().min(2, 'City is required').max(80),
  phone: z.string().trim().max(20).optional().default(''),
  isActive: z.boolean().optional().default(true),
});
export const centerUpdateSchema = centerSchema.partial();

export const operatorCreateSchema = z.object({
  name: z.string().trim().min(2, 'Full name is required').max(80),
  email: z.string().trim().toLowerCase().email('Invalid email'),
  phone,
  password: z.string().min(8, 'Temporary password must be at least 8 characters').max(64),
  image: optionalUrl,
});
export const operatorUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  phone: phone.optional(),
  image: optionalUrl,
  isActive: z.boolean().optional(),
});

export const profileUpdateSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80).optional(),
  phone: phone.optional(),
  address: z.string().trim().max(200).optional(),
  image: optionalUrl,
});

export const createRequestSchema = z.object({
  items: z
    .array(
      z.object({
        category: objectId,
        estimatedWeight: weight.min(0.5, 'Minimum estimated weight is 0.5 kg').max(5000, 'Maximum 5000 kg per category'),
        description: z.string().trim().max(300).optional().default(''),
        wasteImage: optionalUrl,
      })
    )
    .min(1, 'Select at least one waste category')
    .max(15),
  pickup: z.object({
    address: z.string().trim().min(5, 'Pickup address is required').max(250),
    area: objectId,
    preferredDate: z.coerce.date({ message: 'Invalid pickup date' }),
    timeSlot: z.string().trim().min(3, 'Select a time slot').max(40),
    instructions: z.string().trim().max(500).optional().default(''),
  }),
});

export const approveSchema = z.object({ operatorId: objectId });
export const rejectSchema = z.object({ reason: z.string().trim().min(5, 'Rejection reason must be at least 5 characters').max(500) });
export const cancelSchema = z.object({ reason: z.string().trim().max(500).optional().default('') });

export const scheduleSchema = z.object({
  date: z.coerce.date({ message: 'Invalid date' }),
  timeSlot: z.string().trim().min(3, 'Select a time slot').max(40),
});

export const collectSchema = z.object({
  items: z
    .array(z.object({ itemId: objectId, actualWeight: weight.min(0, 'Weight cannot be negative').max(10000) }))
    .min(1),
  proofImage: optionalUrl,
  notes: z.string().trim().max(1000).optional().default(''),
  collectedAt: z.coerce.date().optional(),
});

export const recyclingSchema = z.object({
  itemId: objectId,
  recyclableWeight: weight.min(0, 'Cannot be negative'),
  nonRecyclableWeight: weight.min(0, 'Cannot be negative'),
  recyclingCenterId: z.union([objectId, z.literal('')]).optional().default(''),
  processingNotes: z.string().trim().min(3, 'Processing notes are required').max(500),
});

export const checkoutSchema = z.object({ requestId: objectId });
export const cancelPaymentSchema = z.object({ paymentId: objectId });
export const sessionSchema = z.object({ sessionId: z.string().trim().min(10).max(255) });

export const chatSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'model']), text: z.string().trim().min(1).max(2000) }))
    .min(1)
    .max(30),
});
