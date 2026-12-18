# Radar Floty Boeing 787 PLL LOT

Aplikacja webowa wyświetlająca w czasie rzeczywistym położenie wszystkich **15 samolotów Boeing 787 Dreamliner** należących do **Polskich Linii Lotniczych LOT** na interaktywnej mapie świata.

## Opis aplikacji

Aplikacja łączy lekki serwer Node.js (bez zewnętrznych zależności npm) z interaktywnym interfejsem mapowym opartym na **Leaflet**:

- **Śledzenie całej floty Dreamlinerów PLL LOT (15 maszyn)** — 8 samolotów **Boeing 787-8** (`SP-LRA` – `SP-LRH`) oraz 7 samolotów **Boeing 787-9** (`SP-LSA` – `SP-LSG`) identyfikowanych po unikalnych kodach transponderów Mode-S (ICAO24 hex).
- **Dane ADS-B na żywo** — serwer pobiera aktualne pozycje z publicznego API `adsb.lol` (z automatycznym zapasowym przełączeniem na `airplanes.live` oraz pamięcią podręczną 10 s).
- **Interaktywna mapa świata** — ikony samolotów obracają się zgodnie z aktualnym kursem (`track`), są rozróżnione kolorystycznie według wersji (`787-8` na niebiesko, `787-9` na złoto, na ziemi na zielono) i rysują ślad przelotu podczas otwartej sesji.
- **Panel boczny i telemetria** — statystyki floty (w powietrzu / na ziemi / brak sygnału), wyszukiwarka po rejestracji lub numerze rejsu, filtry wariantu oraz karta szczegółowej telemetrii (wysokość barometryczna w stopach i metrach, prędkość względem ziemi w węzłach i km/h, liczba Macha, wznoszenie/opadanie, squawk, temperatura zewnętrzna i wiatr).
- **Tryb demo** — wbudowana symulacja pozwalająca przetestować interfejs także bez dostępu do sieci lub gdy większość floty ma wyłączone transpondery.
- **Raport dobowy 24h na e-mail** — serwer co 5 minut zapisuje aktywność floty, a co 24 godziny generuje i wysyła raport dobowy na podany przez użytkownika adres e-mail (podgląd, wpisanie adresu odbiorcy i ręczna wysyłka dostępne są pod przyciskiem **Raport 24h**).

### Śledzona flota PLL LOT

| Rejestracja | Wariant | Kod ICAO24 (Hex) | MSN |
| :--- | :--- | :---: | :---: |
| `SP-LRA` | Boeing 787-8 | `48AE00` | 35938 |
| `SP-LRB` | Boeing 787-8 | `48AE01` | 37894 |
| `SP-LRC` | Boeing 787-8 | `48AE02` | 35940 |
| `SP-LRD` | Boeing 787-8 | `48AE03` | 35941 |
| `SP-LRE` | Boeing 787-8 | `48AE04` | 35939 |
| `SP-LRF` | Boeing 787-8 | `48AE05` | 35942 |
| `SP-LRG` | Boeing 787-8 | `48AE06` | 35944 |
| `SP-LRH` | Boeing 787-8 | `48AE07` | 35943 |
| `SP-LSA` | Boeing 787-9 | `48AE20` | 38083 |
| `SP-LSB` | Boeing 787-9 | `48AE21` | 38084 |
| `SP-LSC` | Boeing 787-9 | `48AE22` | 39293 |
| `SP-LSD` | Boeing 787-9 | `48AE23` | 38087 |
| `SP-LSE` | Boeing 787-9 | `48AE24` | 62173 |
| `SP-LSF` | Boeing 787-9 | `48AE25` | 62172 |
| `SP-LSG` | Boeing 787-9 | `48AE26` | 62144 |

---

## Wymagania i uruchomienie

- **Node.js** w wersji **18 lub nowszej** (wykorzystywane jest wbudowane `fetch` oraz standardowe moduły `http`, `fs`, `path` — instalacja paczek `npm install` nie jest wymagana).
- Połączenie z internetem do pobierania kafelków mapy oraz danych ADS-B na żywo.

### Kroki uruchomienia

1. Otwórz terminal w katalogu projektu:
   ```bash
   cd Boeing-787-PLL-LOT-app
   ```
2. Uruchom serwer aplikacji:
   ```bash
   node server.js
   ```
   *(opcjonalnie `npm start`, a dla innego portu np. `PORT=8080 node server.js`)*
3. Otwórz w przeglądarce adres:
   ```
   http://localhost:3000
   ```

---

## Instrukcja obsługi

### 1. Górny pasek narzędzi
- **Wskaźnik źródła danych** (zielona kropka) — informuje, czy dane pochodzą na żywo z `adsb.lol` / `airplanes.live`, czy włączony jest tryb demo.
- **Auto 15s** — włącza lub wyłącza automatyczne odświeżanie pozycji co 15 sekund.
- **Tryb demo** — przełącza mapę na symulowane pozycje wszystkich 15 Dreamlinerów (przydatne do prezentacji lub pracy offline).
- **Pokaż wszystkie** — automatycznie przybliża i centruje mapę tak, aby objąć wszystkie aktualnie widoczne samoloty.
- **Odśwież** — wymusza natychmiastowe pobranie najnowszych danych z API ADS-B.

### 2. Panel boczny (lista floty)
- **Karty podsumowania** na górze pokazują liczbę samolotów: w całej flocie (`15`), **W powietrzu**, **Na ziemi** oraz **Brak sygnału** (samolot stoi zaparkowany z wyłączonym transponderem ADS-B lub znajduje się poza zasięgiem odbiorników).
- **Pole wyszukiwania** pozwala filtrować listę po rejestracji (np. `SP-LRD`), numerze rejsu (np. `LOT29`) lub kodzie ICAO24.
- **Przyciski filtrów** (`Wszystkie`, `W powietrzu`, `787-8`, `787-9`) zawężają listę do wybranej grupy.
- **Kliknięcie samolotu na liście** płynnie przenosi widok mapy do jego pozycji i otwiera kartę szczegółów.

### 3. Mapa i karta telemetrii
- **Kliknięcie ikony samolotu na mapie** otwiera w lewym dolnym rogu kartę z parametrami lotu:
  - znak wywoławczy (callsign) i status,
  - wysokość barometryczną (`ft` i `m`),
  - prędkość względem ziemi (`kt` i `km/h`) oraz liczbę Macha,
  - kurs (`Track`), prędkość pionową (`ft/min`), kod transpondera (`Squawk`), współrzędne geograficzne, temperaturę zewnętrzną oraz wiatr.
- W prawym górnym rogu mapy dostępny jest **przełącznik warstw** (*Ciemny radar* / *Mapa jasna*).

---

## Raport dobowy 24h na e-mail

Aplikacja automatycznie zbiera w tle dane o aktywności wszystkich 15 Boeingów 787 i co **24 godziny** wysyła podsumowanie pracy floty na adres e-mail wpisany w oknie **Raport 24h** (lub ustawiony w `REPORT_TO`).

Aby uruchomić rzeczywistą wysyłkę e-mail (np. przez Gmail), ustaw przed uruchomieniem serwera zmienne środowiskowe z **hasłem aplikacji Gmail** (bez zewnętrznych bibliotek):

```powershell
$env:SMTP_USER="twoj_adres@gmail.com"
$env:SMTP_PASS="twoje_16_znakowe_haslo_aplikacji"
node server.js
```

Opcjonalne zmienne:
- `REPORT_TO` — domyślny adres odbiorcy (jeśli nie zostanie wpisany w oknie **Raport 24h**)
- `REPORT_INTERVAL_HOURS` — interwał wysyłki w godzinach (domyślnie `24`)
- `SMTP_HOST` / `SMTP_PORT` — domyślnie `smtp.gmail.com` / `465`
- `RESEND_API_KEY` — alternatywna wysyłka przez API Resend zamiast SMTP

Bez skonfigurowanego SMTP aplikacja nadal zbiera dane, wyświetla podgląd pod przyciskiem **Raport 24h** oraz zapisuje wygenerowane raporty HTML w `data/reports/`.

---

## Struktura projektu

- [`server.js`](server.js) — serwer HTTP, definicja floty PLL LOT B787 oraz endpointy `/api/fleet` i `/api/health`
- [`public/index.html`](public/index.html) — główny widok aplikacji
- [`public/styles.css`](public/styles.css) — ciemny motyw radarowy i układ responsywny
- [`public/app.js`](public/app.js) — logika mapy Leaflet, znaczników, śladów przelotu, filtrów i odświeżania
- [`package.json`](package.json) — metadane projektu i skrypt `start`
