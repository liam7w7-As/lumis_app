import type { NextFunction, Request, Response } from 'express';
import { ApiError } from './errorHandler';

export const REQUEST_SHAPE_LIMITS = {
  arrayLength: 2000,
  objectKeys: 128,
  depth: 32,
  nodes: 50_000,
} as const;

/** Zod 3 checks array .max() after parsing its elements (CVE-2023-54404).
 * Bound the entire input before validation or recursive offline hashing runs.
 * JSON byte limits still apply separately; a large base64 string is one node.
 * The node budget accommodates 2,000 complete catalog items plus 2,000 IDs.
 */
export function assertRequestShape(input: unknown): void {
  let nodes = 1;
  const pending: { value: unknown; depth: number }[] = [{ value: input, depth: 0 }];
  const reject = () => { throw new ApiError(413,
    'La solicitud contiene demasiados datos o niveles. Divide los registros en grupos más pequeños.',
    'REQUEST_STRUCTURE_TOO_LARGE'); };
  while (pending.length) {
    const { value, depth } = pending.pop()!;
    if (!value || typeof value !== 'object') continue;
    if (depth > REQUEST_SHAPE_LIMITS.depth) reject();
    const add = (entry: unknown) => {
      if (++nodes > REQUEST_SHAPE_LIMITS.nodes) reject();
      if (entry && typeof entry === 'object') pending.push({ value: entry, depth: depth + 1 });
    };
    if (Array.isArray(value)) {
      if (value.length > REQUEST_SHAPE_LIMITS.arrayLength) reject();
      for (const entry of value) add(entry);
    } else {
      let keys = 0;
      // Avoid allocating Object.entries/keys for an already oversized object.
      for (const key in value) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
        if (++keys > REQUEST_SHAPE_LIMITS.objectKeys) reject();
        add((value as Record<string, unknown>)[key]);
      }
    }
  }
}

export function requestShapeLimits(req: Request, res: Response, next: NextFunction): void {
  try {
    assertRequestShape(req.body);
    assertRequestShape(req.query);
    next();
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    next(error);
  }
}
