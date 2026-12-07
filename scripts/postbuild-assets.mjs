import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export function computeReleaseSwVersion(projectRoot) {
  const hash = createHash('sha256');
  const pkgPath = path.join(projectRoot, 'package.json');
  const manifestPath = path.join(projectRoot, 'public', 'score-library-manifest.json');

  if (existsSync(pkgPath)) {
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    hash.update(String(pkg.version || '1.0.0'));
  }
  if (existsSync(manifestPath)) {
    hash.update(readFileSync(manifestPath, 'utf8'));
  }
  return `v3-${hash.digest('hex').slice(0, 8)}`;
}

export function stampServiceWorkerVersion(distRoot, projectRoot) {
  const swPath = path.join(distRoot, 'sw.js');
  if (!existsSync(swPath)) {
    return null;
  }
  const version = computeReleaseSwVersion(projectRoot);
  const content = readFileSync(swPath, 'utf8');
  const updated = content.replace(
    /const SW_VERSION = ['"][^'"]+['"];/u,
    `const SW_VERSION = '${version}';`,
  );
  writeFileSync(swPath, updated, 'utf8');
  return version;
}

export function stampSocialMetaOrigin(distRoot, siteBaseUrl) {
  const indexPath = path.join(distRoot, 'index.html');
  if (!existsSync(indexPath) || !siteBaseUrl) {
    return;
  }
  const normalizedBase = String(siteBaseUrl).replace(/\/+$/u, '');
  const ogImageUrl = `${normalizedBase}/og-image.png`;
  const html = readFileSync(indexPath, 'utf8')
    .replace(
      /(<meta\s+property="og:image"\s+content=")[^"]+(")/iu,
      `$1${ogImageUrl}$2`,
    )
    .replace(
      /(<meta\s+name="twitter:image"\s+content=")[^"]+(")/iu,
      `$1${ogImageUrl}$2`,
    );
  writeFileSync(indexPath, html, 'utf8');
}
