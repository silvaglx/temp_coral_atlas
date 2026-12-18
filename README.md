# Coral larval connectivity map (work in progress)

Interactive map of simulated larval connectivity among temperate coral sites along the coast of Japan.

**Live page:** https://silvaglx.github.io/temp_coral_atlas/

## Layout

| Path | What it is |
|---|---|
| `index.html`, `style.css`, `app.js` | the web page |
| `data/` | site positions and mean connectivity probabilities |
| `prep/prepare_data.py` | builds `data/` from the simulation outputs |
| `lib/leaflet/` | [Leaflet](https://leafletjs.com) 1.9.4 (BSD-2-Clause) |

## Run locally

```bash
python -m http.server 8000
# then open http://localhost:8000
```

All rights reserved. Please contact the author before reusing the data.
