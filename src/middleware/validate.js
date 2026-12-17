import { AppError } from '../utils/AppError.js';

/** Validates req.body (default) against a zod schema and replaces it with the parsed value. */
export const validate =
  (schema, source = 'body') =>
  (req, _res, next) => {
    const result = schema.safeParse(req[source] ?? {});
    if (!result.success) {
      const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      return next(new AppError(400, details[0]?.message || 'Validation failed', details));
    }
    if (source === 'body') req.body = result.data;
    else req.validated = result.data;
    next();
  };
