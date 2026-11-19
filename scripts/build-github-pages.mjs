import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getCustomDomain, getGitHubRepo, getPagesBasePath } from './github-pages-utils.mjs';
import { stampServiceWorkerVersion, stampSocialMetaOrigin } from './postbuild-assets.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const distRoot = path.join(projectRoot, 'dist-gh');
const { owner, repo } = getGitHubRepo();
const customDomain = getCustomDomain();
const basePath = getPagesBasePath({ repo, customDomain });

function syncStaticHostingFiles() {
  const redirect404Path = path.join(distRoot, '404.html');

  if (existsSync(redirect404Path)) {
    const redirectHtml = readFileSync(redirect404Path, 'utf8').replace(/__GH_PAGES_BASE_PATH__/g, basePath);
    writeFileSync(redirect404Path, redirectHtml);
  }

  if (customDomain) {
    writeFileSync(path.join(distRoot, 'CNAME'), `${customDomain}\n`);
  }

  stampServiceWorkerVersion(distRoot, projectRoot);
  const pagesSiteBase = customDomain
    ? `https://${customDomain}`
    : `https://${owner.toLowerCase()}.github.io${basePath.replace(/\/+$/u, '')}`;
  stampSocialMetaOrigin(distRoot, pagesSiteBase);
}

try {
  process.env.DEPLOY_TARGET = 'github-pages';
  process.env.VITE_GITHUB_PAGES_REPO = repo;
  process.env.GITHUB_REPOSITORY = `${owner}/${repo}`;
  process.env.VITE_CUSTOM_DOMAIN = customDomain;

  await import('./run-vite-build.mjs');

  syncStaticHostingFiles();
} catch (error) {
  process.exit(error.status ?? 1);
}
