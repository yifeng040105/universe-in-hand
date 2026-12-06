# Universe in Hand

A web universe you fly through and play with your bare hands, tracked through a webcam.
Built for Digital Skills, UCL · DfPI 2026–27, by Yifeng Cai.

- **Datasets (images and sounds):** [OneDrive · Universe-in-Hand-datasets](https://liveuclac-my.sharepoint.com/:f:/g/personal/ucbv616_ucl_ac_uk/IgBxjCqyAz15TZTHQ6x97hhuAaW8F_2yWH0TQ4EhTV-41Y8?e=PYvjXS)
- **Process film:** [youtu.be/DW9UL4uwcTY](https://youtu.be/DW9UL4uwcTY)

## Pipeline

| Step | Files | What it does |
|---|---|---|
| 1 · Scrape | `step1_download_data.ipynb` | Downloads 120 star images from the NASA Image and Video Library API and 60 short sounds from the Freesound API, with source and licence for each (`data/images.csv`, `data/sounds.csv`). |
| 2 · Analyse | `step2_ai_analysis.ipynb` | CLIP classifies the images (113 kept); bright-star detection finds 2,666 stars (`data/stars.json`); CLAP and spectral centroid sort the sounds from dark to bright (`data/sounds_analysis.csv`). |
| 3 · Universe | `universe/` | three.js universe with six procedural galaxies, controlled with MediaPipe hand tracking. |
| Server | `app.py` | Serves the pages and runs the Kharon conversation: Whisper (speech to text), Claude (answers), Kokoro (text to speech). |

### Worlds in `universe/`

| World | Game | File |
|---|---|---|
| Aurelia, Thessa Veil, Cygnus Drift | Harp strung between the scraped stars, playing the analysed sounds | `harp.js`, `audio.js` |
| Lyra Bar | Light sequencer drawn in the air | `sketch.js` |
| Kharon | Spoken conversation with a figure from history | `talk.js` + `app.py` |
| Ember Pillars | Live synthesised show, then the performer's fists are yours | `vj.js`, `vjmusic.js` |

Shared: `main.js` (scene, worlds, post-processing), `flight.js` (navigation), `hands.js` + `pose.js` (hand control),
`galaxy.js`, `nebula.js`, `stars.js` (procedural space).

### Early prototype (not part of the final outcome)

`index.html`, `constellation_harp.html`, `td/` and `constellation_nebula.toe` are the first Hand Harp: a 2D harp on a NASA
image that sent hands and strings to a TouchDesigner nebula over WebSocket and built a 3D galaxy in Blender through MCP.

## Run it

```
pip install -r requirements.txt
python app.py
```

Then open <http://localhost:8000/universe/> and press **✋ Hands**.

- The notebooks need a free Freesound API key in the `FREESOUND_KEY` environment variable.
- Kharon needs an Anthropic API key in the `ANTHROPIC_API_KEY` environment variable. Without Whisper or Kokoro installed it falls back to the browser's own speech recognition and voice.
- Kokoro's model files (`kokoro-v1.0.onnx`, `voices-v1.0.bin`) go in `models/`; they are not in this repository.
- Put the datasets from OneDrive in `data/`.

## Credits

- Images: NASA Image and Video Library, public domain.
- Sounds: Freesound.org contributors under CC0, CC BY and CC BY-NC; authors and licences are listed in `data/sounds.csv`.
- Colossus model: Xbot from the three.js examples.
- Libraries: three.js, MediaPipe, Hugging Face transformers (CLIP, CLAP), librosa, faster-whisper, kokoro-onnx.
