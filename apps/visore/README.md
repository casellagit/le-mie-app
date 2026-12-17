# Casa VR — prototipo WebXR per Meta Quest 3 / 3S

Prototipo di applicazione web (PWA) per visitare in scala 1:1 modelli di casa in formato **GLB**, con menu in italiano, navigazione con controller Touch, strumenti di misura e consultazione, vista plastico e uso offline dopo il primo caricamento.

> **Stato reale delle verifiche.** Il prototipo è stato provato in un browser desktop con rendering software (Playwright/Chromium senza GPU). NON è stato ancora provato su un visore Meta Quest fisico: prestazioni (72 fps), comfort, tracciamento dei controller e resa reale in VR restano **da verificare**. Il modello di prova è molto pesante (vedi “Limiti e misure”): con ogni probabilità non raggiunge i 72 fps su Quest 3 senza un lavoro di ottimizzazione dedicato.

---

## 1. Avvio rapido

Requisiti: Node.js 20 o successivo.

```bash
cd app
npm install
npm run dev
```

Aprire `http://localhost:3000`. Al primo avvio il modello dimostrativo `showroom.glb` viene importato da solo nella libreria locale.

Altri comandi:

```bash
npm run build     # crea dist/ e genera dist/sw.js (service worker con cache di tutti i file)
npm run preview   # serve dist/ su http://localhost:3000
```

`dist/` è un sito statico completo (circa 23 MB) e va pubblicato **interamente**, compreso `sw.js`, `decoders/` e `models/`.

---

## 2. Pubblicazione e installazione sul visore

WebXR e il funzionamento offline richiedono un **indirizzo HTTPS** (fa eccezione solo `localhost`).

1. Pubblicare il contenuto di `app/dist/` su un hosting statico con HTTPS (Cloudflare Pages, Netlify, GitHub Pages, un server web con certificato, ecc.). Non serve alcun backend.
2. Nel visore, aprire l’indirizzo con **Meta Quest Browser**.
3. Dal menu del browser scegliere **Installa app** (o “Aggiungi alla schermata Home”, la voce cambia con la versione del browser).
4. Avviare l’app dall’icona: si apre a tutto schermo. Dopo il primo caricamento completo (app + modello dimostrativo) funziona **senza rete**.
5. Entrare in VR con il pulsante **Entra in VR** (o il pulsante accanto al titolo). Servono i controller Touch; il tracciamento delle mani non è implementato in questa versione.

Per un test tecnico via USB (solo sviluppo): collegare il Quest al PC, eseguire `adb reverse tcp:3000 tcp:3000` e aprire `http://localhost:3000` nel browser del visore.

**File dell’utente:** in Libreria → *Importa GLB* si apre il selettore file del visore (cartelle Download e archivi collegati); in alternativa si trascina un file nella finestra (desktop) o si incolla un link diretto. I modelli importati restano nella memoria locale del browser (IndexedDB) e si possono riaprire o eliminare dalla Libreria.

---

## 3. Comandi

### Nel visore (Touch, controller destro per i puntatori)

| Azione | Comando |
|---|---|
| Aprire / chiudere il menu VR | Y sinistro |
| Confermare (voce del menu mirata, punto del plastico, blocco info) | A destro oppure grilletto |
| Chiudere il menu / uscire dal plastico / tornare al punto di partenza | B destro |
| Cambiare modalità (Cammina → Teletrasporto → Volo) | X sinistro |
| Camminare / volare | Stick sinistro (avanti/indietro e laterale); in volo lo stick destro su/giù sale e scende |
| Ruotare | Stick destro a destra/sinistra; a scatti o continuo secondo le impostazioni |
| Teletrasporto | In modalità Teletrasporto: puntare un pavimento o una scala e premere il grilletto |
| Info oggetto | Mirare un oggetto, grilletto o A per fissarlo |
| Misura | Mirare il primo punto, grilletto; mirare il secondo, grilletto |
| Vista plastico | Dal menu VR; stick sinistro ruota, stick destro su/giù ingrandisce, grilletto sceglie il punto, A entra, B esce |
| Chiusura rapida comfort | Riduzione FOV attivabile nelle impostazioni (movimento, rotazione continua, teletrasporto) |

Nel menu VR non si usa il puntatore della testa: si mira la voce con il raggio del controller e si preme il grilletto o A.

### Sul desktop (per provare senza visore)

- **W A S D** (o frecce): muoversi; **trascinare il mouse**: guardarsi intorno.
- **Q / E** (o frecce sinistra/destra): ruotare di 30° se la rotazione a scatti è attiva; se è continua, ruotare tenendo premuto.
- **M**: cambia modalità; **H**: torna all’inizio; **T**: vista plastico; **I**: Info; **K**: Misura; **Tab / Esc**: menu; in volo **Spazio** sale, **C / Ctrl** scende.
- Clic sinistro sul modello: teleporta (in modalità Teletrasporto), fissa l’info o aggiunge un punto di misura.
- Nel plastico: trascinare per ruotare, rotella per ingrandire, clic per scegliere il punto d’ingresso.

---

## 4. Funzioni incluse

- **Caricamento GLB** da file locale, trascinamento o link diretto; barra di avanzamento, annullamento, messaggi d’errore in italiano.
- **Libreria locale** (IndexedDB) con nome, dimensione, data, miniatura e cancellazione; il file originale non viene modificato.
- **Formati ed estensioni**: glTF 2.0 binario, PBR, PNG/JPEG, trasparenza, materiali double-sided, `KHR_draco_mesh_compression`, `EXT_meshopt_compression`, `KHR_texture_basisu`, `KHR_texture_transform`, `KHR_materials_unlit`, `KHR_lights_punctual`. I decodificatori sono inclusi nel pacchetto per l’uso offline.
- **Gerarchia**: albero dei nodi con nomi originali, mostra/nascondi per parte o gruppo; `extras` di nodi e materiali mostrati nel pannello Info.
- **Correzione modello**: scala (passi del 5%), rotazione a passi di 15°, ripristino; l’orientamento/scala viene salvato per modello.
- **Illuminazione**: luce uniforme d’ambiente con ambiente predefinito, sole regolabile in intensità e direzione, ombre opzionali (spente all’avvio), ambiente predefinito per riflessi e luce indiretta.
- **Navigazione**: camminata 1:1 (1,65 m/s), teletrasporto su pavimenti e scale, volo, rotazione a scatti (30°) o continua, riduzione FOV comfort, altezza occhi regolabile (1,65 m predefinita), collisioni con muri/pavimenti/soffitti e scivolamento lungo i muri, attraversamento muri opzionale, ritorno all’inizio.
- **Collisioni automatiche**: vengono scelti i mesh strutturali (muri, solai, pavimenti, strutture grandi); i piccoli arredi non bloccano intenzionalmente. È possibile salire gradini fino a circa 34 cm.
- **Punto di partenza automatico**: ricerca di un punto calpestabile con spazio libero e visuale ampia; se non trovato, usa il centro del modello.
- **Vista plastico**: miniatura della casa su un piedistallo, vista dall’alto con rimozione automatica dei solai superiori, rotazione, ingrandimento e scelta del punto d’ingresso; entrando si riprende la visita in scala 1:1 in quel punto.
- **Strumenti**: Info con nome, dimensioni in metri (L × A × P) ed `extras`; Misura tra due punti in metri e centimetri con etichetta nel mondo; entrambi funzionano con mouse e con i raggi dei controller.
- **Viste salvate**: salvataggio della posa corrente, elenco richiamabile ed eliminazione; le camere GLB presenti nel file vengono aggiunte all’elenco.
- **Pannello VR**: menu disegnato su canvas (1024×1024) con pagine Home, Impostazioni, Viste, Livelli, Info, Misura e Guida; leggibile a distanza, mirato con il raggio del controller.
- **Guida al primo avvio**: finestra con i comandi, riapribile dal pulsante Guida; ricordata anche offline.
- **PWA offline**: il service worker mette in cache l’intera app, i decodificatori e il modello dimostrativo; gli aggiornamenti cambiano il nome della cache e rimuovono quella vecchia.

---

## 5. Il modello di prova `showroom.glb`

Analisi del file fornito (GLB glTF 2.0, richiede `KHR_draco_mesh_compression`):

| Voce | Valore |
|---|---|
| Dimensione file | 18,4 MB (19,3 MB su disco) |
| Nodi | 3.462 |
| Mesh / materiali / texture | 559 mesh, 275 materiali, 100 immagini JPEG (99 caricate correttamente) |
| Triangoli unici / disegnati per fotogramma | ~700.800 unici, **1.862.402** istanziati |
| Chiamate di disegno (draw call) | **3.889** |
| Ingombro | circa 22,0 × 3,15 × 12,5 m (impronta calpestabile 14,1 × 12,1 m) |
| Camere / extras | nessuna camera; nessun `extras` di nodo; 24 materiali con `extras` |
| Collisioni | 77 mesh strutturali, 13.636 triangoli |
| Punto di partenza trovato | x −0,73, z −0,44, quota 0,00, orientamento 15° |

I nomi dei nodi sono generici e in cinese (es. `组#46`, “gruppo #46”): su un dispositivo con font CJK (Quest, PC, Mac, smartphone) vengono mostrati correttamente; in un ambiente con soli font latini appaiono come quadratini.

Durante il caricamento compaiono due avvisi innocui di Three.js (una texture su 100 non decodificata e un’opzione obsoleta di Draco): la scena viene comunque montata e visualizzata.

### Limiti misurati e non misurati

**Verificato (solo browser desktop, rendering software):** apertura del modello, guida iniziale, camminata, rotazione, ritorno all’inizio, info e blocco oggetto, misura in metri/cm, vista plastico con taglio del tetto, scelta e ingresso nel punto, salvataggio/richiamo/eliminazione viste, mostra/nascondi ed espansione nell’albero (198 righe subito visibili), correzione scala/rotazione, regolazione sole/ombre/altezza occhi, azioni del pannello VR (tutte le pagine), errori su file non validi. Il test funzionale completo (`scripts/smoke-test.mjs`) ha superato 37 controlli su 38 in un’unica sessione; l’unico controllo fallito (albero dei livelli mostrato solo come radice) è stato corretto e verificato con il test mirato `scripts/verify-ui.mjs` (8/8). Il test PWA `scripts/pwa-test.mjs` ha superato 6/6: service worker attivo, 20 file in cache (app, decodificatori, modello demo), ricarica senza rete e apertura del modello demo offline (1.862.402 triangoli). Schermate e risultati sono in `../shots/` (`smoke-results.json`, `verify-ui-results.json`, `pwa-results.json`) e nei registri `../smoke.log`, `../verify-ui.log`, `../pwa.log`.

**Non verificato:** qualsiasi comportamento su Meta Quest 3/3S reale — fps, stabilità termica, memoria, tracciamento, comodità dei comandi Touch, leggibilità del pannello VR, audio/aptica reale, comportamento del browser Quest con PWA offline, selezione file locali da USB, link diretti con CORS. Non sono state provate end-to-end nemmeno l’importazione da link diretto e la lettura di camere GLB (il modello di prova non ne contiene). I tempi di apertura misurati nel browser software (circa 35–160 s, molto variabili) non sono rappresentativi del visore.

**Prestazioni e obiettivo 72 fps:** non raggiungibile con certezza con il modello attuale. Con 3.889 draw call e 1,86 milioni di triangoli per fotogramma il carico è molto superiore a quanto un Quest 3 riesca a gestire a 72 fps in WebXR. Il prototipo include accelerazione delle intersezioni (BVH) e selezione automatica dei mesh strutturali, ma **non** riduce draw call, triangoli o texture: non c’è ancora un’ottimizzazione automatica di geometria/materiali. Serve una prova reale sul visore e, quasi certamente, un modello ottimizzato.

### Budget preliminari per futuri modelli (da validare su visore)

Questi valori sono indicazioni di partenza, non limiti misurati:

| Parametro | Obiettivo prudente per 72 fps su Quest 3 |
|---|---|
| Triangoli unici | ≤ 300.000–500.000 |
| Triangoli disegnati per fotogramma | ≤ 700.000–1.000.000 |
| Draw call | ≤ 150–250 |
| Materiali | ≤ 50–80 |
| Memoria texture | ≤ 400–600 MB; texture ≤ 2048 px, KTX2/BasisU consigliato |
| Dimensione GLB | ≤ 40–60 MB per un caricamento rapido via rete |
| Luci puntuali | 1–2 al massimo; ombre solo se indispensabili (1024 px, pochi oggetti) |

Interventi consigliati sul modello: unire i mesh statici per materiale, atlanti di texture, istanze per arredi ripetuti, eliminare geometria non visibile e arredi non necessari, compressione Draco/Meshopt e KTX2, LOD per gli oggetti più pesanti. Il file originale non va modificato: l’ottimizzazione avviene in memoria o su una copia esportata.

---

## 6. Fase successiva: file SKP

La prima versione legge **solo GLB**; i file SketchUp `.skp` non sono supportati. Per il futuro:

- il modo più solido è convertire l’`.skp` in GLB con l’esportatore glTF di SketchUp (versione 2023 o successiva) o con un convertitore dedicato, mantenendo gerarchia, nomi, unità e `extras`;
- l’app è già pronta a leggere gerarchia, `extras`, camere e correzioni di scala/orientamento dal GLB prodotto;
- se si vuole importare direttamente l’`.skp` nel visore servirebbe un convertitore lato server o un modulo WASM dedicato: va valutato a parte, anche per i limiti di licenza e di fedeltà dei materiali;
- dopo l’esportazione, verificare sempre che i nomi dei gruppi siano leggibili (il modello di prova ha nomi generici cinesi) e che il conteggio di triangoli/draw call rientri nei budget sopra.

---

## 7. Struttura del progetto

```
app/
  index.html              interfaccia desktop (libreria, visore, menu, HUD, guida, errori)
  src/main.js             scena Three.js, caricamento, collisioni, navigazione, XR, strumenti, UI
  src/panel.js            pannello VR su canvas (pagine, aree cliccabili, hover)
  src/glb.js              validazione GLB, loader e decodificatori, statistiche, miniature, errori
  src/storage.js          IndexedDB modelli, preferenze, lettura file con avanzamento
  src/style.css           stile dell’interfaccia
  public/models/          showroom.glb (modello dimostrativo)
  public/decoders/        Draco e Basis/KTX2 per l’uso offline
  public/icons, manifest.webmanifest
  scripts/make-sw.mjs     genera dist/sw.js con elenco file versionato
  scripts/smoke-test.mjs  test funzionale completo desktop con Playwright
  scripts/verify-ui.mjs   test mirato su albero livelli e pannello VR
  scripts/pwa-test.mjs    test service worker, ricarica offline e modello offline
  dist/                   build pronta da pubblicare
```

Test funzionale desktop (in questo ambiente richiede le librerie locali in `../.pw-libs`):

```bash
cd app
export LD_LIBRARY_PATH="$PWD/../.pw-libs/root/usr/lib/x86_64-linux-gnu:$PWD/../.pw-libs/root/lib/x86_64-linux-gnu"
export FONTCONFIG_FILE="$PWD/../.pw-libs/fonts.conf"
BASE_URL=http://localhost:3000/ node scripts/smoke-test.mjs
```

I test richiedono che `npm run preview` sia attivo; salvano schermate, pagine del pannello VR e risultati in `../shots/`. Per i soli test mirati: `node scripts/verify-ui.mjs` e `node scripts/pwa-test.mjs`. Non sostituiscono una prova su visore.
