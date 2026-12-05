import { useState, type FormEvent } from "react";
import { api, ApiError } from "../api.ts";

function guessDeviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "Gerät";
}

export function LoginPage({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState("");
  const [device, setDevice] = useState(() => localStorage.getItem("plant-care:device") ?? guessDeviceName());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(password, device.trim() || "Gerät");
      localStorage.setItem("plant-care:device", device.trim());
      onLogin();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Keine Verbindung zum Server.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <img src="/icons/icon-192.png" alt="" width={72} height={72} className="login-logo" />
        <h1>Pflanzenpflege</h1>
        <label className="field">
          <span>Passwort</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
            required
          />
        </label>
        <label className="field">
          <span>Name dieses Geräts</span>
          <input value={device} onChange={(e) => setDevice(e.target.value)} maxLength={60} placeholder="z. B. Jonas iPhone" />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn primary big" disabled={busy || !password}>
          {busy ? "Anmelden …" : "Anmelden"}
        </button>
        <p className="muted small">Du bleibst auf diesem Gerät ein Jahr lang angemeldet.</p>
      </form>
    </div>
  );
}
