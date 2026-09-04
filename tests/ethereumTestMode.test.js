import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { enModoPrueba, mensajeDePrueba } from '../api/_lib/ethereumTestMode.js';
import { testPaymentMessage } from '../src/walletConnect.js';

const original = { ...process.env };

beforeEach(() => {
  delete process.env.ETHEREUM_TEST_MODE;
  delete process.env.ETHEREUM_NETWORK;
});

afterEach(() => {
  process.env = { ...original };
});

describe('enModoPrueba', () => {
  it('esta apagado si nadie lo enciende', () => {
    expect(enModoPrueba()).toBe(false);
  });

  it('se enciende solo con el valor exacto, y en una testnet', () => {
    process.env.ETHEREUM_NETWORK = 'sepolia';
    process.env.ETHEREUM_TEST_MODE = 'true';
    expect(enModoPrueba()).toBe(true);
  });

  it('no lo encienden valores parecidos', () => {
    process.env.ETHEREUM_NETWORK = 'sepolia';
    for (const valor of ['1', 'yes', 'TRUE', 'si', '']) {
      process.env.ETHEREUM_TEST_MODE = valor;
      expect(enModoPrueba()).toBe(false);
    }
  });

  it('queda bloqueado en toda red con dinero real, aunque este encendido', () => {
    process.env.ETHEREUM_TEST_MODE = 'true';
    for (const red of ['mainnet', 'base', 'arbitrum', 'polygon']) {
      process.env.ETHEREUM_NETWORK = red;
      expect(enModoPrueba()).toBe(false);
    }
  });

  // Una red que nadie declaro como testnet se trata como red de verdad: es preferible
  // no poder probar a dar por pagado un pedido que nadie pago.
  it('bloquea tambien una red desconocida', () => {
    process.env.ETHEREUM_TEST_MODE = 'true';
    process.env.ETHEREUM_NETWORK = 'red-que-no-existe';
    expect(enModoPrueba()).toBe(false);
  });

  it('sin ETHEREUM_NETWORK asume produccion y no se enciende', () => {
    process.env.ETHEREUM_TEST_MODE = 'true';
    expect(enModoPrueba()).toBe(false);
  });

  it('sigue disponible en las testnets declaradas', () => {
    process.env.ETHEREUM_TEST_MODE = 'true';
    for (const red of ['sepolia', 'base-sepolia']) {
      process.env.ETHEREUM_NETWORK = red;
      expect(enModoPrueba()).toBe(true);
    }
  });
});

describe('mensajeDePrueba', () => {
  it('ata la firma a un pedido concreto', () => {
    expect(mensajeDePrueba('abc')).not.toBe(mensajeDePrueba('xyz'));
    expect(mensajeDePrueba('abc')).toContain('abc');
  });

  it('avisa que no transfiere fondos', () => {
    expect(mensajeDePrueba('abc')).toContain('no transfiere fondos');
  });

  // El navegador firma un texto y el servidor verifica otro que reconstruye por su
  // cuenta: si se separan aunque sea un caracter, toda firma valida se lee como falsa.
  it('coincide caracter por caracter con el que firma el navegador', () => {
    expect(mensajeDePrueba('pedido-1')).toBe(testPaymentMessage('pedido-1'));
  });
});
