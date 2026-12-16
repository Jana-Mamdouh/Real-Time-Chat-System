// Loads backend/.env before any other module reads process.env (e.g. the gateway's CORS option).
import { existsSync } from 'fs';
import { join } from 'path';

const file = join(process.cwd(), '.env');
if (existsSync(file)) process.loadEnvFile(file);
