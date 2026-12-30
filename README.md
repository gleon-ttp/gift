# Buongiorno Francesco, ti stiamo aspettando in pista

Formula 1 in 3D per il telefono: un solo giro di 13 km, dall'alba al tramonto, con sei ricordi lungo la strada.
Due modi: **Giro singolo con i ricordi** e **Gara con avversari** (sette rivali, un giro, si parte ultimi, niente ricordi).

**Si gioca qui:** https://gleon-ttp.github.io/gift/

## Mettere le foto

Carica in [`public/assets/memories/`](public/assets/memories) (Add file → Upload files, ramo `main`) le foto con questi nomi esatti, minuscoli:

`foto-1.jpg` `foto-2.jpg` `foto-3.jpg` `foto-4.jpg` `foto-5.jpg` `foto-6.jpg`

Il sito si aggiorna da solo in un paio di minuti. Verticali o orizzontali vanno bene entrambe.
Il repository e il sito sono pubblici: chiunque abbia il link vede le foto.

Didascalie e ricordi in più si cambiano in `public/memories.json`. Per aggiungerne uno basta una voce:

```json
{ "file": "foto-7.jpg", "caption": "Testo", "at": 0.95 }
```

`at` è il punto del giro (0 = partenza, 1 = traguardo). Se lo togli da tutte le voci, i ricordi si distribuiscono da soli.
Una voce senza `file` è un messaggio (`title` e `caption`). Le parole del traguardo stanno in `finale`.

## Comandi

| | Telefono | Tastiera |
|---|---|---|
| Sterzo | si inclina il telefono come un volante (o pollice, dal menu) | ← → |
| Gas / freno | pollice destro / sinistro | ↑ / ↓ |
| Marce (se manuale) | − / + | Q / E |
| Visuale, rimetti in pista, pausa | icone in alto | C, R, P |

In alto a destra il navigatore annuncia la prossima curva: si spegne da Impostazioni. Per togliere le barre del browser c'è «Schermo intero»; su iPhone si aggiunge il gioco alla schermata Home.

## Sviluppo

```
npm ci && npm run dev     # test: npm test, build: npm run build
```

- `src/physics` fisica pura a 240 Hz: carichi per ruota, deriva, ellisse di aderenza, deportanza, superfici
- `src/track` tracciato, traiettoria ideale, velocità obiettivo
- `src/ecs`, `src/systems` mondo a entità e componenti, sistemi a passo fisso e a fotogramma
- `src/game/rivals.ts` avversari: passo (`LEVELS`), sorpassi, griglia e classifica
- `src/render` modelli e materiali; `scripts/models/build.py` genera `car.glb`, `rival.py` la versione leggera per gli avversari
- `?auto=8` fa guidare il pilota automatico a velocità 8x, per collaudo

Texture di asfalto, erba, ghiaia, coppi e intonaco: [Poly Haven](https://polyhaven.com), licenza CC0. Suoni e musiche sono sintetizzati dal codice; la melodia di "Tanti auguri" è di pubblico dominio.
