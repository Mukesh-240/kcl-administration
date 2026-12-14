// Picks the data source once: in-memory demo data, or the real Google Sheet.
import { demoStore } from './demo.ts';
import * as sheets from './sheets.ts';

export const DEMO = process.env.DEMO_MODE === 'true';
export const store = DEMO ? demoStore : sheets;
