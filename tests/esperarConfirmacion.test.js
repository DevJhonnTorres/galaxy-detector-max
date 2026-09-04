import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { esperarConfirmacion } from '../src/walletConnect.js';

const payload = { txHash: '0xabc', orderId: 'pedido-1' };

beforeEach(() => {
  globalThis.fetch = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function respuesta(status, cuerpo) {
  return { ok: status >= 200 && status < 300, status, json: async () => cuerpo };
}

describe('esperarConfirmacion', () => {
  it('reintenta mientras la red no haya minado la transaccion', async () => {
    globalThis.fetch
      .mockResolvedValueOnce(respuesta(202, { pending: true }))
      .mockResolvedValueOnce(respuesta(202, { pending: true }))
      .mockResolvedValueOnce(respuesta(200, { ok: true, orderId: 'pedido-1' }));

    const resultado = await esperarConfirmacion(payload, { esperaMs: 0 });

    expect(resultado.ok).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
  });

  it('no reintenta un rechazo de la red: reintentar no lo va a arreglar', async () => {
    globalThis.fetch.mockResolvedValue(
      respuesta(400, { error: 'TX_REVERTED', message: 'Saldo insuficiente' }),
    );

    const resultado = await esperarConfirmacion(payload, { esperaMs: 0 });

    expect(resultado.error).toBe('Saldo insuficiente');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('se rinde tras agotar los intentos en vez de esperar para siempre', async () => {
    globalThis.fetch.mockResolvedValue(respuesta(202, { pending: true }));

    const resultado = await esperarConfirmacion(payload, { intentos: 3, esperaMs: 0 });

    expect(resultado.error).toContain('no confirmo');
    expect(globalThis.fetch).toHaveBeenCalledTimes(3);
  });

  it('informa cada espera para que el cliente vea que sigue vivo', async () => {
    globalThis.fetch
      .mockResolvedValueOnce(respuesta(202, { pending: true }))
      .mockResolvedValueOnce(respuesta(200, { ok: true }));
    const onEspera = vi.fn();

    await esperarConfirmacion(payload, { esperaMs: 0, onEspera });

    expect(onEspera).toHaveBeenCalledTimes(1);
  });
});
