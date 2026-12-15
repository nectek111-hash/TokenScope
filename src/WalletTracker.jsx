
import { useState } from "react";

const SOLANA_RPC = "https://solana-rpc.publicnode.com";
const DEX_API = "https://api.dexscreener.com";

const TOKEN_PROGRAMS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];

const panelStyle = {
  background: "#111321",
  border: "1px solid #383052",
  borderRadius: "14px",
  padding: "20px",
  minWidth: 0,
};

const mutedStyle = {
  color: "#999",
  fontSize: "13px",
};

const inputStyle = {
  width: "100%",
  minWidth: 0,
  boxSizing: "border-box",
  padding: "14px",
  borderRadius: "9px",
  border: "1px solid #68429b",
  background: "#090a13",
  color: "#fff",
  outline: "none",
};

const buttonStyle = {
  padding: "13px 20px",
  borderRadius: "9px",
  border: "none",
  background: "linear-gradient(135deg, #9333ea, #6b21a8)",
  color: "#fff",
  fontWeight: "700",
  cursor: "pointer",
};

function formatNumber(value, maximumFractionDigits = 5) {
  const number = Number(value);

  if (!Number.isFinite(number)) return "—";

  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits,
  }).format(number);
}

function formatMoney(value) {
  const number = Number(value);

  if (!Number.isFinite(number)) return "—";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: number < 0.01 ? 8 : 2,
  }).format(number);
}

function shortAddress(address) {
  if (!address) return "—";
  return `${address.slice(0, 5)}...${address.slice(-5)}`;
}

async function rpcRequest(method, params) {
  const response = await fetch(SOLANA_RPC, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method,
      params,
    }),
  });

  if (!response.ok) {
    throw new Error(`Solana RPC request failed (${response.status}).`);
  }

  const data = await response.json();

  if (data.error) {
    throw new Error(data.error.message || "Solana RPC error.");
  }

  return data.result;
}

async function fetchTokenPrices(addresses) {
  const priceMap = new Map();

  for (let index = 0; index < addresses.length; index += 30) {
    const batch = addresses.slice(index, index + 30);

    try {
      const response = await fetch(
        `${DEX_API}/tokens/v1/solana/${batch.map(encodeURIComponent).join(",")}`
      );

      if (!response.ok) continue;

      const pairs = await response.json();

      if (!Array.isArray(pairs)) continue;

      pairs.forEach((pair) => {
        const address = pair.baseToken?.address;
        const price = Number(pair.priceUsd);
        const liquidity = Number(pair.liquidity?.usd || 0);

        if (!address || !Number.isFinite(price)) return;

        const previous = priceMap.get(address);

        if (!previous || liquidity > previous.liquidity) {
          priceMap.set(address, {
            price,
            liquidity,
            name: pair.baseToken?.name || "Unknown token",
            symbol: pair.baseToken?.symbol || "—",
          });
        }
      });
    } catch {
      // Token balances remain visible if price data is unavailable.
    }
  }

  return priceMap;
}

async function fetchWalletData(address) {
  const [balance, tokenResults, signatures] = await Promise.all([
    rpcRequest("getBalance", [
      address,
      { commitment: "confirmed" },
    ]),

    Promise.allSettled(
      TOKEN_PROGRAMS.map((programId) =>
        rpcRequest("getTokenAccountsByOwner", [
          address,
          { programId },
          { encoding: "jsonParsed", commitment: "confirmed" },
        ])
      )
    ),

    rpcRequest("getSignaturesForAddress", [
      address,
      { limit: 10, commitment: "confirmed" },
    ]),
  ]);

  const solBalance = Number(balance.value || 0) / 1_000_000_000;

  const tokenAccounts = [];

  tokenResults.forEach((result) => {
    if (result.status !== "fulfilled") return;

    (result.value.value || []).forEach((account) => {
      const info = account.account?.data?.parsed?.info;

      if (!info?.mint) return;

      const amount = Number(
        info.tokenAmount?.uiAmountString ??
        info.tokenAmount?.uiAmount ??
        0
      );

      if (!Number.isFinite(amount) || amount <= 0) return;

      tokenAccounts.push({
        mint: info.mint,
        amount,
        decimals: info.tokenAmount?.decimals ?? 0,
        rawAmount: info.tokenAmount?.amount ?? "0",
      });
    });
  });

  const groupedTokens = new Map();

  tokenAccounts.forEach((token) => {
    const existing = groupedTokens.get(token.mint);

    if (existing) {
      existing.amount += token.amount;
    } else {
      groupedTokens.set(token.mint, { ...token });
    }
  });

  const tokens = [...groupedTokens.values()];
  const prices = await fetchTokenPrices(tokens.map((token) => token.mint));

  const pricedTokens = tokens.map((token) => {
    const priceInfo = prices.get(token.mint);

    return {
      ...token,
      name: priceInfo?.name || "Unknown token",
      symbol: priceInfo?.symbol || shortAddress(token.mint),
      price: priceInfo?.price ?? null,
      value: priceInfo ? token.amount * priceInfo.price : null,
    };
  });

  const solPriceInfo = await fetchTokenPrices([
    "So11111111111111111111111111111111111111112",
  ]);

  const solPrice =
    solPriceInfo.get(
      "So11111111111111111111111111111111111111112"
    )?.price ?? null;

  const tokenValue = pricedTokens.reduce(
    (sum, token) => sum + (token.value ?? 0),
    0
  );

  const totalValue =
    tokenValue + (solPrice !== null ? solBalance * solPrice : 0);

  return {
    address,
    solBalance,
    solPrice,
    solValue: solPrice !== null ? solBalance * solPrice : null,
    tokens: pricedTokens.sort(
      (a, b) => (b.value ?? -1) - (a.value ?? -1)
    ),
    signatures: Array.isArray(signatures) ? signatures : [],
    totalValue,
    hasCompletePrices:
      pricedTokens.every((token) => token.value !== null) &&
      solPrice !== null,
  };
}

function WalletTracker() {
  const [address, setAddress] = useState("");
  const [wallet, setWallet] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const trackWallet = async (event) => {
    event.preventDefault();

    const cleanAddress = address.trim();

    setError("");
    setWallet(null);

    if (
      cleanAddress.length < 32 ||
      cleanAddress.length > 44 ||
      !/^[1-9A-HJ-NP-Za-km-z]+$/.test(cleanAddress)
    ) {
      setError("Enter a valid Solana wallet address.");
      return;
    }

    setLoading(true);

    try {
      const result = await fetchWalletData(cleanAddress);
      setWallet(result);
    } catch (err) {
      setError(
        err.message || "Unable to retrieve wallet information."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <section
      id="wallet-tracker"
      style={{
        marginTop: "65px",
        marginBottom: "60px",
      }}
    >
      <div style={{ marginBottom: "22px" }}>
        <div
          style={{
            color: "#b794f4",
            fontSize: "11px",
            letterSpacing: "2px",
            fontWeight: "700",
          }}
        >
          ON-CHAIN INTELLIGENCE
        </div>

        <h2
          style={{
            color: "#eee",
            fontSize: "28px",
            margin: "9px 0",
          }}
        >
          Solana Wallet Tracker
        </h2>

        <p style={{ ...mutedStyle, lineHeight: "1.7" }}>
          Explore public Solana wallet balances, token holdings,
          estimated portfolio value and recent transactions.
        </p>
      </div>

      <form
        onSubmit={trackWallet}
        style={{
          ...panelStyle,
          display: "flex",
          gap: "12px",
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <input
          type="text"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          placeholder="Paste a Solana wallet address..."
          aria-label="Solana wallet address"
          autoComplete="off"
          spellCheck="false"
          style={{
            ...inputStyle,
            flex: "1 1 300px",
          }}
        />

        <button
          type="submit"
          disabled={loading}
          style={{
            ...buttonStyle,
            opacity: loading ? 0.6 : 1,
          }}
        >
          {loading ? "Scanning wallet..." : "Track wallet"}
        </button>
      </form>

      <p style={{ ...mutedStyle, marginTop: "12px" }}>
        <span style={{ color: "#4ade80" }}>●</span>{" "}
        Public address lookup only. No wallet connection or private keys.
      </p>

      {error && (
        <div
          role="alert"
          style={{
            marginTop: "18px",
            padding: "15px",
            borderRadius: "10px",
            background: "rgba(248,113,113,0.08)",
            border: "1px solid #7f3030",
            color: "#fca5a5",
          }}
        >
          {error}
        </div>
      )}

      {loading && (
        <div
          style={{
            ...panelStyle,
            marginTop: "20px",
            color: "#d8b4fe",
          }}
        >
          Scanning Solana Mainnet and retrieving wallet information...
        </div>
      )}

      {wallet && (
        <div style={{ marginTop: "25px" }}>
          <div
            style={{
              ...panelStyle,
              marginBottom: "15px",
            }}
          >
            <div style={{ ...mutedStyle, marginBottom: "9px" }}>
              TRACKED WALLET
            </div>

            <div
              style={{
                display: "flex",
                gap: "12px",
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <code
                style={{
                  color: "#d8b4fe",
                  overflowWrap: "anywhere",
                  fontSize: "13px",
                }}
              >
                {wallet.address}
              </code>

              <a
                href={`https://solscan.io/account/${wallet.address}`}
                target="_blank"
                rel="noreferrer"
                style={{
                  color: "#c084fc",
                  fontSize: "13px",
                  textDecoration: "none",
                }}
              >
                Open on Solscan ↗
              </a>
            </div>
          </div>

          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
              gap: "14px",
              marginBottom: "18px",
            }}
          >
            <article style={panelStyle}>
              <div style={mutedStyle}>SOL BALANCE</div>
              <h2 style={{ color: "#fff", margin: "12px 0 5px" }}>
                {formatNumber(wallet.solBalance, 6)} SOL
              </h2>
              <div style={mutedStyle}>
                {wallet.solValue === null
                  ? "SOL price unavailable"
                  : formatMoney(wallet.solValue)}
              </div>
            </article>

            <article style={panelStyle}>
              <div style={mutedStyle}>ESTIMATED PORTFOLIO VALUE</div>
              <h2 style={{ color: "#d8b4fe", margin: "12px 0 5px" }}>
                {wallet.hasCompletePrices
                  ? formatMoney(wallet.totalValue)
                  : "Partial estimate"}
              </h2>
              <div style={mutedStyle}>
                {wallet.hasCompletePrices
                  ? "Available market prices"
                  : "Some token prices are unavailable"}
              </div>
            </article>

            <article style={panelStyle}>
              <div style={mutedStyle}>TOKEN HOLDINGS</div>
              <h2 style={{ color: "#fff", margin: "12px 0 5px" }}>
                {wallet.tokens.length}
              </h2>
              <div style={mutedStyle}>Distinct token mints with balances</div>
            </article>

            <article style={panelStyle}>
              <div style={mutedStyle}>RECENT TRANSACTIONS</div>
              <h2 style={{ color: "#fff", margin: "12px 0 5px" }}>
                {wallet.signatures.length}
              </h2>
              <div style={mutedStyle}>Latest signatures retrieved</div>
            </article>
          </div>

          <article style={{ ...panelStyle, marginBottom: "18px" }}>
            <h3 style={{ color: "#d8b4fe", marginTop: 0 }}>
              Token holdings
            </h3>

            {wallet.tokens.length === 0 ? (
              <p style={mutedStyle}>
                No SPL token balances were found for this wallet.
              </p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table
                  style={{
                    width: "100%",
                    borderCollapse: "collapse",
                    minWidth: "550px",
                    textAlign: "left",
                  }}
                >
                  <thead>
                    <tr style={{ color: "#aaa", fontSize: "12px" }}>
                      <th style={{ padding: "12px 8px" }}>TOKEN</th>
                      <th style={{ padding: "12px 8px" }}>BALANCE</th>
                      <th style={{ padding: "12px 8px" }}>PRICE</th>
                      <th style={{ padding: "12px 8px" }}>VALUE</th>
                    </tr>
                  </thead>

                  <tbody>
                    {wallet.tokens.map((token) => (
                      <tr
                        key={token.mint}
                        style={{
                          borderTop: "1px solid #383052",
                          color: "#eee",
                        }}
                      >
                        <td style={{ padding: "14px 8px" }}>
                          <strong>{token.symbol}</strong>
                          <div style={{ ...mutedStyle, marginTop: "5px" }}>
                            {shortAddress(token.mint)}
                          </div>
                        </td>

                        <td style={{ padding: "14px 8px" }}>
                          {formatNumber(token.amount, 8)}
                        </td>

                        <td style={{ padding: "14px 8px" }}>
                          {token.price === null
                            ? "Unavailable"
                            : formatMoney(token.price)}
                        </td>

                        <td style={{ padding: "14px 8px" }}>
                          {token.value === null
                            ? "Unavailable"
                            : formatMoney(token.value)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>

          <article style={panelStyle}>
            <h3 style={{ color: "#d8b4fe", marginTop: 0 }}>
              Recent wallet activity
            </h3>

            {wallet.signatures.length === 0 ? (
              <p style={mutedStyle}>
                No recent transactions were returned.
              </p>
            ) : (
              <div>
                {wallet.signatures.map((transaction) => (
                  <div
                    key={transaction.signature}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "12px",
                      flexWrap: "wrap",
                      padding: "14px 0",
                      borderBottom: "1px solid #383052",
                    }}
                  >
                    <div>
                      <div
                        style={{
                          color: transaction.err ? "#f87171" : "#4ade80",
                          fontWeight: "700",
                          fontSize: "13px",
                        }}
                      >
                        {transaction.err ? "Failed" : "Successful"}
                      </div>

                      <div style={{ ...mutedStyle, marginTop: "5px" }}>
                        {transaction.blockTime
                          ? new Date(
                              transaction.blockTime * 1000
                            ).toLocaleString()
                          : "Time unavailable"}
                      </div>
                    </div>

                    <a
                      href={`https://solscan.io/tx/${transaction.signature}`}
                      target="_blank"
                      rel="noreferrer"
                      style={{
                        color: "#c084fc",
                        textDecoration: "none",
                        fontSize: "13px",
                      }}
                    >
                      {shortAddress(transaction.signature)} ↗
                    </a>
                  </div>
                ))}
              </div>
            )}
          </article>

          <p
            style={{
              ...mutedStyle,
              marginTop: "16px",
              lineHeight: "1.7",
            }}
          >
            Portfolio values are estimates based on available DEX Screener
            prices. Unpriced assets are excluded from the estimate.
            Transaction activity shows recent signatures, not a complete
            transaction history. Public RPC and price services may have
            rate limits or incomplete data.
          </p>
        </div>
      )}
    </section>
  );
}

export default WalletTracker;
