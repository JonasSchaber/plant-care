/**
 * Prüft die echte Verschlüsselung und VAPID-Signatur, so wie ein Push-Dienst
 * (Apple, Google, Mozilla) und das Handy sie sehen. Gesendet wird nichts.
 */
import crypto from "node:crypto";
import * as ece from "http_ece";
import * as webpush from "web-push";
import { describe, expect, it } from "vitest";
import { pushOptions } from "../src/push.ts";

const b64url = (b: Buffer) => b.toString("base64url");

describe("Web Push (echte Kryptografie)", () => {
  it("verschlüsselt so, dass das Gerät den Inhalt lesen kann, und signiert gültig", () => {
    const vapid = webpush.generateVAPIDKeys();
    const device = crypto.createECDH("prime256v1");
    device.generateKeys();
    const authSecret = crypto.randomBytes(16);
    const sub = {
      endpoint: "https://web.push.apple.com/QGRlbW8tZW5kcG9pbnQ",
      keys: { p256dh: b64url(device.getPublicKey()), auth: b64url(authSecret) },
    };
    const payload = JSON.stringify({ title: "2 Aufgaben", body: "Gießen: 2", url: "/", tag: "daily", count: 2 });
    const req = webpush.generateRequestDetails(sub, payload, pushOptions(vapid, "https://jonas-plants.duckdns.org"));

    expect(req.method).toBe("POST");
    expect(req.endpoint).toBe(sub.endpoint);
    expect(req.headers["Content-Encoding"]).toBe("aes128gcm");
    expect(req.headers.TTL).toBe(43200);
    // Apple lehnt den Topic-Header ab (400 BadWebPushTopic), daher darf er fehlen
    expect(req.headers.Topic).toBeUndefined();
    expect(req.headers.Urgency).toBe("normal"); // Standard von web-push, von Apple akzeptiert

    // Inhalt wie auf dem Gerät entschlüsseln
    const plain = ece.decrypt(req.body as Buffer, { version: "aes128gcm", privateKey: device, authSecret });
    expect(JSON.parse(plain.toString("utf8"))).toMatchObject({ title: "2 Aufgaben", count: 2 });

    // VAPID: JWT mit dem öffentlichen Schlüssel prüfen
    const auth = String(req.headers.Authorization);
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(auth);
    expect(m).not.toBeNull();
    const [, jwt, k] = m!;
    expect(k).toBe(vapid.publicKey);
    const [h, p, sig] = jwt!.split(".");
    const claims = JSON.parse(Buffer.from(p!, "base64url").toString());
    expect(claims.aud).toBe("https://web.push.apple.com");
    expect(claims.sub).toBe("https://jonas-plants.duckdns.org");
    expect(claims.exp * 1000).toBeGreaterThan(Date.now());
    const raw = Buffer.from(vapid.publicKey, "base64url");
    const pubKey = crypto.createPublicKey({
      key: { kty: "EC", crv: "P-256", x: b64url(raw.subarray(1, 33)), y: b64url(raw.subarray(33, 65)) },
      format: "jwk",
    });
    const ok = crypto.verify(
      "sha256",
      Buffer.from(`${h}.${p}`),
      { key: pubKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(sig!, "base64url"),
    );
    expect(ok).toBe(true);
  });
});
