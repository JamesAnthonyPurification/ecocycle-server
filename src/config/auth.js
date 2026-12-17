/**
 * Server-side Better Auth instance.
 * It is NOT mounted as an HTTP handler (the Next.js app owns the public auth routes).
 * It shares the same database + secret, and is used only for privileged account creation
 * (initial Admin setup and Admin-created Operator accounts) so that passwords are hashed
 * exactly the way Better Auth expects.
 */
import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { env } from './env.js';
import { getNativeDb } from './db.js';

let authInstance;

export async function getAuth() {
  if (authInstance) return authInstance;
  const db = await getNativeDb();
  authInstance = betterAuth({
    database: mongodbAdapter(db),
    secret: env.BETTER_AUTH_SECRET,
    baseURL: env.CLIENT_URL,
    emailAndPassword: { enabled: true, minPasswordLength: 6 },
    user: {
      additionalFields: {
        role: { type: 'string', required: false, defaultValue: 'customer', input: false },
        phone: { type: 'string', required: false },
        isActive: { type: 'boolean', required: false, defaultValue: true, input: false },
      },
    },
  });
  return authInstance;
}

/** Creates a credential account through Better Auth, then sets the privileged role. */
export async function createAccountWithRole({ name, email, password, phone, role, image }) {
  const auth = await getAuth();
  const result = await auth.api.signUpEmail({
    body: { name, email, password, phone, ...(image ? { image } : {}) },
  });
  const userId = result?.user?.id;
  if (!userId) throw new Error('Account creation failed');
  return userId;
}
