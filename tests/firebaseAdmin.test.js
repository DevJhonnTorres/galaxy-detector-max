import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockCert = vi.fn((sa) => ({ cert: sa }));
const mockInitializeApp = vi.fn((opts) => ({ app: true, opts }));
const mockGetApps = vi.fn(() => []);
const mockGetFirestore = vi.fn(() => ({ firestore: true }));

vi.mock('firebase-admin/app', () => ({
  initializeApp: (...args) => mockInitializeApp(...args),
  cert: (...args) => mockCert(...args),
  getApps: (...args) => mockGetApps(...args),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: (...args) => mockGetFirestore(...args),
  FieldValue: { serverTimestamp: () => 'SERVER_TS' },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  delete process.env.FIREBASE_SERVICE_ACCOUNT;
});

describe('getFirestoreDb', () => {
  it('lanza error claro si falta FIREBASE_SERVICE_ACCOUNT', async () => {
    const { getFirestoreDb } = await import('../api/_lib/firebaseAdmin.js');
    expect(() => getFirestoreDb()).toThrow(/FIREBASE_SERVICE_ACCOUNT/);
  });

  it('inicializa la app con la service account parseada', async () => {
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'demo' });
    const { getFirestoreDb } = await import('../api/_lib/firebaseAdmin.js');
    getFirestoreDb();
    expect(mockCert).toHaveBeenCalledWith({ project_id: 'demo' });
    expect(mockInitializeApp).toHaveBeenCalled();
    expect(mockGetFirestore).toHaveBeenCalled();
  });

  it('no reinicializa la app si ya existe una', async () => {
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'demo' });
    mockGetApps.mockReturnValue([{ existing: true }]);
    const { getFirestoreDb } = await import('../api/_lib/firebaseAdmin.js');
    getFirestoreDb();
    expect(mockInitializeApp).not.toHaveBeenCalled();
  });
});
