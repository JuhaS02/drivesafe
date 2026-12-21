# Drivesafe – ajokeli reitillesi

Työpöytäsovellus (Electron), joka hakee valitulle reitille ja ajopäivälle sääennusteen
jokaiseen reitin kohtaan sillä hetkellä, kun ohitat sen, ja arvioi ajokelin
(normaali / huono / erittäin huono). Lisäksi näytetään reitillä olevat tietyöt ja
liikennetiedotteet sekä tyypilliset ruuhka-ajat suurimmissa kaupungeissa.

## Käyttö
- Valmis Windows-versio: pura `Drivesafe-windows-x64.zip` ja käynnistä `Drivesafe.exe`.
- Lähdekoodista: `npm install` ja `npm start`. Testit: `npm test`. Windows-paketti: `npm run package`.

## Tietolähteet (ilmaisia, ei API-avaimia)
- Reitit: OSRM (router.project-osrm.org), enintään 3 vaihtoehtoa
- Paikkahaku: Photon (komoot), varalla Nominatim
- Sää: Open-Meteo, tuntiennuste 16 päivää (yli 10 vrk hyvin epävarma)
- Tietyöt ja liikennetiedotteet: Fintraffic Digitraffic (CC BY 4.0)
- Kartta: OpenStreetMap

## Ajokeliarvion säännöt (src/services/conditions.js)
Erittäin huono: jäätävä sade, runsas lumisade (≥1 cm/h), tuisku, sade jäätyvälle tielle,
sakea sumu (<150 m), myrskypuuskat (≥25 m/s), erittäin voimakas sade.
Huono: lumisade, märkä tie lähellä nollaa, jäätyvä märkä tie, kuuraliukkaus,
sumu (<1 km), kovat puuskat (≥18 m/s), voimakas sade, ukkonen.
Tienpinnan lämpötilana käytetään maanpinnan lämpötilaennustetta (arvio).

Ruuhkat ovat arvio arkipäivien ruuhka-ajoista (7–9 ja 15–17.30), eivät reaaliaikaisia.

## Verkkoversio (iPhone / PWA)
Sama sovellus toimii myös selaimessa: `npm run build:web` rakentaa staattisen version
kansioon `dist-web/`. GitHub Actions julkaisee sen automaattisesti GitHub Pagesiin
jokaisen `main`-haaraan tehdyn muutoksen jälkeen. iPhonessa: avaa sivu Safarissa →
Jaa → "Lisää Koti-valikkoon".
