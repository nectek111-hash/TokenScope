
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "./supabase";
import Auth from "./Auth.jsx";
import WalletTracker from "./WalletTracker.jsx";
import "./App.css";

const DEX_API = "https://api.dexscreener.com";
const GECKO_API = "https://api.geckoterminal.com/api/v2";
const SOLANA_RPC = "https://solana-rpc.publicnode.com";
const REFRESH_SECONDS = 60;
const WATCHLIST_STORAGE_KEY = "solana-radar-watchlist-v1";

const accountInputStyle = {
  display: "block",
  width: "100%",
  boxSizing: "border-box",
  padding: "12px",
  margin: "12px 0",
  borderRadius: "8px",
  border: "1px solid #68429b",
  background: "#090a13",
  color: "#fff",
};

const accountButtonStyle = {
  padding: "10px 16px",
  borderRadius: "8px",
  border: "none",
  background: "#7928ca",
  color: "#fff",
  fontWeight: "600",
  cursor: "pointer",
};

const detailButtonStyle = {
  padding: "7px 12px",
  borderRadius: "7px",
  border: "1px solid #68429b",
  background: "rgba(110, 50, 170, 0.2)",
  color: "#d8b4ff",
  cursor: "pointer",
  fontWeight: "600",
  whiteSpace: "nowrap",
};

const loadWatchlist = () => {
  try {
    const saved = localStorage.getItem(WATCHLIST_STORAGE_KEY);
    const parsed = saved ? JSON.parse(saved) : [];
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((address) => typeof address === "string")
        : []
    );
  } catch {
    return new Set();
  }
};

const numberOrNull = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const money = (value) => {
  const number = numberOrNull(value);
  if (number === null) return "—";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: number < 0.0001 ? 10 : number < 1 ? 6 : 2,
  }).format(number);
};

const compact = (value) => {
  const number = numberOrNull(value);
  if (number === null) return "—";

  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 2,
  }).format(number);
};

const percent = (value) => {
  const number = numberOrNull(value);
  return number === null ? "—" : `${number > 0 ? "+" : ""}${number.toFixed(2)}%`;
};

const shortTime = (value) => {
  if (!value) return "Not updated yet";

  return new Date(value).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
};

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.headers || {}),
    },
  });

  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json();
}

function bestPair(pairs) {
  return [...pairs].sort((a, b) => {
    const liquidityA = numberOrNull(a?.liquidity?.usd) || 0;
    const liquidityB = numberOrNull(b?.liquidity?.usd) || 0;
    const volumeA = numberOrNull(a?.volume?.h24) || 0;
    const volumeB = numberOrNull(b?.volume?.h24) || 0;

    return liquidityB - liquidityA || volumeB - volumeA;
  })[0];
}

function normalizeDexPair(pair) {
  const token = pair?.baseToken;
  const address = token?.address;

  if (!address || pair?.chainId !== "solana") return null;

  return {
    id: address,
    address,
    name: token.name || "Unknown token",
    symbol: token.symbol || "—",
    image: pair.info?.imageUrl || "",
    current_price: numberOrNull(pair.priceUsd),
    price_change_percentage_24h: numberOrNull(pair.priceChange?.h24),
    market_cap: numberOrNull(pair.marketCap) ?? numberOrNull(pair.fdv),
    total_volume: numberOrNull(pair.volume?.h24),
    liquidity: numberOrNull(pair.liquidity?.usd),
    pair_address: pair.pairAddress || "",
    dex_id: pair.dexId || "DEX",
    pair_url: pair.url || "",
    pair_created_at: numberOrNull(pair.pairCreatedAt),
    source: "DEX Screener",
  };
}

function normalizeGeckoPool(pool, included = []) {
  const attributes = pool?.attributes || {};
  const baseRelation = pool?.relationships?.base_token?.data?.id;
  const includedBase = included.find((item) => item.id === baseRelation);
  const baseAttributes = includedBase?.attributes || {};

  const address =
    baseAttributes.address ||
    (typeof baseRelation === "string"
      ? baseRelation.split("_").slice(1).join("_")
      : "");

  if (!address) return null;

  const createdAt = attributes.pool_created_at
    ? Date.parse(attributes.pool_created_at)
    : null;

  return {
    id: address,
    address,
    name: baseAttributes.name || attributes.name?.split(" / ")[0] || "Unknown token",
    symbol: baseAttributes.symbol || "—",
    image: "",
    current_price: numberOrNull(attributes.base_token_price_usd),
    price_change_percentage_24h: numberOrNull(attributes.price_change_percentage?.h24),
    market_cap: numberOrNull(attributes.market_cap_usd) ?? numberOrNull(attributes.fdv_usd),
    total_volume: numberOrNull(attributes.volume_usd?.h24),
    liquidity: numberOrNull(attributes.reserve_in_usd),
    pair_address: pool.id?.split("_").slice(1).join("_") || "",
    dex_id: "GeckoTerminal",
    pair_url: "",
    pair_created_at: Number.isFinite(createdAt) ? createdAt : null,
    source: "GeckoTerminal",
  };
}

async function fetchDiscoveryFeeds() {
  const results = await Promise.allSettled([
    fetchJson(`${GECKO_API}/networks/solana/new_pools?page=1&include=base_token`),
    fetchJson(`${GECKO_API}/networks/solana/trending_pools?duration=24h&include=base_token`),
    fetchJson(`${GECKO_API}/networks/solana/pools?include=base_token&page=1`),
    fetchJson(`${DEX_API}/token-profiles/latest/v1`),
  ]);

  const geckoPools = [];
  const profileAddresses = [];
  let geckoAvailable = false;
  let dexProfilesAvailable = false;

  const includedNew = [];
  const includedTrending = [];
  const includedTop = [];

  if (results[0].status === "fulfilled") {
    geckoAvailable = true;
    geckoPools.push(...(results[0].value.data || []));
    includedNew.push(...(results[0].value.included || []));
  }

  if (results[1].status === "fulfilled") {
    geckoAvailable = true;
    geckoPools.push(...(results[1].value.data || []));
    includedTrending.push(...(results[1].value.included || []));
  }

  if (results[2].status === "fulfilled") {
    geckoAvailable = true;
    geckoPools.push(...(results[2].value.data || []));
    includedTop.push(...(results[2].value.included || []));
  }

  if (results[3].status === "fulfilled" && Array.isArray(results[3].value)) {
    dexProfilesAvailable = true;

    results[3].value.forEach((profile) => {
      if (profile.chainId === "solana" && profile.tokenAddress) {
        profileAddresses.push(profile.tokenAddress);
      }
    });
  }

  const geckoIncluded = [
    ...includedNew,
    ...includedTrending,
    ...includedTop,
  ];

  const geckoTokens = geckoPools
    .map((pool) => normalizeGeckoPool(pool, geckoIncluded))
    .filter(Boolean);

  const uniqueAddresses = [...new Set([
    ...profileAddresses,
    ...geckoTokens.map((token) => token.address),
  ])];

  const dexPairs = [];

  for (let index = 0; index < uniqueAddresses.length; index += 30) {
    const batch = uniqueAddresses.slice(index, index + 30);
    if (!batch.length) continue;

    try {
      const pairs = await fetchJson(
        `${DEX_API}/tokens/v1/solana/${batch.map(encodeURIComponent).join(",")}`
      );

      if (Array.isArray(pairs)) dexPairs.push(...pairs);
    } catch {
      // Keep GeckoTerminal results if a DEX Screener batch is unavailable.
    }
  }

  const grouped = new Map();

  dexPairs.forEach((pair) => {
    if (pair.chainId !== "solana" || !pair.baseToken?.address) return;

    const address = pair.baseToken.address;

    if (!grouped.has(address)) grouped.set(address, []);
    grouped.get(address).push(pair);
  });

  const merged = new Map();

  geckoTokens.forEach((token) => {
    const existing = merged.get(token.address);

    if (!existing || (token.liquidity || 0) > (existing.liquidity || 0)) {
      merged.set(token.address, token);
    }
  });

  grouped.forEach((pairs, address) => {
    const normalized = normalizeDexPair(bestPair(pairs));
    if (!normalized) return;

    const existing = merged.get(address);

    merged.set(address, {
      ...existing,
      ...normalized,
      image: normalized.image || existing?.image || "",
      liquidity: normalized.liquidity ?? existing?.liquidity ?? null,
      market_cap: normalized.market_cap ?? existing?.market_cap ?? null,
      total_volume: normalized.total_volume ?? existing?.total_volume ?? null,
      price_change_percentage_24h:
        normalized.price_change_percentage_24h ??
        existing?.price_change_percentage_24h ??
        null,
    });
  });

  return {
    tokens: [...merged.values()].filter((token) => token.address),
    sources: {
      geckoAvailable,
      dexProfilesAvailable,
      dexPairsAvailable: dexPairs.length > 0,
    },
  };
}

async function checkTokenAuthorities(address) {
  const response = await fetchJson(SOLANA_RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getAccountInfo",
      params: [
        address,
        {
          encoding: "jsonParsed",
          commitment: "confirmed",
        },
      ],
    }),
  });

  if (response.error) {
    throw new Error(response.error.message || "Solana RPC error");
  }

  const account = response.result?.value;

  if (!account) {
    throw new Error("Token mint account was not found on Solana Mainnet.");
  }

  const parsed = account.data?.parsed;
  const info = parsed?.info;

  if (!info || !["mint", "token"].includes(parsed.type)) {
    throw new Error("This address could not be verified as a supported token mint.");
  }

  return {
    program: account.owner || "Unknown",
    mintAuthority: info.mintAuthority || null,
    freezeAuthority: info.freezeAuthority || null,
    supply: info.supply ?? null,
    decimals: info.decimals ?? null,
    initialized: info.isInitialized ?? null,
    tokenProgram: parsed.type,
  };
}

function AuthorityStatus({ authority, label }) {
  const active = Boolean(authority);

  return (
    <div style={{
      padding: "15px",
      borderRadius: "10px",
      background: "#090a13",
      border: "1px solid #383052",
      minWidth: 0,
    }}>
      <div style={{ color: "#b794f4", fontSize: "12px", marginBottom: "9px" }}>
        {label}
      </div>
      <strong style={{
        color: active ? "#fbbf24" : "#4ade80",
        fontSize: "15px",
      }}>
        {active ? "Active" : "Revoked"}
      </strong>
      <div style={{
        fontSize: "11px",
        color: "#aaa",
        marginTop: "8px",
        overflowWrap: "anywhere",
      }}>
        {authority || "No authority address"}
      </div>
    </div>
  );
}

function Dashboard({ session }) {
  const [tokens, setTokens] = useState([]);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState("liquidity_desc");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [networkStatus, setNetworkStatus] = useState("Checking");
  const [slot, setSlot] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [nextUpdate, setNextUpdate] = useState(REFRESH_SECONDS);
  const [activeFilter, setActiveFilter] = useState("all");
  const [watchlist, setWatchlist] = useState(loadWatchlist);
  const [loggingOut, setLoggingOut] = useState(false);

  const [showAccount, setShowAccount] = useState(false);
  const [profileUsername, setProfileUsername] = useState(
    session?.user?.user_metadata?.username ||
    session?.user?.email?.split("@")[0] ||
    "User"
  );
  const [newUsername, setNewUsername] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountMessage, setAccountMessage] = useState("");
  const [accountError, setAccountError] = useState("");

  const [selectedToken, setSelectedToken] = useState(null);
  const [tokenSafety, setTokenSafety] = useState(null);
  const [safetyLoading, setSafetyLoading] = useState(false);
  const [safetyError, setSafetyError] = useState("");
  const [copyMessage, setCopyMessage] = useState("");

  const refreshLock = useRef(false);
  const nextUpdateRef = useRef(REFRESH_SECONDS);

  const username = profileUsername;

  useEffect(() => {
    let active = true;

    const loadProfile = async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("username")
        .eq("id", session.user.id)
        .single();

      if (!active) return;

      if (error) {
        console.error("Could not load profile:", error.message);
        return;
      }

      if (data?.username) {
        setProfileUsername(data.username);
        setNewUsername(data.username);
      }
    };

    loadProfile();

    return () => {
      active = false;
    };
  }, [session.user.id]);

  const handleLogout = async () => {
    setLoggingOut(true);

    const { error } = await supabase.auth.signOut();

    if (error) {
      console.error("Logout failed:", error.message);
      alert("Unable to log out. Please try again.");
      setLoggingOut(false);
    }
  };

  const saveUsername = async () => {
    setAccountMessage("");
    setAccountError("");

    const cleanUsername = newUsername.trim();

    if (cleanUsername.length < 3) {
      setAccountError("Username must be at least 3 characters.");
      return;
    }

    setAccountLoading(true);

    try {
      const { error } = await supabase
        .from("profiles")
        .update({ username: cleanUsername })
        .eq("id", session.user.id);

      if (error) throw error;

      const { error: metadataError } = await supabase.auth.updateUser({
        data: { username: cleanUsername },
      });

      if (metadataError) throw metadataError;

      setProfileUsername(cleanUsername);
      setAccountMessage("Username updated successfully!");
    } catch (err) {
      setAccountError(
        err.code === "23505"
          ? "That username is already taken."
          : err.message || "Could not update username."
      );
    } finally {
      setAccountLoading(false);
    }
  };

  const changePassword = async () => {
    setAccountMessage("");
    setAccountError("");

    if (newPassword.length < 6) {
      setAccountError("Password must be at least 6 characters.");
      return;
    }

    setAccountLoading(true);

    try {
      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) throw error;

      setNewPassword("");
      setAccountMessage("Password changed successfully!");
    } catch (err) {
      setAccountError(err.message || "Could not change password.");
    } finally {
      setAccountLoading(false);
    }
  };

  const openTokenDetails = async (token) => {
    setSelectedToken(token);
    setTokenSafety(null);
    setSafetyError("");
    setSafetyLoading(true);
    setCopyMessage("");

    try {
      const result = await checkTokenAuthorities(token.address);
      setTokenSafety(result);
    } catch (err) {
      setSafetyError(
        err.message || "Unable to retrieve token authority information."
      );
    } finally {
      setSafetyLoading(false);
    }
  };

  const copyMintAddress = async () => {
    if (!selectedToken?.address) return;

    try {
      await navigator.clipboard.writeText(selectedToken.address);
      setCopyMessage("Mint address copied!");
    } catch {
      setCopyMessage("Clipboard unavailable. Select and copy the address manually.");
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(
        WATCHLIST_STORAGE_KEY,
        JSON.stringify([...watchlist])
      );
    } catch {
      // The app remains usable if browser storage is unavailable.
    }
  }, [watchlist]);

  const toggleWatchlist = useCallback((address) => {
    setWatchlist((current) => {
      const updated = new Set(current);

      if (updated.has(address)) {
        updated.delete(address);
      } else {
        updated.add(address);
      }

      return updated;
    });
  }, []);

  const checkSolana = useCallback(async () => {
    try {
      const data = await fetchJson(SOLANA_RPC, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "getSlot",
          params: [{ commitment: "confirmed" }],
        }),
      });

      if (data.error || typeof data.result !== "number") {
        throw new Error("Invalid RPC response");
      }

      setSlot(data.result);
      setNetworkStatus("Connected");
    } catch {
      setNetworkStatus("Unavailable");
    }
  }, []);

  const refreshAll = useCallback(async () => {
    if (refreshLock.current) return;

    refreshLock.current = true;
    setRefreshing(true);
    setError("");

    try {
      const [discovery] = await Promise.all([
        fetchDiscoveryFeeds(),
        checkSolana(),
      ]);

      if (!discovery.tokens.length) {
        throw new Error("The public DEX feeds returned no tokens. Please try refreshing.");
      }

      setTokens(discovery.tokens);

      const sourceNames = [
        discovery.sources.geckoAvailable ? "GeckoTerminal" : null,
        discovery.sources.dexPairsAvailable ? "DEX Screener" : null,
        discovery.sources.dexProfilesAvailable ? "DEX profiles" : null,
      ].filter(Boolean);

      setWarning(
        sourceNames.length
          ? `Discovery feeds: ${sourceNames.join(" + ")}. Results cover tokens found by these public feeds, not every Solana mint.`
          : "Some discovery feeds were unavailable. Showing the data sources that responded."
      );

      setLastUpdated(new Date().toISOString());
    } catch (err) {
      setError(err.message || "Unable to load token data.");
    } finally {
      setLoading(false);
      setRefreshing(false);
      refreshLock.current = false;
      nextUpdateRef.current = REFRESH_SECONDS;
      setNextUpdate(REFRESH_SECONDS);
    }
  }, [checkSolana]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (!autoRefresh) return undefined;

    const timer = setInterval(() => {
      if (document.visibilityState === "visible" && !refreshLock.current) {
        refreshAll();
      }
    }, REFRESH_SECONDS * 1000);

    const countdown = setInterval(() => {
      if (document.visibilityState !== "visible" || refreshLock.current) return;

      nextUpdateRef.current = Math.max(0, nextUpdateRef.current - 1);
      setNextUpdate(nextUpdateRef.current);
    }, 1000);

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        nextUpdateRef.current = REFRESH_SECONDS;
        setNextUpdate(REFRESH_SECONDS);
      }
    };

    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(timer);
      clearInterval(countdown);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [autoRefresh, refreshAll]);

  const filteredTokens = useMemo(() => {
    const query = search.trim().toLowerCase();

    const result = tokens.filter((token) => {
      const matchesSearch =
        !query ||
        token.name?.toLowerCase().includes(query) ||
        token.symbol?.toLowerCase().includes(query) ||
        token.address?.toLowerCase().includes(query);

      if (!matchesSearch) return false;

      if (activeFilter === "watchlist") return watchlist.has(token.address);
      if (activeFilter === "gainers") return (token.price_change_percentage_24h ?? 0) > 0;
      if (activeFilter === "losers") return (token.price_change_percentage_24h ?? 0) < 0;

      if (activeFilter === "new") {
        return token.pair_created_at &&
          Date.now() - token.pair_created_at < 7 * 86400000;
      }

      return true;
    });

    result.sort((a, b) => {
      const value = (token, key) => numberOrNull(token[key]) ?? 0;

      switch (sortBy) {
        case "liquidity_asc":
          return value(a, "liquidity") - value(b, "liquidity");
        case "volume_desc":
          return value(b, "total_volume") - value(a, "total_volume");
        case "change_desc":
          return value(b, "price_change_percentage_24h") -
            value(a, "price_change_percentage_24h");
        case "change_asc":
          return value(a, "price_change_percentage_24h") -
            value(b, "price_change_percentage_24h");
        case "market_cap_desc":
          return value(b, "market_cap") - value(a, "market_cap");
        case "name_asc":
          return (a.name || "").localeCompare(b.name || "");
        default:
          return value(b, "liquidity") - value(a, "liquidity");
      }
    });

    return result;
  }, [tokens, search, sortBy, activeFilter, watchlist]);

  const gainers = useMemo(
    () => [...tokens]
      .filter((token) => token.price_change_percentage_24h !== null)
      .sort((a, b) =>
        (b.price_change_percentage_24h || 0) -
        (a.price_change_percentage_24h || 0)
      )
      .slice(0, 5),
    [tokens]
  );

  const losers = useMemo(
    () => [...tokens]
      .filter((token) => token.price_change_percentage_24h !== null)
      .sort((a, b) =>
        (a.price_change_percentage_24h || 0) -
        (b.price_change_percentage_24h || 0)
      )
      .slice(0, 5),
    [tokens]
  );

  const highestVolume = useMemo(
    () => [...tokens]
      .sort((a, b) => (b.total_volume || 0) - (a.total_volume || 0))
      .slice(0, 5),
    [tokens]
  );

  const stats = useMemo(() => ({
    marketCap: tokens.reduce((sum, token) => sum + (token.market_cap || 0), 0),
    volume: tokens.reduce((sum, token) => sum + (token.total_volume || 0), 0),
    liquidity: tokens.reduce((sum, token) => sum + (token.liquidity || 0), 0),
    gainers: tokens.filter(
      (token) => (token.price_change_percentage_24h || 0) > 0
    ).length,
  }), [tokens]);

  const renderMoverList = (items, kind) => (
    <div className="mover-list">
      {items.length ? items.map((token) => (
        <a
          className="mover-row"
          href={token.pair_url || `https://dexscreener.com/solana/${token.address}`}
          target="_blank"
          rel="noreferrer"
          key={`${kind}-${token.address}`}
        >
          <div className="mover-identity">
            {token.image
              ? <img src={token.image} alt="" className="mover-image" />
              : <span className="token-fallback">{token.symbol?.slice(0, 1) || "?"}</span>}

            <div>
              <strong>{token.name}</strong>
              <span>{token.symbol?.toUpperCase()}</span>
            </div>
          </div>

          <div className="mover-value">
            <strong className={
              kind === "volume"
                ? ""
                : token.price_change_percentage_24h >= 0
                  ? "positive"
                  : "negative"
            }>
              {kind === "volume"
                ? `$${compact(token.total_volume)}`
                : percent(token.price_change_percentage_24h)}
            </strong>
            <span>{kind === "volume" ? "24h volume" : money(token.current_price)}</span>
          </div>
        </a>
      )) : <p className="muted">Market data will appear here.</p>}
    </div>
  );

  return (
    <div className="app-shell" id="home">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />

      <header className="topbar">
        <a className="brand" href="#home" aria-label="TokenScope home">
          <span className="brand-mark">T</span>
          <span className="brand-name">TOKEN<span>SCOPE</span></span>
        </a>

        <nav className="top-nav">
          <a className="active" href="#market">Markets</a>
          <a href="#intelligence">Analytics</a>
          <a href="#network">Network</a>
          <a href="#wallet-tracker">Wallet Tracker</a>
        </nav>

        <div className="header-status">
          <span className={`status-dot ${networkStatus === "Connected" ? "online" : ""}`} />
          <span>{networkStatus === "Connected" ? "Solana live" : networkStatus}</span>
        </div>

        <div style={{
          display: "flex",
          alignItems: "center",
          gap: "12px",
          marginLeft: "18px",
          flexWrap: "wrap",
        }}>
          <div style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            color: "#d8c6ff",
            fontSize: "13px",
          }}>
            <span style={{
              width: "28px",
              height: "28px",
              borderRadius: "50%",
              display: "grid",
              placeItems: "center",
              background: "linear-gradient(135deg, #9333ea, #5b21b6)",
              color: "#ffffff",
              fontWeight: "700",
            }}>
              {username.charAt(0).toUpperCase()}
            </span>
            <span>{username}</span>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowAccount((value) => !value);
              setAccountMessage("");
              setAccountError("");
            }}
            style={{
              padding: "9px 15px",
              borderRadius: "9px",
              border: "1px solid #68429b",
              background: showAccount ? "#4c1d75" : "rgba(110, 50, 170, 0.18)",
              color: "#e9d5ff",
              fontWeight: "600",
              cursor: "pointer",
            }}
          >
            Account
          </button>

          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            style={{
              padding: "9px 15px",
              borderRadius: "9px",
              border: "1px solid #68429b",
              background: "rgba(110, 50, 170, 0.18)",
              color: "#e9d5ff",
              fontWeight: "600",
              cursor: loggingOut ? "wait" : "pointer",
              opacity: loggingOut ? 0.6 : 1,
            }}
          >
            {loggingOut ? "Logging out..." : "Log out"}
          </button>
        </div>
      </header>

      <main className="main-content">
        {showAccount && (
          <section style={{
            maxWidth: "650px",
            margin: "25px auto",
            padding: "28px",
            background: "#111321",
            border: "1px solid #68429b",
            borderRadius: "16px",
            color: "#eee",
            boxShadow: "0 15px 50px rgba(0,0,0,0.25)",
          }}>
            <div style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}>
              <div>
                <div style={{ color: "#b794f4", fontSize: "12px", letterSpacing: "2px" }}>
                  TOKENSCOPE PROFILE
                </div>
                <h2 style={{ color: "#d8b4fe", marginTop: "8px" }}>My Account</h2>
              </div>

              <button
                type="button"
                onClick={() => setShowAccount(false)}
                aria-label="Close account"
                style={{
                  background: "transparent",
                  border: "none",
                  color: "#fff",
                  fontSize: "26px",
                  cursor: "pointer",
                }}
              >
                ×
              </button>
            </div>

            <div style={{
              background: "#090a13",
              padding: "16px",
              borderRadius: "10px",
              marginTop: "15px",
              lineHeight: "1.9",
            }}>
              <p><strong>Username:</strong> {profileUsername}</p>
              <p><strong>Email:</strong> {session.user.email}</p>
              <p>
                <strong>Account created:</strong>{" "}
                {session.user.created_at
                  ? new Date(session.user.created_at).toLocaleDateString()
                  : "Unavailable"}
              </p>
            </div>

            <hr style={{ borderColor: "#383052", margin: "22px 0" }} />

            <h3>Change username</h3>
            <input
              type="text"
              value={newUsername}
              onChange={(event) => setNewUsername(event.target.value)}
              placeholder="Enter a new username"
              minLength={3}
              maxLength={30}
              style={accountInputStyle}
            />

            <button
              type="button"
              onClick={saveUsername}
              disabled={accountLoading}
              style={{
                ...accountButtonStyle,
                opacity: accountLoading ? 0.6 : 1,
              }}
            >
              {accountLoading ? "Saving..." : "Save username"}
            </button>

            <hr style={{ borderColor: "#383052", margin: "22px 0" }} />

            <h3>Change password</h3>
            <input
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="New password (minimum 6 characters)"
              minLength={6}
              style={accountInputStyle}
            />

            <button
              type="button"
              onClick={changePassword}
              disabled={accountLoading}
              style={{
                ...accountButtonStyle,
                opacity: accountLoading ? 0.6 : 1,
              }}
            >
              {accountLoading ? "Updating..." : "Update password"}
            </button>

            {accountMessage && (
              <p style={{ color: "#4ade80", marginTop: "18px" }}>
                {accountMessage}
              </p>
            )}

            {accountError && (
              <p style={{ color: "#f87171", marginTop: "18px" }}>
                {accountError}
              </p>
            )}
          </section>
        )}

        {selectedToken && (
          <div
            role="presentation"
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                setSelectedToken(null);
              }
            }}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 1000,
              background: "rgba(0,0,0,0.78)",
              display: "grid",
              placeItems: "center",
              padding: "16px",
              overflowY: "auto",
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="token-details-title"
              style={{
                width: "100%",
                maxWidth: "720px",
                maxHeight: "90vh",
                overflowY: "auto",
                boxSizing: "border-box",
                background: "#111321",
                border: "1px solid #68429b",
                borderRadius: "18px",
                padding: "25px",
                color: "#eee",
                boxShadow: "0 20px 70px rgba(0,0,0,0.55)",
              }}
            >
              <div style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-start",
                gap: "15px",
              }}>
                <div style={{ display: "flex", gap: "13px", alignItems: "center" }}>
                  {selectedToken.image ? (
                    <img
                      src={selectedToken.image}
                      alt=""
                      style={{
                        width: "48px",
                        height: "48px",
                        borderRadius: "50%",
                        objectFit: "cover",
                      }}
                    />
                  ) : (
                    <span className="token-fallback" style={{
                      width: "48px",
                      height: "48px",
                      fontSize: "20px",
                    }}>
                      {selectedToken.symbol?.slice(0, 1) || "?"}
                    </span>
                  )}

                  <div>
                    <div style={{
                      color: "#b794f4",
                      fontSize: "11px",
                      letterSpacing: "2px",
                    }}>
                      TOKEN INTELLIGENCE
                    </div>
                    <h2 id="token-details-title" style={{
                      margin: "5px 0",
                      color: "#e9d5ff",
                    }}>
                      {selectedToken.name}
                    </h2>
                    <span style={{ color: "#aaa", fontSize: "13px" }}>
                      {selectedToken.symbol?.toUpperCase()}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedToken(null)}
                  aria-label="Close token details"
                  style={{
                    border: "none",
                    background: "transparent",
                    color: "#fff",
                    fontSize: "28px",
                    cursor: "pointer",
                  }}
                >
                  ×
                </button>
              </div>

              <div style={{
                marginTop: "22px",
                padding: "15px",
                borderRadius: "10px",
                background: "#090a13",
                border: "1px solid #383052",
              }}>
                <div style={{
                  color: "#b794f4",
                  fontSize: "11px",
                  marginBottom: "8px",
                }}>
                  SOLANA MINT ADDRESS
                </div>
                <div style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "10px",
                  flexWrap: "wrap",
                }}>
                  <code style={{
                    flex: "1",
                    minWidth: "180px",
                    overflowWrap: "anywhere",
                    color: "#e9d5ff",
                    fontSize: "12px",
                  }}>
                    {selectedToken.address}
                  </code>
                  <button
                    type="button"
                    onClick={copyMintAddress}
                    style={detailButtonStyle}
                  >
                    Copy address
                  </button>
                </div>
                {copyMessage && (
                  <p style={{ color: "#4ade80", fontSize: "12px", marginBottom: 0 }}>
                    {copyMessage}
                  </p>
                )}
              </div>

              <h3 style={{ color: "#d8b4fe", marginTop: "25px" }}>
                Market overview
              </h3>

              <div style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))",
                gap: "10px",
              }}>
                {[
                  ["Current price", money(selectedToken.current_price)],
                  ["24h change", percent(selectedToken.price_change_percentage_24h)],
                  ["Market cap / FDV", money(selectedToken.market_cap)],
                  ["24h volume", money(selectedToken.total_volume)],
                  ["Liquidity", money(selectedToken.liquidity)],
                  ["DEX", selectedToken.dex_id || "—"],
                ].map(([label, value]) => (
                  <div key={label} style={{
                    padding: "14px",
                    background: "#090a13",
                    border: "1px solid #383052",
                    borderRadius: "10px",
                    minWidth: 0,
                  }}>
                    <div style={{
                      color: "#aaa",
                      fontSize: "11px",
                      marginBottom: "8px",
                    }}>
                      {label}
                    </div>
                    <strong style={{
                      color: "#eee",
                      fontSize: "14px",
                      overflowWrap: "anywhere",
                    }}>
                      {value}
                    </strong>
                  </div>
                ))}
              </div>

              <div style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "10px",
                flexWrap: "wrap",
                marginTop: "25px",
              }}>
                <h3 style={{ color: "#d8b4fe", margin: 0 }}>
                  On-chain safety checks
                </h3>
                <span style={{
                  fontSize: "11px",
                  color: "#b794f4",
                }}>
                  SOLANA MAINNET
                </span>
              </div>

              {safetyLoading && (
                <div style={{
                  marginTop: "14px",
                  padding: "20px",
                  borderRadius: "10px",
                  background: "#090a13",
                  color: "#d8b4fe",
                }}>
                  Checking mint account on Solana Mainnet...
                </div>
              )}

              {safetyError && (
                <div style={{
                  marginTop: "14px",
                  padding: "16px",
                  borderRadius: "10px",
                  background: "rgba(248,113,113,0.08)",
                  border: "1px solid #7f3030",
                  color: "#fca5a5",
                  fontSize: "13px",
                }}>
                  <strong>Check unavailable</strong>
                  <p style={{ marginBottom: 0 }}>{safetyError}</p>
                  <button
                    type="button"
                    onClick={() => openTokenDetails(selectedToken)}
                    style={{ ...detailButtonStyle, marginTop: "12px" }}
                  >
                    Try again
                  </button>
                </div>
              )}

              {tokenSafety && (
                <>
                  <div style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
                    gap: "10px",
                    marginTop: "14px",
                  }}>
                    <AuthorityStatus
                      label="MINT AUTHORITY"
                      authority={tokenSafety.mintAuthority}
                    />
                    <AuthorityStatus
                      label="FREEZE AUTHORITY"
                      authority={tokenSafety.freezeAuthority}
                    />
                  </div>

                  <div style={{
                    background: "#090a13",
                    border: "1px solid #383052",
                    borderRadius: "10px",
                    padding: "15px",
                    marginTop: "12px",
                    lineHeight: "1.8",
                    fontSize: "13px",
                  }}>
                    <p><strong>Token program:</strong> {tokenSafety.program}</p>
                    <p><strong>Decimals:</strong> {tokenSafety.decimals ?? "Unavailable"}</p>
                    <p><strong>Supply:</strong> {tokenSafety.supply ?? "Unavailable"}</p>
                    <p><strong>Initialized:</strong> {
                      tokenSafety.initialized === null
                        ? "Unavailable"
                        : tokenSafety.initialized ? "Yes" : "No"
                    }</p>
                  </div>

                  <div style={{
                    padding: "13px",
                    marginTop: "12px",
                    borderRadius: "10px",
                    background: "rgba(124,58,237,0.10)",
                    border: "1px solid #68429b",
                    color: "#d8c6ff",
                    fontSize: "12px",
                    lineHeight: "1.6",
                  }}>
                    <strong>What these results mean</strong>
                    <p style={{ marginBottom: 0 }}>
                      Revoked means the corresponding authority is absent from
                      the mint account. Active means an authority address exists.
                      These checks do not detect every scam, honeypot, malicious
                      liquidity setup, or risky contract behavior. They are not
                      a guarantee that a token is safe.
                    </p>
                  </div>
                </>
              )}

              <div style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "10px",
                marginTop: "22px",
              }}>
                <a
                  href={`https://dexscreener.com/solana/${selectedToken.address}`}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    ...detailButtonStyle,
                    textDecoration: "none",
                    display: "inline-flex",
                    alignItems: "center",
                  }}
                >
                  Open on DEX Screener ↗
                </a>
                <button
                  type="button"
                  onClick={() => toggleWatchlist(selectedToken.address)}
                  style={detailButtonStyle}
                >
                  {watchlist.has(selectedToken.address)
                    ? "★ Remove from watchlist"
                    : "☆ Add to watchlist"}
                </button>
              </div>
            </section>
          </div>
        )}

        <section className="hero-section">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-dot" /> SOLANA TOKEN INTELLIGENCE</div>
            <h1>Track the flow.<br /><span>Find the next move.</span></h1>
            <p className="hero-description">
              A live discovery terminal for Solana tokens with market and
              liquidity-pool data across public DEX feeds.
            </p>
            <div className="hero-meta">
              <span><i className="meta-pulse" /> Public DEX feeds</span>
              <span>Pool + market data</span>
              <span>Solana Mainnet</span>
            </div>
          </div>

          <div className="hero-orbit" aria-hidden="true">
            <div className="orbit orbit-one" />
            <div className="orbit orbit-two" />
            <div className="orbit-core">T</div>
            <div className="orbit-label orbit-label-top">TOKEN</div>
            <div className="orbit-label orbit-label-bottom">SCOPE</div>
          </div>
        </section>

        <section className="search-panel" aria-label="Search tokens">
          <div className="search-icon">⌕</div>
          <input
            className="main-search"
            type="search"
            placeholder="Search by token name, ticker, or Solana mint address..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          {search && (
            <button
              className="clear-search"
              onClick={() => setSearch("")}
              aria-label="Clear search"
            >
              ×
            </button>
          )}
          <span className="search-shortcut">LIVE SCREENER</span>
        </section>

        <div className="section-topline">
          <div>
            <div className="section-kicker">MARKET OVERVIEW</div>
            <h2>Solana market pulse</h2>
          </div>

          <button className="refresh-button" onClick={refreshAll} disabled={refreshing}>
            <span className={refreshing ? "spin" : ""}>↻</span>
            {refreshing ? "Scanning..." : "Refresh feeds"}
          </button>
        </div>

        <section className="stats-grid">
          <article className="stat-card">
            <div className="stat-top"><span>Tracked market cap</span><span className="stat-icon">◈</span></div>
            <strong>{money(stats.marketCap)}</strong>
            <small>Combined reported market cap / FDV</small>
          </article>

          <article className="stat-card">
            <div className="stat-top"><span>24h DEX volume</span><span className="stat-icon">↗</span></div>
            <strong>{money(stats.volume)}</strong>
            <small>Across discovered token pools</small>
          </article>

          <article className="stat-card">
            <div className="stat-top"><span>Tracked liquidity</span><span className="stat-icon">◇</span></div>
            <strong>{money(stats.liquidity)}</strong>
            <small>Reported pool liquidity</small>
          </article>

          <article className="stat-card">
            <div className="stat-top"><span>24h gainers</span><span className="stat-icon green-icon">▲</span></div>
            <strong className="positive">{stats.gainers.toLocaleString()}</strong>
            <small>Tokens positive over 24 hours</small>
          </article>
        </section>

        <section className="network-refresh-grid" id="network">
          <article className="info-card network-card">
            <div className="info-card-heading">
              <div>
                <div className="section-kicker">NETWORK STATUS</div>
                <h3>Solana Mainnet</h3>
              </div>
              <span className={`network-pill ${networkStatus === "Connected" ? "connected" : "disconnected"}`}>
                <i />{networkStatus}
              </span>
            </div>

            <div className="network-details">
              <div><span>Latest confirmed slot</span><strong>{slot === null ? "—" : slot.toLocaleString()}</strong></div>
              <div><span>Connection</span><strong>Public RPC</strong></div>
            </div>
            <p className="card-footnote">Live connection check using Solana JSON-RPC getSlot.</p>
          </article>

          <article className="info-card refresh-card">
            <div className="info-card-heading">
              <div>
                <div className="section-kicker">DATA UPDATES</div>
                <h3>Automatic refresh</h3>
              </div>
              <button
                className={`toggle ${autoRefresh ? "toggle-on" : ""}`}
                onClick={() => setAutoRefresh((value) => !value)}
                aria-label={autoRefresh ? "Pause automatic refresh" : "Enable automatic refresh"}
                aria-pressed={autoRefresh}
              ><span /></button>
            </div>

            <div className="refresh-details">
              <div><span>Status</span><strong>{autoRefresh ? "Every 60 seconds" : "Paused"}</strong></div>
              <div><span>Last updated</span><strong>{shortTime(lastUpdated)}</strong></div>
              <div><span>Next refresh</span><strong>{autoRefresh ? `${nextUpdate}s` : "Paused"}</strong></div>
            </div>
            <p className="card-footnote">Discovery refreshes while this browser tab is visible.</p>
          </article>
        </section>

        {warning && <div className="warning-message">ⓘ {warning}</div>}
        {error && <div className="error-message">{error} Previous results are kept when available.</div>}

        <section className="intelligence-section" id="intelligence">
          <div className="section-topline">
            <div>
              <div className="section-kicker">MARKET INTELLIGENCE</div>
              <h2>What's moving right now</h2>
            </div>
            <span className="live-label"><i /> TOP 5 TRACKERS</span>
          </div>

          <div className="intelligence-grid">
            <article className="info-card mover-card">
              <div className="mover-heading">
                <div><span className="mover-symbol green-icon">↗</span><h3>Top gainers</h3></div>
                <span>24H</span>
              </div>
              {renderMoverList(gainers, "gainers")}
            </article>

            <article className="info-card mover-card">
              <div className="mover-heading">
                <div><span className="mover-symbol red-icon">↘</span><h3>Top losers</h3></div>
                <span>24H</span>
              </div>
              {renderMoverList(losers, "losers")}
            </article>

            <article className="info-card mover-card">
              <div className="mover-heading">
                <div><span className="mover-symbol blue-icon">◈</span><h3>Highest volume</h3></div>
                <span>24H</span>
              </div>
              {renderMoverList(highestVolume, "volume")}
            </article>
          </div>
        </section>

        {/* NEW: WALLET TRACKER */}
        <WalletTracker />

        <section className="market-section" id="market">
          <div className="section-topline market-heading">
            <div>
              <div className="section-kicker">TOKEN SCREENER</div>
              <h2>Discovered Solana markets</h2>
              <p className="section-subtitle">
                {tokens.length.toLocaleString()} unique token mints · {filteredTokens.length.toLocaleString()} matching current filters
              </p>
            </div>

            <label className="sort-control">
              <span>Sort by</span>
              <select value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
                <option value="liquidity_desc">Liquidity: high to low</option>
                <option value="liquidity_asc">Liquidity: low to high</option>
                <option value="volume_desc">24h volume: high to low</option>
                <option value="market_cap_desc">Market cap: high to low</option>
                <option value="change_desc">Top 24h change</option>
                <option value="change_asc">Lowest 24h change</option>
                <option value="name_asc">Name: A to Z</option>
              </select>
            </label>
          </div>

          <div className="filter-row">
            {[
              ["all", "All discovered"],
              ["watchlist", `Watchlist (${watchlist.size})`],
              ["gainers", "Gainers"],
              ["losers", "Losers"],
              ["new", "New pools (7d)"],
            ].map(([key, label]) => (
              <button
                key={key}
                className={`filter-chip ${activeFilter === key ? "selected" : ""}`}
                onClick={() => setActiveFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="table-container">
            <table className="token-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Save</th>
                  <th>Asset / mint</th>
                  <th>Price</th>
                  <th>24h change</th>
                  <th>Market cap / FDV</th>
                  <th>24h volume</th>
                  <th>Liquidity</th>
                  <th>Details</th>
                  <th>DEX</th>
                </tr>
              </thead>

              <tbody>
                {loading && tokens.length === 0 ? (
                  <tr>
                    <td colSpan="10" className="table-message">
                      <span className="loading-spinner" /> Discovering Solana token pools...
                    </td>
                  </tr>
                ) : filteredTokens.length === 0 ? (
                  <tr>
                    <td colSpan="10" className="table-message">
                      {activeFilter === "watchlist"
                        ? "Your watchlist is empty. Press ☆ beside a token to save it."
                        : search
                          ? "No tokens match your search."
                          : "No market data available from the current feeds."}
                    </td>
                  </tr>
                ) : filteredTokens.map((token, index) => {
                  const isSaved = watchlist.has(token.address);

                  return (
                    <tr key={token.address}>
                      <td className="rank-cell">{index + 1}</td>

                      <td>
                        <button
                          type="button"
                          className={`favorite-button ${isSaved ? "is-saved" : ""}`}
                          onClick={() => toggleWatchlist(token.address)}
                          aria-label={isSaved ? `Remove ${token.name} from watchlist` : `Add ${token.name} to watchlist`}
                          aria-pressed={isSaved}
                          title={isSaved ? "Remove from watchlist" : "Add to watchlist"}
                        >
                          {isSaved ? "★" : "☆"}
                        </button>
                      </td>

                      <td>
                        <div className="token-identity">
                          {token.image
                            ? <img
                                src={token.image}
                                alt=""
                                className="token-image"
                                loading="lazy"
                                onError={(event) => {
                                  event.currentTarget.style.display = "none";
                                }}
                              />
                            : <span className="token-fallback">{token.symbol?.slice(0, 1) || "?"}</span>}

                          <div>
                            <strong>{token.name}</strong>
                            <span title={token.address}>
                              {token.symbol?.toUpperCase()} · {`${token.address.slice(0, 5)}…${token.address.slice(-5)}`}
                            </span>
                          </div>
                        </div>
                      </td>

                      <td className="price-cell">{money(token.current_price)}</td>

                      <td className={(token.price_change_percentage_24h ?? 0) >= 0 ? "positive" : "negative"}>
                        {percent(token.price_change_percentage_24h)}
                      </td>

                      <td>{money(token.market_cap)}</td>
                      <td>{money(token.total_volume)}</td>
                      <td>{money(token.liquidity)}</td>

                      <td>
                        <button
                          type="button"
                          style={detailButtonStyle}
                          onClick={() => openTokenDetails(token)}
                        >
                          Details
                        </button>
                      </td>

                      <td>
                        <a
                          className="explore-link"
                          href={token.pair_url || `https://dexscreener.com/solana/${token.address}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          View ↗
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="table-footer">
            <span>Showing {filteredTokens.length.toLocaleString()} discovered assets</span>
            <span>
              Feeds: <a href="https://www.geckoterminal.com/" target="_blank" rel="noreferrer">GeckoTerminal</a>
              {" · "}
              <a href="https://dexscreener.com/" target="_blank" rel="noreferrer">DEX Screener</a>
            </span>
          </div>
        </section>

        <footer className="footer">
          <a className="brand footer-brand" href="#home" aria-label="TokenScope home">
            <span className="brand-mark">T</span>
            <span className="brand-name">TOKEN<span>SCOPE</span></span>
          </a>
          <p>Independent token discovery terminal for Solana markets.</p>
          <span>Public feeds do not index every mint. Data may be delayed or incomplete. Always do your own research.</span>
        </footer>
      </main>
    </div>
  );
}

function App() {
  const [session, setSession] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data, error }) => {
      if (!mounted) return;

      if (error) {
        console.error("Session check failed:", error.message);
      }

      setSession(data?.session ?? null);
      setCheckingSession(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      setCheckingSession(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  if (checkingSession) {
    return (
      <div style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        background: "#090a13",
        color: "#c084fc",
        fontFamily: "sans-serif",
      }}>
        Loading TokenScope...
      </div>
    );
  }

  if (!session) {
    return <Auth />;
  }

  return <Dashboard session={session} />;
}

export default App;
