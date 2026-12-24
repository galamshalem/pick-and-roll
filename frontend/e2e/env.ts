import { fileURLToPath } from 'node:url';

export const WEB_URL = 'http://127.0.0.1:5217';
export const API_URL = 'http://127.0.0.1:8207';

/** Another copy of the backend can be tested, for example one that is broken on purpose. */
export const BACKEND_DIR =
  process.env.E2E_BACKEND_DIR || fileURLToPath(new URL('../../backend', import.meta.url));
