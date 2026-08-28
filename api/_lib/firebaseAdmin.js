import { initializeApp, cert, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue as _FieldValue } from 'firebase-admin/firestore';

function getFirebaseAdminApp() {
  const existing = getApps();
  if (existing.length > 0) return existing[0];

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT no esta configurado en las variables de entorno');
  }
  const serviceAccount = JSON.parse(raw);
  return initializeApp({ credential: cert(serviceAccount) });
}

export function getFirestoreDb() {
  return getFirestore(getFirebaseAdminApp());
}

export const FieldValue = _FieldValue;
