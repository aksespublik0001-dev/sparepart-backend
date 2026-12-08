import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';

dotenv.config();

function parseEnvFile(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const text = fs.readFileSync(path.join(process.cwd(), '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m || line.trim().startsWith('#')) continue;
      out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {
    /* .env tidak ada / tidak terbaca */
  }
  return out;
}

export function getDatabaseUrl(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const fromFile = parseEnvFile().DATABASE_URL;
  if (fromFile) {
    process.env.DATABASE_URL = fromFile;
    return fromFile;
  }
  throw new Error('DATABASE_URL tidak ditemukan di environment maupun file .env');
}