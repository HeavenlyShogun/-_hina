const env = import.meta.env ?? {};

export const appId =
  typeof globalThis.__app_id !== 'undefined'
    ? globalThis.__app_id
    : env.VITE_APP_ID || 'universe-rhythm-recorder';

const firebaseConfigSource =
  typeof globalThis.__firebase_config !== 'undefined'
    ? globalThis.__firebase_config
    : env.VITE_FIREBASE_CONFIG || env.VITE_PUBLIC_FIREBASE_CONFIG;

export const initialAuthToken =
  typeof globalThis.__initial_auth_token !== 'undefined'
    ? globalThis.__initial_auth_token
    : null;

export const appCheckSiteKey =
  typeof globalThis.__app_check_site_key !== 'undefined'
    ? globalThis.__app_check_site_key
    : env.VITE_FIREBASE_APPCHECK_SITE_KEY || '';

const FIREBASE_REQUIRED_FIELDS = [
  'apiKey',
  'authDomain',
  'projectId',
  'storageBucket',
  'messagingSenderId',
  'appId',
];

const PLACEHOLDER_PATTERN = /^(?:your[_-]|<your|placeholder|example|demo[_-]|todo|changeme|xxx)/iu;

function isPlaceholderFirebaseValue(value) {
  const normalized = String(value ?? '').trim();
  if (!normalized) return true;
  if (PLACEHOLDER_PATTERN.test(normalized)) return true;
  if (/^YOUR_[A-Z0-9_]+$/u.test(normalized)) return true;
  if (normalized.includes('your-project.firebaseapp.com') || normalized.includes('your-project.firebasestorage.app')) {
    return true;
  }
  return false;
}

function readFirebaseConfigFromFields() {
  const fieldMap = {
    apiKey: env.VITE_FIREBASE_API_KEY || env.VITE_PUBLIC_FIREBASE_API_KEY,
    authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || env.VITE_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: env.VITE_FIREBASE_PROJECT_ID || env.VITE_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || env.VITE_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId:
      env.VITE_FIREBASE_MESSAGING_SENDER_ID || env.VITE_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: env.VITE_FIREBASE_APP_ID || env.VITE_PUBLIC_FIREBASE_APP_ID,
  };

  const hasAnyRealField = Object.values(fieldMap).some((val) => val && !isPlaceholderFirebaseValue(val));
  return hasAnyRealField ? fieldMap : null;
}

function parseFirebaseConfig(source) {
  if (!source) {
    return readFirebaseConfigFromFields();
  }

  let parsed = null;
  if (typeof source === 'object') {
    parsed = source;
  } else {
    try {
      parsed = JSON.parse(source);
    } catch (error) {
      console.warn('Firebase Init Error', error);
      return null;
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return null;
  }

  if (isPlaceholderFirebaseValue(parsed.apiKey) || isPlaceholderFirebaseValue(parsed.projectId)) {
    return readFirebaseConfigFromFields();
  }

  return parsed;
}

export function getFirebaseConfig() {
  return parseFirebaseConfig(firebaseConfigSource);
}

export function getFirebaseConfigError() {
  const firebaseConfig = getFirebaseConfig();

  if (!firebaseConfig) {
    if (firebaseConfigSource) {
      try {
        const rawParsed = typeof firebaseConfigSource === 'object'
          ? firebaseConfigSource
          : JSON.parse(firebaseConfigSource);
        if (rawParsed && (isPlaceholderFirebaseValue(rawParsed.apiKey) || isPlaceholderFirebaseValue(rawParsed.projectId))) {
          return '尚未填入有效的 Firebase 設定（目前為範例預設值），雲端曲庫已暫停，本機編輯與播放可正常使用。';
        }
      } catch {
        return 'VITE_FIREBASE_CONFIG 不是合法 JSON。請確認內容是單行 JSON，且欄位名稱與字串值都使用雙引號。';
      }
    }
    return '缺少 Firebase 設定。請在 .env 設定 `VITE_FIREBASE_CONFIG`，或改用 `VITE_FIREBASE_API_KEY` 等拆欄位變數。';
  }

  const missingFields = FIREBASE_REQUIRED_FIELDS.filter(
    (field) => !firebaseConfig[field] || isPlaceholderFirebaseValue(firebaseConfig[field]),
  );

  if (missingFields.length > 0) {
    return `Firebase config 缺少有效欄位：${missingFields.join(', ')}。`;
  }

  return null;
}
