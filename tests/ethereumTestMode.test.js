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

  it('se enciende solo con el valor exacto', () => {
    process.env.ETHEREUM_TEST_MODE = 'true';
    expect(enModoPrueba()).toBe(true);
  });

  it('no lo encienden valores parecidos', () => {
    for (const valor of ['1', 'yes', 'TRUE', 'si', '']) {
      process.env.ETHEREUM_TEST_MODE = valor;
      expect(enModoPrueba()).toBe(false);
    }
  });

  it('queda bloqueado en mainnet aunque este encendido', () => {
    process.env.ETHEREUM_TEST_MODE = 'true';
    process.env.ETHEREUM_NETWORK = 'mainnet';
    expect(enModoPrueba()).toBe(false);
  });

  it('sigue disponible en sepolia', () => {
    process.env.ETHEREUM_TEST_MODE = 'true';
    process.env.ETHEREUM_NETWORK = 'sepolia';
    expect(enModoPrueba()).toBe(true);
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
