/**
 * Secure initial setup.
 *   npm run seed            -> creates the first Admin from ADMIN_* env vars (idempotent)
 *   npm run seed -- --demo  -> also creates demo categories, areas, recycling centers,
 *                              one demo Operator and one demo Customer
 * Admin accounts can ONLY be created through this server-side script (never via public signup).
 */
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDB } from '../config/db.js';
import { createAccountWithRole } from '../config/auth.js';
import { User } from '../models/User.js';
import { Category } from '../models/Category.js';
import { Area } from '../models/Area.js';
import { RecyclingCenter } from '../models/RecyclingCenter.js';

const withDemo = process.argv.includes('--demo');
const img = (name) => `${env.CLIENT_URL}/images/categories/${name}.svg`;

async function ensureUser({ name, email, password, phone, role }) {
  const existing = await User.findOne({ email: email.toLowerCase() });
  if (existing) {
    if (existing.role !== role) await User.updateOne({ _id: existing._id }, { $set: { role } });
    console.log(`  = ${role} exists: ${email}`);
    return existing._id;
  }
  const id = await createAccountWithRole({ name, email, password, phone });
  await User.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { role, isActive: true, phone } });
  console.log(`  + ${role} created: ${email}`);
  return id;
}

async function run() {
  await connectDB();

  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    throw new Error('Set ADMIN_EMAIL and ADMIN_PASSWORD in server/.env before running the seed');
  }
  if (env.ADMIN_PASSWORD.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters');

  console.log('Admin setup');
  await ensureUser({ name: env.ADMIN_NAME, email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD, phone: env.ADMIN_PHONE, role: 'admin' });

  if (withDemo) {
    console.log('Demo users');
    await ensureUser({ name: 'Rahim Operator', email: 'operator@ecocycle.com', password: 'EcoOperator#2026Go', phone: '01711111111', role: 'operator' });
    await ensureUser({ name: 'Karim Customer', email: 'customer@ecocycle.com', password: 'EcoCustomer#2026Go', phone: '01722222222', role: 'customer' });

    console.log('Categories');
    const categories = [
      { name: 'Plastic', image: img('plastic'), pricePerKg: 20, recyclable: true, description: 'PET bottles, containers, packaging and other rigid or flexible plastics that can be shredded and remade into new products.', examples: ['PET bottles', 'Food containers', 'Shampoo bottles', 'Plastic bags', 'Packaging film'] },
      { name: 'Paper & Cardboard', image: img('paper'), pricePerKg: 12, recyclable: true, description: 'Clean, dry paper and cardboard that is pulped and turned into recycled paper products.', examples: ['Newspapers', 'Cardboard boxes', 'Office paper', 'Magazines', 'Paper bags'] },
      { name: 'Glass', image: img('glass'), pricePerKg: 10, recyclable: true, description: 'Glass bottles and jars that can be crushed into cullet and melted into new glass endlessly.', examples: ['Beverage bottles', 'Food jars', 'Sauce bottles', 'Cosmetic jars'] },
      { name: 'Metal', image: img('metal'), pricePerKg: 25, recyclable: true, description: 'Aluminium and steel items that are melted down and reused with large energy savings.', examples: ['Aluminium cans', 'Tin cans', 'Scrap iron', 'Foil trays', 'Metal lids'] },
      { name: 'E-Waste', image: img('ewaste'), pricePerKg: 40, recyclable: true, description: 'Electronic devices containing valuable and hazardous materials that need specialised safe handling.', examples: ['Old phones', 'Chargers & cables', 'Keyboards', 'Small appliances', 'Batteries'] },
      { name: 'Organic Waste', image: img('organic'), pricePerKg: 8, recyclable: true, description: 'Biodegradable kitchen and garden waste that is composted into nutrient-rich soil.', examples: ['Vegetable peels', 'Food scraps', 'Garden leaves', 'Coffee grounds'] },
      { name: 'Textile', image: img('textile'), pricePerKg: 15, recyclable: true, description: 'Old clothes and fabrics that are reused, repurposed or recycled into fibre.', examples: ['Old clothes', 'Bed sheets', 'Curtains', 'Fabric scraps'] },
      { name: 'Mixed / General Waste', image: img('general'), pricePerKg: 6, recyclable: false, description: 'Non-recyclable household waste collected for safe, responsible disposal.', examples: ['Soiled packaging', 'Ceramics', 'Diapers', 'Mixed debris'] },
    ];
    for (const c of categories) {
      await Category.updateOne({ name: c.name }, { $setOnInsert: c }, { upsert: true });
    }

    console.log('Service areas');
    const areas = [
      { name: 'Gulshan', city: 'Dhaka', description: 'Gulshan 1 & 2, Baridhara and surrounding blocks.' },
      { name: 'Dhanmondi', city: 'Dhaka', description: 'Dhanmondi residential area and Kalabagan.' },
      { name: 'Mirpur', city: 'Dhaka', description: 'Mirpur sections 1–14 and Pallabi.' },
      { name: 'Uttara', city: 'Dhaka', description: 'Uttara sectors 1–18.' },
      { name: 'Agrabad', city: 'Chattogram', description: 'Agrabad commercial and residential area.' },
      { name: 'Zindabazar', city: 'Sylhet', description: 'Central Sylhet city.' },
    ];
    for (const a of areas) await Area.updateOne({ name: a.name, city: a.city }, { $setOnInsert: a }, { upsert: true });

    console.log('Recycling centers');
    const centers = [
      { name: 'GreenLoop Plastic Recovery', address: 'Tongi BSCIC, Plot 12', city: 'Gazipur', phone: '01800000001' },
      { name: 'PaperBack Mills', address: 'Kanchpur Industrial Zone', city: 'Narayanganj', phone: '01800000002' },
      { name: 'MetalWorks Smelting', address: 'Tejgaon I/A, Road 5', city: 'Dhaka', phone: '01800000003' },
      { name: 'SafeTech E-Waste Facility', address: 'Savar EPZ, Block C', city: 'Dhaka', phone: '01800000004' },
      { name: 'CompostCo Organics', address: 'Keraniganj', city: 'Dhaka', phone: '01800000005' },
    ];
    for (const c of centers) await RecyclingCenter.updateOne({ name: c.name }, { $setOnInsert: c }, { upsert: true });
  }

  console.log('Seed complete.');
}

run()
  .catch((err) => {
    console.error('Seed failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
    process.exit();
  });
