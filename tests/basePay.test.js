import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const getPaymentStatus = vi.fn();
vi.mock('@base-org/account', () => ({ getPaymentStatus }));

const { getBasePayConfig, isValidTxHash, verifyBasePayment } = await import('../api/_lib/basePay.js');

const RECIPIENT = '0x1111111111111111111111111111111111111111';
const TX = `0x${'a'.repeat(64)}`;
const env = { ...process.env };

beforeEach(() => {
  getPaymentStatus.mockReset();
  process.env.BASE_PAY_RECIPIENT = RECIPIENT;
  delete process.env.BASE_PAY_TESTNET;
});
afterEach(() => {
  process.env = { ...env };
});

describe('isValidTxHash', () => {
  it('acepta un hash de 32 bytes en hex', () => {
    expect(isValidTxHash(TX)).toBe(true);
  });

  it('rechaza cualquier otra cosa', () => {
    expect(isValidTxHash('0x123')).toBe(false);
    expect(isValidTxHash(`0x${'z'.repeat(64)}`)).toBe(false);
    expect(isValidTxHash(undefined)).toBe(false);
  });
});

describe('getBasePayConfig', () => {
  it('falla si falta la direccion que recibe los USDC', () => {
    delete process.env.BASE_PAY_RECIPIENT;
    expect(() => getBasePayConfig()).toThrow(/BASE_PAY_RECIPIENT/);
  });

  it('falla si la direccion no tiene formato de direccion Ethereum', () => {
    process.env.BASE_PAY_RECIPIENT = '0xabc';
    expect(() => getBasePayConfig()).toThrow(/direccion valida/);
  });

  it('usa la red de prueba salvo que se pida mainnet explicitamente', () => {
    expect(getBasePayConfig().testnet).toBe(true);
    process.env.BASE_PAY_TESTNET = 'true';
    expect(getBasePayConfig().testnet).toBe(true);
    process.env.BASE_PAY_TESTNET = 'false';
    expect(getBasePayConfig().testnet).toBe(false);
  });
});

describe('verifyBasePayment', () => {
  it('verifica contra el monto del pedido y la direccion del servidor', async () => {
    getPaymentStatus.mockResolvedValue({ status: 'completed', id: TX, message: 'ok' });

    const result = await verifyBasePayment({ txId: TX, expectedAmount: '75.00' });

    expect(result.status).toBe('completed');
    expect(getPaymentStatus).toHaveBeenCalledWith({
      id: TX,
      expectedPayment: { amount: '75.00', recipient: RECIPIENT },
      testnet: true,
    });
  });

  it('nunca toma el destinatario de quien llama', async () => {
    getPaymentStatus.mockResolvedValue({ status: 'completed', id: TX, message: 'ok' });

    await verifyBasePayment({
      txId: TX,
      expectedAmount: '75.00',
      recipient: '0x9999999999999999999999999999999999999999',
    });

    expect(getPaymentStatus.mock.calls[0][0].expectedPayment.recipient).toBe(RECIPIENT);
  });
});
