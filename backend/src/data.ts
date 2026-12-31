import { join } from 'node:path';

/** Where reports and downloaded boundaries are kept. The command sets it to a folder in the user's home. */
export const DATA = process.env.WHATSELLS_DATA || join(import.meta.dirname, '..', 'data');
