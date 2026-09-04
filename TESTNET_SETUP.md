# Setup Sepolia Testnet + Vercel

## 1️⃣ Preparar MetaMask

```bash
# En MetaMask:
1. Abrir Settings → Networks → Add Network
2. Llenar:
   - Network name: Sepolia Testnet
   - RPC URL: https://rpc.sepolia.org
   - Chain ID: 11155111
   - Currency: ETH
   - Explorer: https://sepolia.etherscan.io
3. Guardar y cambiar a Sepolia
```

## 2️⃣ Obtener Sepolia ETH + USDC

### Sepolia ETH (gratuito):
```bash
# Ir a: https://sepoliafaucet.com
# Conectar MetaMask
# Recibir ~0.5 ETH gratis (1 vez cada 24h)
```

### Sepolia USDC:
```bash
# Opción 1: Bridge desde Ethereum testnet
# Usar: https://faucet.circle.com (Circle Testnet Faucet)
# Conectar con MetaMask Sepolia
# Recibir 100 USDC testnet

# Opción 2: Usar Aave Faucet
# https://testnet.aave.com/faucets
```

## 3️⃣ Configurar Variables en Vercel

```bash
vercel env pull  # Trae variables locales

# Editar .env.local:
ETHEREUM_NETWORK=sepolia
ETHEREUM_RPC_URL=https://rpc.sepolia.org
COMPANY_ETHEREUM_WALLET=0xTuWalletSepoliaAqui
USDC_ADDRESS=0x1c7D4B196Cb0C6f48759ceD837DFC6D7d57AC20C
```

Luego en Vercel dashboard:
```
Settings → Environment Variables → Agregar las 4 variables arriba
```

## 4️⃣ Deploy a Vercel

```bash
npm install
vercel deploy --prod
```

## 5️⃣ Testear en tu sitio

1. Ir a `/tienda/comprar.html`
2. Elegir "Ethereum (USDC)"
3. Conectar wallet (automáticamente agrega Sepolia si no está)
4. Hacer un pago de prueba
5. Verificar en: https://sepolia.etherscan.io

## 📊 Verificar transacción

Ir a Sepolia Etherscan:
```
https://sepolia.etherscan.io/tx/0x{txHash}
```

Deberías ver:
- From: Tu wallet MetaMask
- To: USDC contract (0x1c7D4B196Cb0C6f48759ceD837DFC6D7d57AC20C)
- Function: transfer
- To your company wallet: la dirección que configuraste

## 🔄 Pasar a Mainnet (cuando esté listo)

Cambiar solo 3 cosas:

```bash
# .env en Vercel:
ETHEREUM_NETWORK=mainnet
ETHEREUM_RPC_URL=https://eth.llamarpc.com
USDC_ADDRESS=0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48
COMPANY_ETHEREUM_WALLET=0xTuWalletEthereumRealAqui
```

¡Eso es! El código se adapta automáticamente.

## ⚠️ Seguridad

- [ ] Nunca commits `.env` con keys secretas
- [ ] La COMPANY_ETHEREUM_WALLET es pública (OK)
- [ ] El RPC URL es gratuito y público (OK)
- [ ] El frontend nunca toca dinero real, solo envía TX

## 🐛 Debugging

```bash
# Ver logs en Vercel:
vercel logs

# Testear localmente:
npm run dev

# Ver errores en MetaMask:
Abrir Developer Console (F12)
Ir a MetaMask extension → Background
Ver console
```
