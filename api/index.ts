/**
 * Vercel serverless entrypoint for @vyro/api.
 *
 * The function is mounted at `/api` by Vercel's file convention, so the web
 * app points API_INTERNAL_URL at `https://<api-project>.vercel.app/api` and
 * every request arrives with an `/api` prefix that `serverless.ts` strips.
 * All behaviour lives in apps/api/src/serverless.ts; this file is the mount.
 */
export { default } from '../apps/api/src/serverless';
