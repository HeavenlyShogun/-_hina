import firebaseAppletConfig from '../../firebase-applet-config.json' with { type: 'json' };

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

const ENGLISH_PLACEHOLDER_PATTERN = /^(?:your[_-]|<[^>]+>|placeholder|example|sample[_-]|demo[_-]|todo|changeme|replace[_-]?me|insert[_-]?here|xxx|remixed-project-id)/iu;
const CHINESE_PLACEHOLDER_PATTERN = /(?:這裡|請貼|請填|填入|貼上|你的|範例|測試用|待補|預設值|請輸入|替換)/u;

export function isPlaceholderFirebaseValue(value) {
  const normalized = String(value ?? '').trim();
  if (!normalized) return true;
  if (ENGLISH_PLACEHOLDER_PATTERN.test(normalized)) return true;
  if (CHINESE_PLACEHOLDER_PATTERN.test(normalized)) return true;
  if (/^YOUR_[A-Z0-9_]+$/u.test(normalized)) return true;
  if (normalized.includes('your-project.firebaseapp.com') || normalized.includes('your-project.firebasestorage.app')) {
    return true;
  }
  return false;
}

const rawAppCheckSiteKey =
  typeof globalThis.__app_check_site_key !== 'undefined'
    ? globalThis.__app_check_site_key
    : env.VITE_FIREBASE_APPCHECK_SITE_KEY || firebaseAppletConfig?.recaptchaSiteKey || '';

export const appCheckSiteKey = isPlaceholderFirebaseValue(rawAppCheckSiteKey)
  ? ''
  : String(rawAppCheckSiteKey).trim();

export const FIREBASE_REQUIRED_FIELDS = Object.freeze([
  'apiKey',
  'authDomain',
  'projectId',
  'storageBucket',
  'messagingSenderId',
  'appId',
]);

function readFirebaseConfigFromFields(envMap = env) {
  const safeEnv = envMap && typeof envMap === 'object' ? envMap : {};
  const fieldMap = {
    apiKey: safeEnv.VITE_FIREBASE_API_KEY || safeEnv.VITE_PUBLIC_FIREBASE_API_KEY,
    authDomain: safeEnv.VITE_FIREBASE_AUTH_DOMAIN || safeEnv.VITE_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: safeEnv.VITE_FIREBASE_PROJECT_ID || safeEnv.VITE_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: safeEnv.VITE_FIREBASE_STORAGE_BUCKET || safeEnv.VITE_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId:
      safeEnv.VITE_FIREBASE_MESSAGING_SENDER_ID || safeEnv.VITE_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: safeEnv.VITE_FIREBASE_APP_ID || safeEnv.VITE_PUBLIC_FIREBASE_APP_ID,
    firestoreDatabaseId:
      safeEnv.VITE_FIREBASE_DATABASE_ID || safeEnv.VITE_PUBLIC_FIREBASE_DATABASE_ID || undefined,
  };

  const hasAnyValue = FIREBASE_REQUIRED_FIELDS.some((key) => String(fieldMap[key] ?? '').trim().length > 0);
  if (!hasAnyValue) return null;

  if (!fieldMap.firestoreDatabaseId) {
    delete fieldMap.firestoreDatabaseId;
  }
  return fieldMap;
}

function inspectFirebaseConfigCandidate(candidate) {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { valid: false, missingFields: [...FIREBASE_REQUIRED_FIELDS], placeholderFields: [] };
  }

  const missingFields = [];
  const placeholderFields = [];

  for (const field of FIREBASE_REQUIRED_FIELDS) {
    const raw = candidate[field];
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) {
      missingFields.push(field);
    } else if (isPlaceholderFirebaseValue(trimmed)) {
      placeholderFields.push(field);
      missingFields.push(field);
    }
  }

  return {
    valid: missingFields.length === 0,
    missingFields,
    placeholderFields,
  };
}

function getProvisionedAppletConfig() {
  if (!firebaseAppletConfig || typeof firebaseAppletConfig !== 'object') {
    return null;
  }
  const inspection = inspectFirebaseConfigCandidate(firebaseAppletConfig);
  return inspection.valid ? firebaseAppletConfig : null;
}

export function validateFirebaseConfig(source = firebaseConfigSource, envMap = env) {
  let candidate = null;

  if (source !== undefined && source !== null && String(source).trim() !== '') {
    if (typeof source === 'object' && !Array.isArray(source)) {
      candidate = source;
    } else if (typeof source === 'string') {
      const trimmedSource = source.trim();
      if (!trimmedSource.startsWith('{') && isPlaceholderFirebaseValue(trimmedSource)) {
        candidate = null;
      } else {
        try {
          const parsed = JSON.parse(trimmedSource);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return {
              config: null,
              error: 'VITE_FIREBASE_CONFIG 必須是 JSON 物件格式。',
            };
          }
          candidate = parsed;
        } catch (error) {
          console.warn('Firebase Init Error', error);
          return {
            config: null,
            error: 'VITE_FIREBASE_CONFIG 不是合法 JSON。請確認內容是單行 JSON，且欄位名稱與字串值都使用雙引號。',
          };
        }
      }
    }
  }

  if (candidate) {
    const inspection = inspectFirebaseConfigCandidate(candidate);
    if (inspection.valid) {
      return { config: candidate, error: null };
    }

    // Fallback to split env fields if the JSON config was only placeholder values
    const splitCandidate = readFirebaseConfigFromFields(envMap);
    if (splitCandidate) {
      const splitInspection = inspectFirebaseConfigCandidate(splitCandidate);
      if (splitInspection.valid) {
        return { config: splitCandidate, error: null };
      }
    }

    if (inspection.placeholderFields.length > 0 && inspection.placeholderFields.length === inspection.missingFields.length) {
      return {
        config: null,
        error: `尚未填入有效的 Firebase 設定（目前為範例預設值：${inspection.placeholderFields.join(', ')}），雲端曲庫已暫停，本機編輯與播放可正常使用。`,
      };
    }

    return {
      config: null,
      error: `Firebase config 缺少有效欄位：${inspection.missingFields.join(', ')}。`,
    };
  }

  const splitCandidate = readFirebaseConfigFromFields(envMap);
  if (splitCandidate) {
    const splitInspection = inspectFirebaseConfigCandidate(splitCandidate);
    if (splitInspection.valid) {
      return { config: splitCandidate, error: null };
    }
    if (splitInspection.placeholderFields.length > 0 && splitInspection.placeholderFields.length === splitInspection.missingFields.length) {
      return {
        config: null,
        error: `尚未填入有效的 Firebase 設定（目前為範例預設值：${splitInspection.placeholderFields.join(', ')}），雲端曲庫已暫停，本機編輯與播放可正常使用。`,
      };
    }
    return {
      config: null,
      error: `Firebase config 缺少有效欄位：${splitInspection.missingFields.join(', ')}。`,
    };
  }

  return {
    config: null,
    error: '缺少 Firebase 設定。請在 .env 設定 `VITE_FIREBASE_CONFIG`，或改用 `VITE_FIREBASE_API_KEY` 等拆欄位變數。',
  };
}

function resolveRuntimeFirebaseValidation() {
  const envResult = validateFirebaseConfig();
  if (envResult.config) {
    return envResult;
  }

  const appletConfig = getProvisionedAppletConfig();
  if (appletConfig) {
    return { config: appletConfig, error: null };
  }

  return envResult;
}

export function getFirebaseConfig() {
  return resolveRuntimeFirebaseValidation().config;
}

export function getFirebaseConfigError() {
  return resolveRuntimeFirebaseValidation().error;
}
