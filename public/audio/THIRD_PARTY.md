# Audio Sources & Provenance

GamPo v2.17.0 ships 100% non-8-bit audio: real human-composed CC0-1.0 studio music tracks, real recorded Kenney Casino Foley, and 44.1kHz stereo physical-modeling Foley & room ambience mastered in-repo. All legacy 8-bit chiptune loops (`public/audio/bgm/**/*.ogg`, `scripts/bgmEngine.mjs`) and NES jingles (`jingles_NES05.ogg`) have been retired.

## Real Studio CC0-1.0 Music (`public/audio/studio/`)

- Upstream corpus: [SoundSafari/CC0-1.0-Music](https://github.com/SoundSafari/CC0-1.0-Music) (`CC0-1.0` Public Domain)
- Imported tracks:
  - `macau-velvet.mp3` — *A Good Bass for Gambling* (FreePD, CC0-1.0)
  - `velvet-jazz.mp3` — *Bass Meant Jazz* (FreePD, CC0-1.0)
  - `jade-silk.mp3` — *Coy Koi* (FreePD, CC0-1.0)
  - `imperial-flute.mp3` — *Chinese Flute on London Bridge* (Pixabay / SoundSafari CC0-1.0)
  - `tokyo-synthwave.mp3` — *City Run* (FreePD, CC0-1.0)
  - `neon-club.mp3` — *Backbeat* (FreePD, CC0-1.0)
  - `tactical-heist.mp3` — *Spec Ops* (FreePD, CC0-1.0)
  - `heist-lounge.mp3` — *Patron Saint of Heists* (FreePD, CC0-1.0)
  - `olympus-cinema.mp3` — *Strength of the Titans* (FreePD, CC0-1.0)
  - `boss-overdrive.mp3` — *Battle Ready* (FreePD, CC0-1.0)
  - `showtime-funk.mp3` — *Downtown Boogie* (FreePD, CC0-1.0)
  - `western-duel.mp3` — *Sun Up Gunned Down* (FreePD, CC0-1.0)
  - `bayou-blues.mp3` — *Murder On The Bayou* (FreePD, CC0-1.0)
  - `chill-focus.mp3` — *River Meditation* (FreePD, CC0-1.0)
  - `stingers/fanfare-epic.mp3` — *Fanfare X* (FreePD, CC0-1.0)
  - `stingers/bonus-magic.mp3` — *Magical Transition* (FreePD, CC0-1.0)
  - `stingers/orchestral-hit.mp3` — *Orchestral Hit* (Freesound / SoundSafari CC0-1.0)

## Kenney Casino Audio (`public/audio/kenney/casino/`)

- Source: https://kenney.nl/assets/casino-audio (`CC0-1.0` Public Domain)
- Files: `card-place-1.ogg`, `card-slide-1.ogg`, `card-shuffle.ogg`, `cards-pack-open-1.ogg`, `chip-lay-1.ogg`, `chips-stack-1.ogg`, `chips-collide-1.ogg`.

## Studio Physical-Modeling Foley & Room Ambience

- Locations: `public/audio/common`, `public/audio/slots`, `public/audio/cases`, `public/audio/crash`, `public/audio/dice`, `public/audio/mines`, `public/audio/plinko`, `public/audio/foley`, and `public/audio/ambience`.
- Source: `scripts/genStudioFoley.py` (44.1kHz stereo modal resonators, Karplus-Strong plucked waveguides, filtered room acoustics, stereo plate reverb — zero square/sawtooth 8-bit waveforms).
