
# ☀️ TokenScope

### Discover. Track. Explore. The Solana token ecosystem.

TokenScope is a Solana token discovery dashboard designed to help users explore ecosystem tokens, monitor market activity, track tokens, and inspect token information through one interface.

🌐 **Live Demo:** https://tokenscope-61cee.web.app

📦 **GitHub:** https://github.com/nectek111-hash/TokenScope

---

## 🚀 Features

- **Token Discovery:** Explore Solana ecosystem tokens using live market data.
- **Market Monitoring:** View token market information and trading activity.
- **Automatic Refresh:** Refresh market data automatically.
- **Search & Filters:** Find tokens and narrow down discovery results.
- **Watchlist:** Keep track of tokens you want to monitor.
- **Token Details:** Inspect additional information about individual tokens.
- **Wallet Tracking:** Use the wallet-tracking functionality.
- **Token Safety Checks:** Inspect available SPL token mint information.
- **Solana Mainnet Connection:** Retrieve live network information through Solana RPC.
- **User Authentication:** Sign up and log in using Supabase Authentication.

## 📊 Data Sources

TokenScope uses:

- **GeckoTerminal API (CoinGecko):** Token and decentralized exchange market data.
- **DEX Screener API:** Additional token and market information.

GeckoTerminal data is used as a core part of the token discovery experience. DEX Screener provides an additional data source.

Market information is provided for research and discovery purposes. It should not be considered financial advice.

## ☀️ How Solana Is Used

TokenScope integrates with the Solana ecosystem through:

- Solana Mainnet RPC connectivity.
- Live network slot information.
- SPL token mint account information for token inspection.
- Wallet tracking functionality.

Solana integration helps connect market discovery with on-chain ecosystem information.

## 🛠️ Technology Stack

- React
- Vite
- JavaScript
- CSS
- GeckoTerminal API
- DEX Screener API
- Solana Web3.js
- Solana Mainnet RPC
- Supabase Authentication

## 💻 Run Locally

### 1. Clone the repository

```bash
git clone https://github.com/nectek111-hash/TokenScope.git
cd TokenScope
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create a `.env.local` file in the project root.

Copy the variables from `.env.example` and enter your own Supabase project details:

```dotenv
VITE_SUPABASE_URL=your_supabase_project_url
VITE_SUPABASE_PUBLISHABLE_KEY=your_supabase_publishable_key
```

Never publish private credentials or Supabase service-role keys.

### 4. Start the development server

```bash
npm run dev
```

### 5. Build for production

```bash
npm run build
```

## 🏗️ Hackathon Development

**Project started:** December 13, 2026

TokenScope was started from scratch during the CoinGecko × Superteam Long Tail hackathon period.

The project was developed as a Solana ecosystem analytics and token discovery dashboard, combining market data with Solana network integration.

## 🔐 Security

- Environment files containing local credentials are excluded from Git.
- Supabase credentials are configured through environment variables.
- Never share private keys, wallet recovery phrases, or service-role credentials.

## ⚠️ Disclaimer

TokenScope is an informational and educational tool. Token data may be delayed, incomplete, or inaccurate. Always do your own research before interacting with tokens or making financial decisions.

## 🙌 Acknowledgements

- CoinGecko / GeckoTerminal for market data.
- DEX Screener for additional market information.
- Solana for blockchain infrastructure.
- Supabase for authentication.
