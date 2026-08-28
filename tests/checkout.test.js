import { describe, it, expect } from 'vitest';
import { validateCheckoutForm } from '../src/checkout.js';

describe('validateCheckoutForm', () => {
  it('acepta datos completos y validos', () => {
    const result = validateCheckoutForm({
      nombre: 'Ana', telefono: '3001234567', correo: 'ana@example.com',
      direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima',
    });
    expect(result.ok).toBe(true);
  });

  it('reporta error de correo invalido', () => {
    const result = validateCheckoutForm({
      nombre: 'Ana', telefono: '300', correo: 'no-es-correo',
      direccion: 'Calle 1', ciudad: 'Ibague', departamento: 'Tolima',
    });
    expect(result.ok).toBe(false);
    expect(result.errors.correo).toBeDefined();
  });

  it('reporta campos obligatorios faltantes', () => {
    const result = validateCheckoutForm({ nombre: '', telefono: '', correo: '', direccion: '', ciudad: '', departamento: '' });
    expect(result.ok).toBe(false);
    expect(Object.keys(result.errors)).toEqual(
      expect.arrayContaining(['nombre', 'telefono', 'correo', 'direccion', 'ciudad', 'departamento'])
    );
  });
});
