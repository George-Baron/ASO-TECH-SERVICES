// Wires the WMS API. server.js calls mountWms(pool, env, readBody) once.
import { makeRepo } from './repository.js';
import { makeAuth } from './auth.js';
import { makeServices } from './services.js';
import { makeRouter } from './router.js';
export function mountWms({ pool, env, readBody, verify, fetchImpl }) {
  const repo = makeRepo(pool);
  const authenticate = makeAuth({ supabaseUrl: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY, repo, verify, fetchImpl });
  return makeRouter({ authenticate, services: makeServices(repo), readBody });
}
