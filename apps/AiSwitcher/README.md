# AI Switcher — archivio privato cifrato

PWA statica in italiano, pubblicabile su Vercel. Non usa un backend applicativo né un database Vercel.

## Sicurezza dell’archivio

- Al primo avvio viene creata una password principale (minimo 12 caratteri) e una chiave di recupero casuale mostrata una sola volta.
- I dati in IndexedDB sono salvati come ciphertext AES-256-GCM: non vengono mantenuti in chiaro nel database locale.
- La chiave principale è casuale; viene protetta da due chiavi di sblocco indipendenti: password e chiave di recupero. Entrambe usano PBKDF2-HMAC-SHA-256 con salt casuale e 600.000 iterazioni.
- La chiave di cifratura e i dati in chiaro restano in memoria solo mentre l’archivio è sbloccato.
- Blocco automatico dopo 15 minuti di inattività, più pulsante di blocco manuale.
- Export e Google Drive contengono esclusivamente il vault cifrato, inclusi i file allegati.
- Gli allegati sono convertiti in dati binari all’interno del vault e protetti dalla stessa cifratura AES-256-GCM; nomi, metadati e contenuti sono quindi cifrati insieme.
- Google Drive riceve il backup solo dopo un'azione esplicita: **Carica backup**. Su un nuovo dispositivo scegliere **Ripristina da Drive**, poi sbloccare con la password principale.
- La chiave di recupero permette di sbloccare l’archivio se si dimentica la password. Non è possibile recuperare i dati se si perdono entrambe.

### Nota sui dispositivi condivisi

La cifratura protegge il database e i backup. Quando l’archivio è sbloccato, chiunque abbia accesso alla sessione del browser può vedere i dati. Bloccare l’app prima di lasciare il dispositivo e usare un account utente separato sul sistema operativo.

## Accesso agli assistenti AI con account personali

La scheda **Account AI** contiene collegamenti rapidi ai siti ufficiali di ChatGPT, Claude, Gemini, Grok, Perplexity, Microsoft Copilot, DeepSeek, Mistral Le Chat, Meta AI e Qwen Chat. Ogni utilizzatore deve accedere o registrarsi direttamente presso il provider con il proprio account. AI Switcher non chiede, riceve o salva password, cookie o codici di accesso.

Per trasferire una conversazione, aprire il progetto, scegliere **Crea riepilogo**, selezionare il servizio di destinazione e premere **Copia contesto e apri assistente**. Nella scheda del provider incollare il testo nella nuova chat. Gli allegati devono essere scaricati da AI Switcher e caricati manualmente nel servizio di destinazione.

**Limiti tecnici importanti:** i collegamenti aprono i siti ufficiali; non incorporano le loro chat dentro AI Switcher. I provider non espongono in modo universale le sessioni gratuite a un'app esterna. Di conseguenza AI Switcher non può leggere automaticamente la cronologia, rilevare quando finisce la quota gratuita, trasferire automaticamente l'intera chat o sincronizzare i file generati. Le quote e le funzioni gratuite dipendono dal provider e dal suo account. L'apertura rapida non garantisce che l'utente sia già autenticato: se necessario dovrà effettuare il login sul sito.

## Pubblicazione su Vercel

1. Estrai lo ZIP e importa la cartella `ai-switcher` in Vercel.
2. Framework preset: **Other**; Build Command vuoto; Output Directory `.`.
3. Pubblica. Per PWA e Google OAuth serve HTTPS (fornito dal dominio Vercel).

## Google Drive (configurazione una tantum)

1. In Google Cloud Console crea/seleziona un progetto e abilita **Google Drive API**.
2. Configura la schermata consenso OAuth.
3. Crea un OAuth Client ID di tipo **Web application**.
4. Aggiungi l’origine esatta del dominio Vercel tra le **Authorized JavaScript origins**.
5. Inserisci il Client ID in Impostazioni > Google Drive e salva.
6. Ogni utente collega il proprio account Google: la cartella `AI Switcher` e il backup vengono creati nel Drive dell’utente che ha autorizzato.
7. Dopo il collegamento, scegliere manualmente **Carica backup** o **Ripristina da Drive**. Non viene caricato nulla automaticamente al collegamento.

L'app usa lo scope `drive.file`, non richiede accesso generale a tutto il Drive. Il token OAuth resta in memoria e non viene salvato nel vault.

## Allegati di conversazione

- Apri un progetto e, nella conversazione interessata, scegli **Allegati**.
- Scarica prima da Claude, Gemini o dall'altro servizio il documento, l'immagine, il video o l'audio prodotto; poi seleziona il file in AI Switcher.
- Gli allegati vengono conservati nella conversazione, cifrati nel vault e inclusi sia nell'esportazione sia nel backup Drive.
- Puoi scaricare nuovamente o eliminare ogni allegato. Il riepilogo di passaggio elenca anche i file associati, ma non li carica automaticamente nel nuovo assistente: dovrai scaricarli da AI Switcher e allegarli alla nuova chat.
- Limiti attuali: 50 MB per file e 150 MB complessivi di allegati per archivio. Il caricamento su Drive usa un trasferimento resumable per gestire backup più grandi.
- I file restano sul dispositivo fino a quando non esegui **Carica backup** su Drive. La sincronizzazione rimane manuale.

## Trasferimento tra dispositivi

Sul dispositivo di origine: sblocca l'archivio, collega il tuo Drive e premi **Carica backup** (oppure esporta il file cifrato). Sul nuovo dispositivo: crea un archivio iniziale solo se richiesto, collega lo stesso account Google e premi **Ripristina da Drive**. Inserisci la password principale originale. Non caricare un nuovo archivio vuoto prima di aver ripristinato il backup esistente.

## Migrazione dalla versione precedente

Se il browser contiene ancora i dati della prima versione, l'app li rileva e li importa nell'archivio cifrato al momento della creazione della password; poi elimina le vecchie chiavi in chiaro da IndexedDB.

## Test locale

Apri la cartella tramite un server statico (non `file://`), ad esempio `python -m http.server 8000`, poi visita `http://localhost:8000`. La Web Crypto API richiede un contesto sicuro: HTTPS o localhost.

## Limiti da conoscere

- La sincronizzazione è manuale: non è una sincronizzazione automatica bidirezionale e non fonde modifiche concorrenti. Gli allegati fanno parte del backup cifrato e vengono trasferiti insieme al vault. Prima di cambiare dispositivo, carica il backup più recente.
- Se dimentichi la password usa la chiave di recupero. Se perdi entrambe, i dati non sono recuperabili.
- L’ID OAuth è pubblico per definizione e identifica l’app; non è una password. Ogni utente autorizza il proprio Drive.
- La sicurezza dipende anche dal dispositivo e dal browser: un dispositivo compromesso o una sessione lasciata sbloccata può esporre i dati.
