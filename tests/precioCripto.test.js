import { describe, it, expect, vi, beforeEach } from 'vitest';
import { importeACobrar, precioEthUsd, limpiarCachePrecio } from '../api/_lib/precioCripto.js';

const respuesta = (precio) => ({ ok: true, json: async () => ({ ethereum: { usd: precio } }) });

beforeEach(() => {
  limpiarCachePrecio();
});

describe('importeACobrar', () => {
  it('cobra una stablecoin al cambio guardado, sin consultar el mercado', async () => {
    const fetchImpl = vi.fn();
    const { cantidad } = await importeACobrar(3_000_000, 'USDC', { fetchImpl });

    // 3.000.000 COP a 3.000 por dolar -> 1.000 USDC
    expect(cantidad).toBe(1000);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('convierte a ETH con el precio del mercado', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respuesta(3000));
    const { cantidad } = await importeACobrar(3_000_000, 'ETH', { fetchImpl });

    // 3.000.000 COP -> 1.000 USD -> 0,3333 ETH a 3000 USD
    expect(cantidad).toBeCloseTo(0.333334, 5);
  });

  it('usa la tasa que el admin guardo, no la del codigo', async () => {
    const supabase = {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { value: '4000' } }) }) }),
      }),
    };
    const { cantidad } = await importeACobrar(3_000_000, 'USDC', { supabase });

    // A 4.000 por dolar son 750 USD, no los 1.000 que darian los 3.000 por defecto.
    expect(cantidad).toBe(750);
  });

  it('el precio de ETH cambia el importe: por eso no puede estar fijo', async () => {
    const caro = await importeACobrar(3_000_000, 'ETH', {
      fetchImpl: vi.fn().mockResolvedValue(respuesta(6000)),
    });
    limpiarCachePrecio();
    const barato = await importeACobrar(3_000_000, 'ETH', {
      fetchImpl: vi.fn().mockResolvedValue(respuesta(1500)),
    });

    expect(caro.cantidad).toBeLessThan(barato.cantidad);
  });

  it('rechaza una moneda que no esta en el catalogo', async () => {
    const { error } = await importeACobrar(3_000_000, 'DOGE');
    expect(error).toContain('no soportada');
  });
});

describe('precioEthUsd', () => {
  it('no inventa un precio cuando el servicio no responde', async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error('sin red'));
    const { precio, error } = await precioEthUsd({ fetchImpl });

    expect(precio).toBeUndefined();
    expect(error).toBeTruthy();
  });

  // Un cero convertiria el importe a cobrar en infinito, y un valor absurdo cobraria
  // de mas: ante un precio que no tiene sentido es mejor no cobrar que cobrar mal.
  it('rechaza un precio nulo, cero o no numerico', async () => {
    for (const malo of [0, -5, null, 'gratis', undefined]) {
      limpiarCachePrecio();
      const { error } = await precioEthUsd({
        fetchImpl: vi.fn().mockResolvedValue(respuesta(malo)),
      });
      expect(error).toBeTruthy();
    }
  });

  it('no cobra con un precio que el servicio devolvio como error HTTP', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) });
    const { error } = await precioEthUsd({ fetchImpl });
    expect(error).toBeTruthy();
  });

  it('reutiliza el precio reciente en vez de golpear la API en cada compra', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respuesta(3000));

    await precioEthUsd({ fetchImpl });
    await precioEthUsd({ fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('vuelve a consultar cuando el precio cacheado ya envejecio', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respuesta(3000));
    let t = 0;
    const ahora = () => t;

    await precioEthUsd({ fetchImpl, ahora });
    t = 120_000;
    await precioEthUsd({ fetchImpl, ahora });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
