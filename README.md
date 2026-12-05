# Pflanzenpflege

Schlanke Web-App (PWA) für den Pflegeplan deiner Zimmerpflanzen. Sie läuft in einem Docker-Container auf dem eigenen NAS, ist über HTTPS aus dem Internet erreichbar und erinnert einmal täglich per Push daran, was zu gießen, zu düngen oder umzutopfen ist.

- **Heute-Liste** nach Zimmern, Abhaken mit einem Tipp, Rückgängig, „Erde noch feucht“ (1 bis 3 Tage verschieben), Vorschau auf 7 Tage
- **Pflanzen** mit Foto, Art aus über 50 eingebauten Zimmerpflanzen, Zimmer, Licht, Topfgröße, Notizen, eigene Intervalle
- **Pflegeplan** abhängig von Art, Jahreszeit und Licht, jedes Intervall pro Pflanze überschreibbar
- **Push** als tägliche Sammelnachricht zu einer einstellbaren Uhrzeit, nur wenn etwas fällig ist
- **Offline** zeigt die zuletzt geladene Heute-Liste
- **Ein Passwort** für alle im Haushalt, jedes Gerät hat eine eigene Sitzung (ein Jahr gültig)
- **API** mit OpenAPI-Beschreibung, damit später eine iPhone-App sie nutzen kann

Inhalt: [Installation](#installation) · [iPhone und Android](#iphone-und-android) · [Update](#update) · [Backup](#backup) · [Wiederherstellung](#wiederherstellung) · [Abnahme-Checkliste](#abnahme-checkliste) · [Pflanzenliste anpassen](#pflanzenliste-anpassen) · [Entwicklung](#entwicklung) · [API](#api)

---

## Installation

Ziel: Ugreen NAS (DXP2800, UGOS Pro) mit Docker und dem vorhandenen Nginx Proxy Manager (NPM). Die Befehle laufen per SSH auf dem NAS. Wo der Docker-Ordner liegt, hängt von deiner Einrichtung ab; unten steht als Beispiel `/volume1/docker`.

### 1. Ordner und Dateien anlegen

```bash
mkdir -p /volume1/docker/plant-care
```

```bash
cd /volume1/docker/plant-care
```

```bash
curl -fsSLO https://raw.githubusercontent.com/JonasSchaber/plant-care/main/docker-compose.yml
```

```bash
curl -fsSL -o .env https://raw.githubusercontent.com/JonasSchaber/plant-care/main/.env.example
```

Mehr braucht das NAS nicht. Die Ordner `data` (Datenbank, Fotos, Push-Schlüssel) und `backups` legt Docker beim ersten Start an.

### 2. Passwort festlegen

```bash
docker compose run --rm app node server/dist/cli.js hash-password
```

Das fragt nach dem Passwort (mindestens 10 Zeichen) und gibt eine Zeile `APP_PASSWORD_HASH='scrypt$…'` aus. Diese Zeile **mit den einfachen Anführungszeichen** in die `.env` übernehmen, zum Beispiel mit `nano .env`. In der `.env` außerdem prüfen:

```
PUBLIC_URL=https://jonas-plants.duckdns.org
```

Die `.env` enthält das Passwort-Hash und darf nicht ins Git-Repository.

### 3. Starten

```bash
docker compose up -d
```

```bash
docker compose ps
```

Nach etwa 20 Sekunden sollte der Status `healthy` sein. Die App hört auf Port **8090** des NAS. Belegt sind bei dir 3001, 8080 und 11000; falls 8090 doch belegt ist, in `docker-compose.yml` die linke Zahl ändern, zum Beispiel `"8091:8090"`.

Falls `docker compose` das Image nicht laden darf (Fehler `denied` oder `unauthorized`), ist das Paket auf GitHub noch privat. Lösung siehe [Image-Sichtbarkeit](#image-sichtbarkeit).

### 4. Nginx Proxy Manager einrichten

Neuen **Proxy Host** anlegen:

| Feld | Wert |
|---|---|
| Domain Names | `jonas-plants.duckdns.org` |
| Scheme | `http` |
| Forward Hostname / IP | IP-Adresse des NAS im Heimnetz, z. B. `192.168.178.20` |
| Forward Port | `8090` |
| Block Common Exploits | an |
| Websockets Support | nicht nötig |

Reiter **SSL**: Zertifikat für die Domain anfordern oder vorhandenes wählen (so wie bei Nextcloud), **Force SSL**, **HTTP/2** und **HSTS** einschalten.

Reiter **Advanced** (optional, schadet nicht):

```
client_max_body_size 25m;
```

Wichtig zur Sicherheit:

- Am Router bleibt nur die Weiterleitung von 443 (und ggf. 80) an den NPM. **Port 8090 nicht freigeben.**
- Die UGOS-Oberfläche des NAS nie über den Router freigeben.
- Die App selbst setzt sichere Cookies und sperrt nach 5 falschen Passwörtern pro IP mit wachsender Wartezeit (30 s, 60 s, … bis 1 h).

### 5. Prüfen

`https://jonas-plants.duckdns.org` im Handy öffnen, anmelden, eine Pflanze anlegen.

Klappt der Aufruf im Mobilfunknetz, aber nicht im eigenen WLAN, fehlt am Router „NAT Loopback“ (bei der Fritzbox meist automatisch aktiv). Das betrifft dann auch Nextcloud.

### Automatischer Start nach einem Neustart

`restart: unless-stopped` sorgt dafür, dass der Container mit Docker startet. Docker selbst startet unter UGOS mit dem NAS. Getestet ist: Nach einem harten Neustart des Docker-Dienstes läuft die App nach etwa 10 Sekunden wieder. Verpasst das NAS durch den Neustart die Erinnerungszeit, schickt die App die Nachricht noch am selben Tag nach.

---

## iPhone und Android

### Auf den Home-Bildschirm

- **iPhone (Safari):** Teilen-Symbol, dann „Zum Home-Bildschirm“. Danach die App nur noch über das neue Symbol öffnen.
- **Android (Chrome):** Menü (drei Punkte), dann „App installieren“ oder „Zum Startbildschirm hinzufügen“.

### Push-Erinnerungen

In der App unter **Einstellungen**:

1. Uhrzeit wählen (Standard 08:00).
2. **Erinnerungen aktivieren** tippen. Erst dann fragt das Handy nach der Erlaubnis.
3. **Test senden** tippen. Die Nachricht sollte nach wenigen Sekunden erscheinen.

Jedes Gerät muss Push einzeln aktivieren. Die Einstellungen zeigen, auf welchen Geräten Push aktiv ist.

Was du wissen solltest:

- **iPhone:** Push geht ab iOS 16.4 und **nur** aus der App auf dem Home-Bildschirm, nicht in Safari. Die App erklärt das, wenn sie in Safari geöffnet wird.
- **Fokus-Modi** und die Mitteilungszusammenfassung auf dem iPhone können die Nachricht stummschalten oder verzögern.
- Apple und Google stellen Push-Nachrichten nicht garantiert sofort zu. Ein paar Minuten Verzögerung sind normal, besonders wenn das Handy im Stromsparmodus ist.
- Wird die App vom Home-Bildschirm gelöscht, verfällt das Push-Abo. Nach dem erneuten Hinzufügen einfach wieder aktivieren.
- Die Push-Schlüssel (VAPID) liegen in `data/vapid.json` und sind im Backup enthalten. Gehen sie verloren, müssen alle Geräte Push neu aktivieren.

### Mehrere Personen

Alle nutzen dasselbe Passwort und sehen dieselben Pflanzen. Beim Login wird ein Gerätename vergeben; im Verlauf einer Pflanze steht, welches Gerät eine Aufgabe abgehakt hat. Unter **Einstellungen → Angemeldete Geräte** lassen sich einzelne Geräte abmelden. Wird das Passwort geändert (neuer Hash in der `.env`, dann `docker compose up -d`), bleiben bestehende Sitzungen gültig; zum Aussperren eines Geräts dieses in der Liste abmelden.

---

## Update

Vorher ein Backup anlegen (dauert eine Sekunde):

```bash
cd /volume1/docker/plant-care
```

```bash
docker compose exec -u node app node server/dist/cli.js backup
```

Dann die neue Version holen und starten:

```bash
docker compose pull
```

```bash
docker compose up -d
```

Datenbank-Änderungen werden beim Start automatisch übernommen. Alte Images aufräumen (optional):

```bash
docker image prune -f
```

Neue Versionen entstehen automatisch: Jeder Push auf `main` lässt GitHub Actions die Tests laufen und das Image `ghcr.io/jonasschaber/plant-care:latest` bauen. Für eine feste Version einen Tag wie `v1.0.0` setzen und in `docker-compose.yml` statt `latest` eintragen.

### Image-Sichtbarkeit

GitHub legt neue Pakete teils als privat an. Entweder auf GitHub unter **Profil → Packages → plant-care → Package settings** die Sichtbarkeit auf **Public** stellen (der Code ist ohnehin öffentlich, im Image sind keine Geheimnisse), oder auf dem NAS einmalig anmelden mit einem Token, das nur `read:packages` darf:

```bash
docker login ghcr.io -u JonasSchaber
```

### Selbst bauen statt laden

Wer das Image lieber auf dem NAS baut (dauert auf dem N100 einige Minuten):

```bash
git clone https://github.com/JonasSchaber/plant-care.git /volume1/docker/plant-care-src
```

```bash
cd /volume1/docker/plant-care-src && cp /volume1/docker/plant-care/.env .
```

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

Achtung: Dann liegen `data` und `backups` im Ordner `plant-care-src`. Entweder diesen Ordner von Anfang an nutzen oder die Pfade in `docker-compose.yml` anpassen.

---

## Backup

**Automatisch:** Die App sichert jede Nacht um 03:30 Uhr nach `backups/plant-care-JJJJ-MM-TT_HHMM.tar.gz` und behält die letzten 14 Archive. Ein Archiv enthält:

- `plant-care.db`: konsistente Kopie der Datenbank (über die SQLite-Backup-Funktion, also auch während die App läuft)
- `photos/`: alle Fotos
- `vapid.json`: Push-Schlüssel

Die Archive sind nur für den Besitzer lesbar, weil sie den privaten Push-Schlüssel enthalten. Uhrzeit und Anzahl lassen sich in der `.env` ändern (`BACKUP_TIME`, `BACKUP_KEEP`).

**Von Hand:**

```bash
docker compose exec -u node app node server/dist/cli.js backup
```

**Wichtig:** Ein Backup, das nur auf demselben NAS liegt, schützt nicht vor einem Defekt der Festplatten, Ransomware oder versehentlichem Löschen des Ordners. Richte deshalb in UGOS mit der Backup-App eine regelmäßige Kopie des Ordners `/volume1/docker/plant-care/backups` auf ein externes Laufwerk oder in einen Cloud-Speicher ein. Einmal pro Tag reicht.

---

## Wiederherstellung

1. App anhalten:

   ```bash
   cd /volume1/docker/plant-care
   ```

   ```bash
   docker compose stop
   ```

2. Vorhandene Archive anzeigen:

   ```bash
   ls -l backups
   ```

   Ein Archiv von einem externen Laufwerk vorher in den Ordner `backups` kopieren.

3. Wiederherstellen (Dateinamen anpassen):

   ```bash
   docker compose run --rm app node server/dist/cli.js restore /backups/plant-care-2026-12-05_0330.tar.gz
   ```

   Die bisherigen Daten werden nicht gelöscht, sondern nach `data/.before-restore-<Zeitstempel>` verschoben.

4. Starten:

   ```bash
   docker compose start
   ```

5. In der App prüfen, ob Pflanzen und Fotos da sind. Danach kann der Ordner `.before-restore-…` gelöscht werden:

   ```bash
   sudo rm -rf data/.before-restore-*
   ```

**Umzug auf ein neues NAS:** Dort Schritt 1 bis 3 der Installation ausführen (gleiche `.env`), Archiv in `backups` legen, dann Wiederherstellung ab Schritt 3. Sitzungen und Push-Abos ziehen mit um.

**Ohne die App wiederherstellen (Notfall):** Das Archiv ist ein normales `tar.gz`. Mit `tar -xzf archiv.tar.gz -C data` entpacken, danach `sudo chown -R 1000:1000 data`.

---

## Abnahme-Checkliste

Was automatisch getestet ist, steht unter [Tests](#tests). Diese Punkte lassen sich nur auf deinem NAS und Handy prüfen:

- [ ] `docker compose ps` zeigt `healthy`
- [ ] `https://jonas-plants.duckdns.org` öffnet sich im Mobilfunknetz mit gültigem Zertifikat
- [ ] Login klappt; nach dem Schließen und erneuten Öffnen ist man noch angemeldet
- [ ] Pflanze mit Foto in unter einer Minute angelegt (Foto, Art suchen, Zimmer, Speichern)
- [ ] Auf dem Home-Bildschirm installiert, Push aktiviert, **Test-Push kommt an**
- [ ] Erinnerungszeit auf 2 Minuten in der Zukunft stellen, eine Aufgabe fällig haben: Sammelnachricht kommt
- [ ] Aufgabe abhaken: Sie bleibt abgehakt, der nächste Termin steht in der Pflanzenansicht
- [ ] Flugmodus an, App öffnen: Heute-Liste ist lesbar
- [ ] NAS neu starten: App ist danach ohne Eingriff wieder erreichbar
- [ ] Am nächsten Morgen liegt ein Archiv in `backups`

---

## Pflanzenliste anpassen

Die Liste steht in [`shared/data/species.json`](shared/data/species.json). Jeder Eintrag:

```json
{
  "id": "monstera",
  "name_de": "Monstera (Fensterblatt)",
  "name_bot": "Monstera deliciosa",
  "water_summer_days": 7,
  "water_winter_days": 14,
  "fertilize_days": 14,
  "fertilize_months": [3, 4, 5, 6, 7, 8, 9],
  "repot_months": 24,
  "hint": "Obere Erdschicht antrocknen lassen, keine Staunässe.",
  "uncertain": []
}
```

- Alle Werte sind **Richtwerte** für hellen Standort in beheizten Wohnräumen. Halbschattig verlängert das Gießintervall um 20 %, schattig um 40 % (siehe `LIGHT_WATER_FACTOR` in `shared/src/schedule.ts`).
- In `uncertain` stehen Felder, bei denen die Angaben in der Literatur stark schwanken oder sehr vom Standort abhängen. Die App zeigt bei diesen Pflanzen „Richtwert prüfen“. Betroffen sind vor allem Winterwerte bei Pflanzen mit Ruhezeit (Kakteen, Klivie, Alocasia, Elefantenfuß) und Zitrus.
- `id` nach dem ersten Einsatz nicht mehr ändern; Pflanzen in der Datenbank verweisen darauf.
- `fertilize_days: null` bedeutet „nicht düngen“, `repot_months: null` „Umtopfen nicht planen“.
- Ein Test prüft beim Bauen, dass alle Einträge vollständig und plausibel sind.

Nach einer Änderung: committen und pushen, GitHub baut das Image, dann [Update](#update).

## Wie der Pflegeplan rechnet

- **Fälligkeit** = Datum der letzten Erledigung + Intervall.
- **Sommer** = April bis September, **Winter** = Oktober bis März. Maßgeblich ist die Jahreszeit am Tag der letzten Erledigung. Beispiel: Am 28.09. gegossen, Sommerintervall 7 Tage, fällig am 05.10.; wird dann gegossen, gilt ab da das Winterintervall.
- **Düngen** nur in der Düngesaison der Art. Ein Termin außerhalb rückt auf den Saisonbeginn (meist 1. März).
- **Noch nie erledigt:** Gießen ist sofort fällig, Düngen ab Saisonbeginn, Umtopfen wird ohne bekanntes Datum nicht geplant.
- **Eigene Intervalle** gelten unverändert, ohne Lichtfaktor.
- **„Erde noch feucht“** verschiebt ab heute um 1 bis 3 Tage. Beim Abhaken verfällt die Verschiebung, Rückgängig stellt sie wieder her.
- **„Zuletzt gegossen“ korrigieren:** Ein früheres Datum im Formular gilt als Korrektur; spätere Einträge dieser Aufgabe werden entfernt.
- Alle Daten sind Kalendertage in der Zeitzone Europe/Berlin. Die Zeitumstellung spielt deshalb keine Rolle.

Die Berechnung ist eine reine Funktion in [`shared/src/schedule.ts`](shared/src/schedule.ts) mit Tests für Jahreswechsel, Saisonwechsel, Überfälligkeit, Zeitzone und Zeitumstellung.

---

## Entwicklung

Voraussetzung: Node.js 22.

```bash
npm install
```

```bash
APP_PASSWORD=entwicklung COOKIE_SECURE=false WEB_DIR= npm run dev:server
```

```bash
npm run dev:web
```

Die Web-App läuft dann unter `http://localhost:5173` und leitet `/api` an den Server auf Port 8090 weiter.

### Aufbau

```
shared/   Datumslogik, Fälligkeitsberechnung, Typen, Pflanzenliste (species.json)
server/   Fastify-API, SQLite, Fotos, Push-Planer, Backup, CLI
web/      React-PWA mit Service Worker
e2e/      Browser-Durchlauf mit Playwright
```

| Bereich | Technik |
|---|---|
| Server | Node 22, Fastify 5, better-sqlite3 (WAL), Zod, OpenAPI |
| Fotos | sharp: dreht nach EXIF, verkleinert auf 1600 px (Vorschau 400 px), WebP, entfernt alle Metadaten inkl. GPS. Das Handy verkleinert vorher auf 2048 px JPEG, damit auch HEIC-Fotos vom iPhone funktionieren |
| Push | Web Push mit VAPID (`web-push`), Planer im Server prüft alle 30 s |
| Web | React 19, Vite, wouter, vite-plugin-pwa (eigener Service Worker) |
| Daten | `data/plant-care.db`, `data/photos/`, `data/vapid.json` |

### Tests

```bash
npm test
```

```bash
npm run typecheck
```

Die Tests (Vitest) decken ab:

- Berechnung: Jahreswechsel, Saisonwechsel in beide Richtungen, Überfälligkeit, Lichtfaktor, Überschreibungen, Verschieben, Düngesaison, Schaltjahr, Zeitzone Europe/Berlin und Zeitumstellung
- Pflanzenliste: Vollständigkeit und Plausibilität aller Einträge, Suche
- API: Login, Sperre nach Fehlversuchen, Sitzungsdauer, Zimmer, Pflanzen, Heute-Liste, Abhaken, Rückgängig, Verschieben, Tageswechsel nach Berliner Zeit
- Fotos: Verkleinerung, Drehung, keine EXIF-, GPS- oder ICC-Daten im Ergebnis
- Push: tägliche Sammelnachricht, nichts fällig, Nachholen nach Neustart, abgelaufene Abos; echte Verschlüsselung und VAPID-Signatur
- Backup und Wiederherstellung

Browser-Durchlauf (braucht Playwright mit Chromium und vorher `npm run build`):

```bash
node e2e/smoke.mjs
```

---

## API

Die API ist unter `/api/docs` dokumentiert (Swagger UI, nach dem Login im Browser), die Beschreibung als JSON unter `/api/docs/json` (OpenAPI 3.1).

- Basis: `https://jonas-plants.duckdns.org/api/v1`
- Anmeldung: `POST /auth/login` mit `{ "password", "deviceName" }`. Browser bekommen ein Cookie, native Apps nutzen den zurückgegebenen `token` als `Authorization: Bearer <token>`.
- Datumsangaben sind Kalendertage `JJJJ-MM-TT` (Europe/Berlin).
- Fehler: `{ "error": "validation" | "unauthorized" | "not_found" | "conflict" | …, "message": "…" }`

| Methode und Pfad | Zweck |
|---|---|
| `POST /auth/login`, `POST /auth/logout`, `GET /auth/session`, `GET /auth/sessions`, `DELETE /auth/sessions/{id}` | Anmeldung und Geräte |
| `GET /species?q=` | Eingebaute Pflanzenliste, mit Suche |
| `GET/POST /rooms`, `PATCH/DELETE /rooms/{id}` | Zimmer |
| `GET/POST /plants`, `GET/PATCH/DELETE /plants/{id}` | Pflanzen inkl. berechneter Termine |
| `PUT/DELETE /plants/{id}/photo`, `GET /photos/{datei}` | Fotos (multipart, Feld `photo`) |
| `GET /plants/{id}/events` | Pflegeverlauf |
| `GET /today` | Heute fällige und überfällige Aufgaben nach Zimmer, Vorschau 7 Tage |
| `POST /tasks/complete`, `DELETE /events/{id}` | Abhaken, Rückgängig |
| `POST /tasks/snooze`, `DELETE /tasks/snooze` | „Erde noch feucht“ |
| `GET/PATCH /settings` | Uhrzeit der Erinnerung |
| `GET /push/public-key`, `GET/POST /push/subscriptions`, `DELETE /push/subscriptions/{id}`, `POST /push/test` | Push |
| `GET /health` | Status (ohne Login) |

Beispiel:

```bash
curl -s -X POST https://jonas-plants.duckdns.org/api/v1/auth/login -H 'content-type: application/json' -d '{"password":"…","deviceName":"curl"}'
```

```bash
curl -s https://jonas-plants.duckdns.org/api/v1/today -H "Authorization: Bearer $TOKEN"
```

## Konfiguration (.env)

| Variable | Standard | Bedeutung |
|---|---|---|
| `APP_PASSWORD_HASH` | | Passwort als scrypt-Hash (empfohlen) |
| `APP_PASSWORD` | | Alternativ Klartext-Passwort |
| `PUBLIC_URL` | | Öffentliche Adresse, für Push-Signatur und API-Doku |
| `BACKUP_TIME` | `03:30` | Uhrzeit des täglichen Backups, leer = aus |
| `BACKUP_KEEP` | `14` | Anzahl aufbewahrter Backups |
| `LOG_LEVEL` | `info` | `debug` protokolliert jede Anfrage |
| `TRUST_PROXY` | `true` | Client-IP aus `X-Forwarded-For` (vom NPM) übernehmen |
| `COOKIE_SECURE` | `true` | Nur für lokale Tests ohne HTTPS auf `false` setzen |
| `VAPID_SUBJECT` | `PUBLIC_URL` | Kontakt für Push-Dienste (`https://…` oder `mailto:…`) |
