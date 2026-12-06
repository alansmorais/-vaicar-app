import dotenv from 'dotenv';
dotenv.config();

function parseNonNegativeNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === null || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return parsed;
}

function parseOptionalNonNegativeNumber(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === null || raw.trim() === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return undefined;
  return parsed;
}

export const config = {
  port: parseInt(process.env.PORT || '5001', 10),
  env: process.env.NODE_ENV || 'development',
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID || process.env.VITE_FIREBASE_PROJECT_ID || 'gen-lang-client-0068493335',
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
    apiKey: process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY || 'AIzaSyCFJDSCkR-U4c0wcgKlOUWAp1r-tE76R1U',
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || process.env.VITE_FIREBASE_STORAGE_BUCKET || 'gen-lang-client-0068493335.appspot.com',
  },
  jwtSecret: process.env.JWT_SECRET || process.env.SESSION_SECRET || 'vaicar-server-jwt-production-secret-2026-auth-prod',
  publicUrl: (process.env.PUBLIC_URL || 'https://vaicar.app').replace(/\/+$/, ''),
  email: {
    appsScriptUrl: process.env.APPS_SCRIPT_URL,
    smtpHost: process.env.SMTP_HOST,
    smtpPort: parseInt(process.env.SMTP_PORT || '587', 10),
    smtpUser: process.env.SMTP_USER,
    smtpPass: process.env.SMTP_PASS,
    from: process.env.EMAIL_FROM || 'VaiCar Notificações <nao-responda@vaicar.app>',
    adminNotificationEmails: process.env.ADMIN_NOTIFICATION_EMAILS || 'alanpkmorais@gmail.com',
  },
  googleMaps: {
    apiKey: process.env.GOOGLE_MAPS_KEY || process.env.VITE_GOOGLE_MAPS_KEY || '',
  },
  pickupFee: {
    enabled: process.env.PICKUP_FEE_ENABLED !== 'false',
    baseFee: parseNonNegativeNumber(process.env.PICKUP_BASE_FEE, 0),
    perKmRate: parseNonNegativeNumber(process.env.PICKUP_PER_KM_RATE, 0),
    perMinuteRate: parseNonNegativeNumber(process.env.PICKUP_PER_MINUTE_RATE, 0),
    freeDistanceKm: parseNonNegativeNumber(process.env.PICKUP_FREE_DISTANCE_KM, 0),
    minFee: parseNonNegativeNumber(process.env.PICKUP_MIN_FEE, 0),
    maxFee: parseOptionalNonNegativeNumber(process.env.PICKUP_MAX_FEE),
  },
  corsOrigin: process.env.CORS_ORIGIN || '*',
  testMode: process.env.NODE_ENV === 'production'
    ? (process.env.TEST_MODE === 'true' && process.env.FORCE_TEST_MODE === 'true')
    : (process.env.TEST_MODE === 'true' || process.env.ALLOW_ANY_LOCATION === 'true'),
};
