import { StrKey } from "@stellar/stellar-sdk";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { Feed } from "./Feed.js";

const serverUrl = import.meta.env.VITE_ORBITAL_URL ?? "http://localhost:3001";

function App() {
  const [address, setAddress] = useState(new URLSearchParams(location.search).get("address") ?? "");
  const valid = StrKey.isValidEd25519PublicKey(address);

  return (
    <main style={{ fontFamily: "system-ui", maxWidth: 720, margin: "40px auto", padding: 16 }}>
      <h1>Live payments</h1>
      <label>
        Stellar address
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value.trim())}
          style={{ display: "block", width: "100%", padding: 8 }}
        />
      </label>
      {valid ? (
        <Feed key={address} serverUrl={serverUrl} address={address} />
      ) : (
        <p>Enter a G… address to start watching.</p>
      )}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
