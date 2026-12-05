import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stampServiceWorkerVersion, stampSocialMetaOrigin } from './postbuild-assets.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const distRoot = path.join(projectRoot, 'dist-fb');

try {
  process.chdir(projectRoot);
  process.env.DEPLOY_TARGET = 'firebase';
  process.env.VITE_PUBLIC_BASE = '/';
  await import('./run-vite-build.mjs');
  stampServiceWorkerVersion(distRoot, projectRoot);
  const customDomain = String(process.env.VITE_CUSTOM_DOMAIN || '').trim();
  const siteOrigin = String(process.env.VITE_SITE_ORIGIN || '').trim()
    || (customDomain ? `https://${customDomain}` : '');
  if (siteOrigin) {
    stampSocialMetaOrigin(distRoot, siteOrigin);
  }
} catch (error) {
  process.exit(error.status ?? 1);
}
