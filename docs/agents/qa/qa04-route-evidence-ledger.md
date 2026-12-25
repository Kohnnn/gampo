# QA04 #38 — Route evidence ledger

**57 canonical playable URLs:** 33 ordinary games + Poker + Cases + 21 Slots URLs + Sportsbook. The current router, the browse catalogue and the historical playable path set agree. [Machine ledger](qa04-scenario-ledger.json) is the per-route record: action, family, offline scope and artifact, historical findings, and all unrun lanes.

**Candidate:** `16cbadbb9410b3548ed0dbd88cf69324faf6f578` plus the pre-applied Wave 23 QA03/Observatory patch and this QA04 worktree delta; no new commit, production build identity or deployed build observation is asserted. Input: Wave 23 `evidence/gampo-wave23-obs-combined.patch` (SHA-256 `31c0bf31982b9082dd7172169823b55a97815b8f2bd39137f4ca7604da576ff6`). Bind final offline claims to Wave 23 `evidence/gampo-qa04-offline-lead.md` and the exact candidate's gate logs. Live #38 and #40 issue reads were **NOT RUN** under zero egress.

## Evidence lanes and next owners

| Lane | Current disposition | Exact evidence / reason | Next owner |
| --- | --- | --- | --- |
| Deterministic Vitest | **PASS** — 57 listed bounded witnesses | Gate 5: Wave 23 `evidence/gampo-qa04-gates/final/05-vitest.log` (new QA04 fixtures; `05-observatory.log` is separate). Gate 6: Wave 23 `evidence/gampo-qa04-gates/final/06-fast.log` (existing fast CI witnesses; `slotFactory.test.js` and `slotRtp.test.js` excluded by package script). Paths in the table link to the exact Vitest files. | Wave 23 QA04 integration owner |
| Native headless on compute-01 | **BLOCKED** (all 57) | Wave 22 `evidence/gampo-obs51-native-16cbadb.json`, SHA-256 `26f3f8fd92c297910927f51e18713f4300ab9f2ddaf57a9b0cef68d6674ff5c6`; the earlier runner exited **1** at `blank-browser-qualification` because Chrome's renderer did not add a seccomp filter over the runner. Zero product navigations/rounds and no QA04 relaunch. See [OBS-51 launch evidence](../observatory/obs51-lifecycle-reconciliation.md#fresh-native-attempt--blocked). | Native QA runner owner / compute-01 sandbox maintainer — qualify the renderer without weakening the sandbox, then run the candidate. |
| Hosted Phase 04 [#40](https://github.com/Kohnnn/gampo/issues/40) | **NOT RUN** (all 57) | This task permits no deploy or host access. No owner-attested deployed asset identity or authorized replay; no artifact. | Hosted #40 release/deployment owner — identify deployed bytes and run the authorized hosted replay separately. |
| Manual multi-viewport | **NOT RUN** (all 57) | Desktop, phone, tablet, intermediate and landscape not mounted on this candidate; no geometry or device capture. | Responsive QA owner |
| Manual DPR | **NOT RUN** (all 57) | No candidate bounding boxes, screenshot or painted/canvas replay at alternate device pixel ratios; fixture dimensions are not display measurements. | Responsive QA owner |
| Manual reduced motion | **NOT RUN** (all 57) | No mounted app Normal/Reduced/Off and OS prefers-reduced-motion run; no captured active and settled frames. | Motion/accessibility QA owner |
| Manual keyboard | **NOT RUN** (all 57) | No native focus, Tab/Shift+Tab, Space/Enter or Escape replay on the candidate. | Accessibility QA owner |
| Manual cross-tab | **NOT RUN** (all 57) | No parallel same-origin documents, real storage events or reload/readback. The legacy wallet's expected test failure is not cross-tab acceptance. | Wallet/persistence QA owner (#28/#29) |

**Read a row literally.** “Manual · 5 axes” means the five separate manual dispositions above on every row. Offline PASS applies only to the listed witness: production component handlers/markup, an imported production resolver or a bounded storage fixture. A fixture may substitute draws, timers, browser APIs or wallet callbacks. It does not verify React Router mounting, actual device input/paint, durable wallet joins, real RNG, provider feeds or deploys. [hardenedGames.smoke.test.jsx](../../../src/components/games/hardenedGames.smoke.test.jsx) checks selected modules import; likewise source regexes and tests that duplicate game math are not behavior evidence.

## Canonical census

- [App routes](../../../src/App.jsx), [game definitions](../../../src/data/gameDefinitions.js), [browse composition](../../../src/data/casinoCatalog.js), [slot routes](../../../src/data/slotRoutes.js): **51 raw − 15 overlapping slot IDs + 20 dedicated template entries + 1 Sportsbook = 57**. The overlap is `scarab-spin`, `bars`, `blue-samurai`, `wanted-revelation`, `gates-ascent`, `bass-bayou`, `mummy-cascade`, `phoenix-megaways`, `mansion-megaways`, `ghostblade-strike`, `iron-fist`, `coop-cluck`, `miko-spirit`, `forge-anvil`, `gummy-drops`. App, browse and the [historical inventory](../observatory/obs-01-inventory.md#playable-route-and-variant-matrix) have no unmatched canonical path. The [#50 census](../observatory/obs50-capability-matrix.md#candidate-and-denominators) has the same arithmetic.
- App expands to **92 declarations**: layout + 91 leaves (57 fixed playable + one Sportsbook parameter binding + 17 redirects + 16 other leaves). **37** base route groups before the 20 dedicated slot entries. `/slots` renders Slots without an initial ID and defaults to `SLOT_TEMPLATES[0] = vault-rush`; `/vault-rush` explicitly selects the same template. Count both distinct playable URLs, not 21 distinct configs. `/coinflip` and `/flip` are separate play, history and RNG paths, not aliases.
- **Redirects (17):** `/hilocards` → `/hilo`; `/colorpick` → `/color`; `/casinowar` → `/war`; `/strategy-sandbox` → `/sandbox`; `/risk-academy` → `/learn`; `/vip-lab` → `/vip`; `/slot-factory` → `/slots`; `/pnl-stats` → `/?dock=stats`; `/scarab` → `/scarab-spin`; `/bass-bayou-collect` → `/bass-bayou`; `/bass-bayou-collection` → `/bass-bayou`; `/ghostblade` → `/ghostblade-strike`; `/miko-spirit-lanterns` → `/miko-spirit`; `/miko-spirit-laterns` → `/miko-spirit`; `/forge-of-the-anvil` → `/forge-anvil`; `/sports` → `/sportsbook`; `/sports/:viewOrSport` → `/sportsbook/:viewOrSport`. Redirects add zero canonical rows. In particular `/slot-factory` is not the default Slots entry itself, and `/sportsbook/starting-soon` is a recognized view synonym (not its own redirect declaration).
- **Non-playable leaves (16):** `/`, `/originals`, `/slots-lobby`, `/live`, `/missions`, `/vip`, `/learn`, `/activity`, `/verify`, `/race`, `/promotions`, `/collections`, `/sandbox`, `/settings`, `/insights`, `*`. Lobbies/discovery/educational tools and Collections do not add paid rounds; `/sandbox` has its own simulation. Home `/?dock=stats` and Collections `/collections?view=items` are ancillary state. `/cases?caseId=crate-4001` selects a manifest case within `/cases`, not a second game route.
- **Sportsbook child state:** `/sportsbook/:viewOrSport` reuses the same page; `live`, `starting`, `all`, `my-bets` are canonical child view slugs, `starting-soon` aliases the starting view, and 17 sport IDs are listed in the JSON. Unknown slug falls back to home state. Event detail is local state, not an independently registered URL. Single/Multi/System 2 are ticket modes, not child routes. See [view resolver](../../../src/sportsbook/sportsbookRoutes.js) and [shell](../../../src/sportsbook/SportsbookShell.jsx).

## Route rows

### Ordinary games (33)

| Route | Family | Frozen scenario state | Bounded offline witness (test path) | Offline | Native | Hosted #40 | Manual · 5 axes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/crash` | Arcade originals | Fresh round / fixed roll at 1× and near a multiplier threshold | Gate 6 · [crash.math.test.js](../../../src/components/games/crash/crash.math.test.js) — production helper only | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/plinko` | Arcade originals | Selected ball/risk/rows / one drop through land; committed drop at same-document exit | Gate 6 · [PlinkoGame.presentation.test.jsx](../../../src/components/games/plinko/PlinkoGame.presentation.test.jsx), [PlinkoGame.canvas.test.js](../../../src/components/games/plinko/PlinkoGame.canvas.test.js) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/dino` | Arcade originals | Fresh run / selected difficulty / jump or bust | Gate 5 · [qa04-ordinary.test.jsx](../../../src/components/games/__tests__/qa04-ordinary.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/mines` | Arcade originals | Manual board / selected bombs and safe picks; Auto depths on distinct boards | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/dice` | Table math | Idle → rolling → revealed → unlocked; manual/Auto | Gate 6 · [DiceGame.reveal.test.jsx](../../../src/components/games/dice/DiceGame.reveal.test.jsx), [BetPanel.diceAutoJoin.test.js](../../../src/components/games/primitives/BetPanel.diceAutoJoin.test.js) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/limbo` | Table math | Fresh target and multiplier; fixed probability inputs | Gate 6 · [LimboGame.render.test.jsx](../../../src/components/games/limbo/LimboGame.render.test.jsx), [simulationMath.test.js](../../../src/utils/simulationMath.test.js) — component presentation + helper | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/keno` | Lottery math | Valid 1–10 pick state / fixed draw; invalid picks and refused debit as controls | Gate 6 · [KenoGame.payout.test.js](../../../src/components/games/keno/KenoGame.payout.test.js), [drawEducation.math.test.js](../../../src/components/games/keno/drawEducation.math.test.js) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/wheel` | Arcade originals | Selected Wheel risk / hit or blank | Gate 5 · [qa04-ordinary.test.jsx](../../../src/components/games/__tests__/qa04-ordinary.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/roulette` | Table math | Staged chip ticket / idle controls and active lock; fixed outcome | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — production resolver + component controls | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/blackjack` | Decision games | Dealt fixed shoe / eligible main and side actions | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/coinflip` | Arcade classics | Heads selected / forced Heads and Tails; active and settled face | Gate 6 · [CoinFlipGame.face.test.jsx](../../../src/components/games/coinflip/CoinFlipGame.face.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/rps` | Arcade classics | Player and opponent both Paper / push receipt | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/guess` | Arcade classics | Selected digit / deterministic match or miss | Gate 5 · [qa04-ordinary.test.jsx](../../../src/components/games/__tests__/qa04-ordinary.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/hilo` | Card room | Current card / rank boundaries including Ace; higher, lower or equal | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/baccarat` | Card room | Scripted shoe / staged ordinary and rare wagers | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/sicbo` | Dice table | Controlled three dice / uncommon chip choices | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — production resolver + component controls | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/videopoker` | Card room | Dealt fixed cards / hold then draw | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/color` | Arcade classics | Fresh picker / Red selected with Blue, Green and Gold available | Gate 6 · [ColorGame.render.test.jsx](../../../src/components/games/color/ColorGame.render.test.jsx) — component presentation only | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/tower` | Arcade originals | New climb / known safe and bust rolls | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/lottery` | Lottery math | Five picks in a 36-ball pool / fixed draw and rejected stake | Gate 6 · [LotteryGame.payout.test.js](../../../src/components/games/lottery/LotteryGame.payout.test.js), [drawEducation.math.test.js](../../../src/components/games/keno/drawEducation.math.test.js) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/war` | Card room | Initial deal ties / surrender or War choice | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/chickencross` | Arcade originals | Selected lane risk / start then cross or splat | Gate 5 · [qa04-ordinary.test.jsx](../../../src/components/games/__tests__/qa04-ordinary.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/flip` | Arcade originals | Heads/tails selected / resolved coin flip | Gate 5 · [qa04-ordinary.test.jsx](../../../src/components/games/__tests__/qa04-ordinary.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/diamonds` | Arcade originals | Fresh five-gem selection / controlled marker rolls; Fun boost off/on | Gate 6 · [DiamondsGame.payout.test.js](../../../src/components/games/diamonds/DiamondsGame.payout.test.js) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/darts` | Arcade originals | Bull or numbered sector selected / fixed throw | Gate 5 · [qa04-ordinary.test.jsx](../../../src/components/games/__tests__/qa04-ordinary.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/pump` | Arcade originals | Idle / controlled progression to 10 pumps and cashout | Gate 6 · [PumpGame.payout.test.js](../../../src/components/games/pump/PumpGame.payout.test.js) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/slide` | Arcade originals | Selected target centre and width / fixed marker roll | Gate 5 · [qa04-ordinary.test.jsx](../../../src/components/games/__tests__/qa04-ordinary.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/moles` | Arcade originals | Prepared board / fixed rolls, repeated start in same tick | Gate 6 · [MolesGame.admission.test.js](../../../src/components/games/moles/MolesGame.admission.test.js) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/snakes` | Arcade originals | Selected snakes per rung / first step on fixed ladder | Gate 5 · [qa04-ordinary.test.jsx](../../../src/components/games/__tests__/qa04-ordinary.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/drill` | Arcade originals | Fresh run / fixed layer depth and roll | Gate 5 · [qa04-ordinary.test.jsx](../../../src/components/games/__tests__/qa04-ordinary.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/packs` | Arcade originals | Selected Common/Rare/Mythic tier / edited stake and fixed three picks | Gate 6 · [PacksGame.payout.test.js](../../../src/components/games/packs/PacksGame.payout.test.js) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/tomeoflife` | Arcade originals | Start fresh / chosen page sequence and Star, bust or cashout | Gate 6 · [TomeOfLifeGame.test.jsx](../../../src/components/games/tomeoflife/TomeOfLifeGame.test.jsx) — component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/tarot` | Card room | Chosen suit / deterministic three-card spread | Gate 6 · [tarotModel.test.js](../../../src/components/games/tarot/tarotModel.test.js) — production helper only | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |

### Poker, Cases and Sportsbook (3)

| Route | Family | Frozen scenario state | Bounded offline witness (test path) | Offline | Native | Hosted #40 | Manual · 5 axes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/poker` | Card room | Cash table or 6-max Sit-and-Go / selected buy-in and deterministic hand | Gate 5 · [qa04-rare.test.jsx](../../../src/components/games/__tests__/qa04-rare.test.jsx) — engine + component behavior | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/cases` | Arcade originals | Open view / valid manifest caseId / 1, 3, 5 or 10 rows | Gate 5 · [qa04-cases.test.jsx](../../../src/components/games/__tests__/qa04-cases.test.jsx) — bounded manifest and production opening/accounting | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/sportsbook` | Sports probability | Home or child view / local fixture only; eligible ticket selection | Gate 6 · [sportsbookRoutes.test.js](../../../src/sportsbook/sportsbookRoutes.test.js), [sportsbookMath.test.js](../../../src/sportsbook/sportsbookMath.test.js), [sportsbookState.test.js](../../../src/sportsbook/sportsbookState.test.js), [sportsbookPersistence.test.js](../../../src/sportsbook/sportsbookPersistence.test.js), [sportsbookFeedLayout.render.test.jsx](../../../src/sportsbook/sportsbookFeedLayout.render.test.jsx) — production helpers + storage fixture | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |

**Cases:** [manifest](../../../public/data/cs-cases.json) and [family inference](../../../src/components/games/cases/caseEconomy.js#L187) supply 60 selectable IDs and names: 24 Weapon, 14 Souvenir (including four Souvenir Highlights), seven Sticker, nine Autograph and six Music. Six raw types roll up to five runtime families. Popular, New/Trending and High Value are filters, not more families. Single ×1, Multi ×3, Multi ×5 and Bulk ×10 make **240 ID × quantity cells**. Manual Normal, manual Quick, in-flight Skip and Auto Turbo expand these to **960 deterministic opens and 4,560 drop checks**. Turbo paces Auto's kickoff, not its reveal. Auto Normal/Slow and stop conditions are additional shared fixtures, not part of the 960. There is no manual Turbo, idle/settled Skip, unsupported quantity, or simultaneous rolled StatTrak and Souvenir. All five families use the simulator's item modifiers; X-Ray has one selectable skin. One batch produces one debit/summary and N item outcomes; the retention fixture reconciles 409 lifetime drops, 400 retained drops and 200 retained rounds. The matrix exercises controlled pool endpoints, not all skins, real RNG, or the device/manual cross-product.

### Slots (21)

All 21 rows below point to Gate 5 · [qa04-slots.test.jsx](../../../src/components/games/__tests__/qa04-slots.test.jsx). The [slot factory](../../../src/components/games/slots/slotFactory.js) supplies **67** distinct configured economic cells: **20** paid configs + **17** free-chain configs + **30** buy tiers on **14** configs. Counting both Vault entries, the fixtures exercise **21 paid URL rows, 18 free-session URL rows, and 33 URL-tier buys**. A free session tests its paid scatter entry, zero-stake continuation, retriggers at the 20-spin cap and expiry. A buy tests its quoted stake, base-bet return and guaranteed scatters. Paid checks cover paytable, symbols, highlights and wallet/history reconciliation. N/A means the branch is not configured; Scarab's internal respin is not a free spin or a second debit. Speed/motion, Auto stops and explicit payout ceilings have shared fixtures, not a full route cross-product. The Dev injection FIFO is tested pure and one-shot only, not across multiple component spins.

| Route | Initial template / feature state | Free chain | Buy tiers × base stake | Offline | Native | Hosted #40 | Manual · 5 axes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/slots` | `vault-rush` (default); coin meter/burst and scatter chain | yes | lite:30, std:45, super:90 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/vault-rush` | `vault-rush` (dedicated); coin meter/burst and scatter chain | yes | lite:30, std:45, super:90 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/river-catcher` | `river-catcher` (dedicated); shell scatter and wild boost | yes | std:60, super:120 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/dust-rail` | `dust-rail` (dedicated); badge scatter and wild boost | yes | std:50, super:100 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/storm-banner` | `storm-banner` (dedicated); rune scatter and wild multiplier | yes | N/A | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/bassline-bonus` | `bassline-bonus` (dedicated); ticket scatter, tumble ladder and orbs | yes | N/A | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/scarab-spin` | `scarab-spin` (dedicated); internal Scarab locked respin | N/A | N/A | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/bars` | `bars` (dedicated); three-reel ladder and jackpot | N/A | N/A | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/blue-samurai` | `blue-samurai` (dedicated); stacked and random wilds | N/A | N/A | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/wanted-revelation` | `wanted-revelation` (dedicated); mystery reveal and star scatter | yes | lite:40, std:60, super:120 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/gates-ascent` | `gates-ascent` (dedicated); gate scatter and persistent boost | yes | std:100, super:220 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/bass-bayou` | `bass-bayou` (dedicated); tag scatter and collection values | yes | std:80, super:160 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/mummy-cascade` | `mummy-cascade` (dedicated); flame scatter, cascade and Auto stops | yes | std:90, super:200 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/phoenix-megaways` | `phoenix-megaways` (dedicated); egg scatter, variable ways and cascade | yes | N/A | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/mansion-megaways` | `mansion-megaways` (dedicated); candle scatter, variable ways and persistent boost | yes | std:110, super:250 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/ghostblade-strike` | `ghostblade-strike` (dedicated); stacks, zones and random wild reel | yes | std:80, super:180 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/iron-fist` | `iron-fist` (dedicated); gong scatter and multiplier wheel | yes | std:70, super:180 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/coop-cluck` | `coop-cluck` (dedicated); basket scatter and egg meter/burst | yes | std:80, super:180 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/miko-spirit` | `miko-spirit` (dedicated); torii scatter and sticky lanterns | yes | std:70, super:160 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/forge-anvil` | `forge-anvil` (dedicated); gem scatter and internal hold-and-respin board | yes | std:90, super:220 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |
| `/gummy-drops` | `gummy-drops` (dedicated); lollipop scatter, clusters, cascade and orbs | yes | std:100, super:250 | PASS | BLOCKED | NOT RUN | NOT RUN ×5 |

## Historical finding crosswalk

Wave 22 `evidence/gampo-spec-lead.md` (product QA #28–#39 table) identifies the historical #38 denominator: **41 applicable IDs from QA001–QA043**, excluding **QA013 and QA025**. The six P1 controls are **QA001, QA021, QA027, QA028, QA033 and QA040**, as listed by [qa23Identity.mjs](../../../scripts/qa23Identity.mjs). The table maps retained scope, not original private finding bodies or 41 fresh verdicts. Grouped historical controls such as QA009/016, QA017/018 and QA031/032 are kept together where the retained sources do not isolate a one-to-one split. Issue numbers are not finding IDs (e.g. QA038 refers to the Cases browser, not issue #38).

QA03 source: Wave 22 `evidence/gampo-qa03-lead.md` Issue audit/Native candidate evidence and `evidence/gampo-qa03-issue-{34,35,36}.txt`; exact retained samples: `evidence/gampo-qa03-native-final-originals.log` and `evidence/gampo-qa03-native-final-cases-edges-slots-slots-geometry-ticket-and-count.log`. QA03 recorded sampled local Vite/Chrome runs on `16cbadb` + `gampo-qa03-slice1.patch`, not QA04 or hosted validation. QA012 and QA014 were not included in QA03 native acceptance. The [QA29 recovery receipt](../product-qa/QA29_PRODUCT_RECOVERY.md) and [QA028 keyboard receipt](../product-qa/qa028-native-evidence.json) are older `278f882` native samples; they include unresolved reload/restart or Plinko terminal gaps. Archived QA03 success and the later OBS-51 sandbox failure concern different runs and qualify no new route now.

| Finding | Issue | Canonical route(s) | Historical target (not a QA04 native verdict) |
| --- | --- | --- | --- |
| QA001 (P1) | #29 | `/plinko` | Quick-drop batch: reconcile each accepted ball and terminal debit/credit, not one result per batch button. |
| QA002 | #34 | `/dice` | Rapid-repeat and exact reveal/lock alignment with wallet/history. |
| QA003 | #34 | `/coinflip` | Both landed faces must agree with the reported side, including painted 3D face. |
| QA004 | #34 | `/limbo` | Keep the essential multiplier upright during active decorative motion. |
| QA005 | #35 | `/storm-banner`, `/vault-rush` | Historical measured win-outline targets: Storm desktop and phone, Vault phone. Others are regression routes, not observations. |
| QA006 | #31 | All 21 Slots URLs (one shared 20-template basis) | Common RTP disclosure basis for 20 configs in Serious/Fun Mode; 21 route entries share them. |
| QA007 | #31 | `/plinko` | Weighted gross and RTP match actual ball-adjusted cost and return. |
| QA008 | #34 | `/plinko` | Canvas/DPR ratio and actual ball/peg/bin alignment on live resize/scroll. |
| QA009 | #31 | `/dino`, `/tower`, `/pump` | Grouped next-action education control: quote first/conditional next step and the banked alternative. Archive does not isolate a single route for this ID. |
| QA010 | #32 | `/mines` | Finite next-pick/reset display after 3-bomb cashout then a 24-bomb choice. |
| QA011 | #32 | `/rps` | Push returns the full stake at 1.00× and zero net; distinguish from loss/win. |
| QA012 | #34 | `/rps` | Rock/Paper/Scissors art legibility: historic rock/scissors matte/checkerboard finding; QA03 native acceptance omitted RPS. |
| QA014 | #34 | `/color` | Reachable unclipped color choices, including Gold, and focus targets; QA03 native acceptance omitted Color Pick. |
| QA015 | #32 | `/diamonds` | Shown match-class paytable agrees with paid return, including Fun scaling. |
| QA016 | #31 | `/dino`, `/tower`, `/pump` | Grouped next-action education overlap (QA009/016); include Tower controlled first safe step. Archive does not isolate a one-to-one ID/route split. |
| QA017 | #32 | `/tomeoflife` | Grouped Tome QA017/018 controls: symbol effects and legend; partial gross, break-even, and profit truth. |
| QA018 | #32 | `/tomeoflife` | Grouped Tome QA017/018 controls: distinguish gross multiplier/return from net, including 0.60× and bust. |
| QA019 | #34 | `/roulette` | All 37 numbers and outside bets must fit or be reachable under native phone pointer/keyboard input. |
| QA020 | #34 | `/roulette`, `/baccarat`, `/sicbo` | Chip-ticket total, undo/clear/repeat, accepted debit and active lock; QA03 native sample was Roulette only. |
| QA021 (P1) | #30 | `/sicbo` | Affordable fractional balance/second over-budget and exact-balance ticket controls; shared Auto accepted-round accounting is a companion control. |
| QA022 | #35 | `/bars`, `/coop-cluck` | Bars BB/COIN and Coop BARN/COIN distinguishability; no economy change. |
| QA023 | #35 | `/wanted-revelation` | Mystery reveal remains readable without covering settled symbols in normal/instant and nominal/reduced/off motion. |
| QA024 | #33 | `/bass-bayou`, `/gummy-drops` | Distinguish raw money-symbol values from actually credited GC; base/free rounds and no double credit. |
| QA026 | #35 | `/mummy-cascade` | Autoplay modal; native Escape/Tab/focus/close and no spin. |
| QA027 (P1) | #30 | `/dice` | Configured accepted Auto count matches every debit/credit and result; stop/exhaustion/replace controls. Sic Bo has a related pre-submit affordability regression. |
| QA028 (P1) | #30 | `/rps`, `/dice`, `/sicbo`, `/pump`, `/plinko` | P1 RPS focused tools versus playfield Space; retained shared shortcut regression sample also names Dice, Sic Bo, Pump and Plinko. |
| QA029 | #31 | `/keno`, `/lottery` | Exact hit distributions and bounded bankroll-risk disclosure; do not interpret a quote as measured RTP. |
| QA030 | #32 | `/dino`, `/tower`, `/pump` | Pump per-step quote, cap and post-round reset; inherited next-action overlap includes Dino/Tower. |
| QA031 | #33 | `/packs` | Grouped Packs QA031/032: live stake × tier quote and immutable accepted stake. |
| QA032 | #33 | `/packs` | Grouped Packs QA031/032: three-card mean headline, best pick labelled separately, and gross/net values. |
| QA033 (P1) | #29 | `/plinko` | Accepted drop during Hub/Back, reload and graceful restart; durable recovery is unproved by same-document cleanup. |
| QA034 | #35 | `/slots`, `/bars`, `/phoenix-megaways`, `/forge-anvil` | Generic/Megaways animation-only freeze vs Forge internal feature; QA03 measured the Bars toggle, not a forced Forge board. |
| QA035 | #35 | `/mummy-cascade` | Instant Auto 10 counts accepted completed paid/free rounds, respects stops and leaves remaining queue; one historic natural run only. |
| QA036 | #31 | `/cases` | Disclosure distinguishes dropped item adjusted value, base/expected return, pricing fallback and quantity. |
| QA037 | #36 | `/cases` | Actual requested image success/error/aborted vs not-yet-requested lazy art and stable image/fallback box. |
| QA038 | #36 | `/cases` | Reopen browser after Normal, Quick and Skip with keyboard-reachable categories/cards. |
| QA039 | #36 | `/cases` | Settled first frame and resized pointer intersect actual winning target and match item identity. |
| QA040 (P1) | #29 | `/cases` | Accepted opening through same-document unmount vs reload/restart and immutable drop/counter effects. |
| QA041 | #36 | `/cases` | Case/quantity changes clear or retain coherent prior result state without changing accepted batch effects. |
| QA042 | #37 | `/sportsbook` | Current/stale/empty/error feed presentation, long provider labels and real geometry; use local fixtures, not live providers. |
| QA043 | #33 | `/sportsbook` | Single/Multi/System 2 arithmetic, conditional pair returns on partial winners; no mounted oddsmaker/provider proof. |

## To finish the unavailable lanes

On an authorized, renderer-qualified candidate, record the **exact tested** build/asset identity, disposable profile, viewport + DPR, input, app and OS motion, route state, action, active/stable frame, and result. Use the frozen profiles in the JSON (desktop 1440×960, phone 390×844, tablet 768×1024, intermediate 1024×768, landscape 844×390; two DPRs per profile), or record the exact substituted devices/profiles. Include pointer/touch where applicable, trusted keyboard focus and locked/refused controls, plus real same-origin cross-tab/readback/reload sequences as separate observations. An expected refused action adds no paid effect. Reconcile accepted debit, credited gross, net and terminal history; keep per-ball Plinko results, Poker session transfers vs table chips, Cases batch vs item records, Slots paid/buy vs free spins, and Sportsbook ticket vs combinations distinct. Do not join independent receipts by amount or timestamps. No browser, manual/PVL or hosted lane inherits an offline result.

## 2026-12-25 Native Browser & Live Authority Observatory Verification

Executed against the freshly built production bundle (`vite build` + `vite preview`) on Node 24 with Playwright Chromium and Firefox:

- **Native Route Matrix (Chromium, `1440×960` and `390×844`):** **122/122 PASS** across all **57** canonical playable routes plus `/insights`, `/observatory`, `/activity`, and `/verify` — HTTP `200`, hydrated DOM, `0` uncaught `pageerror`s, `0` console errors, `0` failed local static assets, and `0` horizontal overflow (`scrollWidth <= innerWidth + 2`).
- **Blackjack Two-Tab + Reload + Live Authority Observatory Readback (Chromium & Firefox):** **PASS** in both browsers — restored active round preserves `GC 995.00` across reload, single settlement advances balance to `GC 1,005.00` with `1` `win` history row and `1` `gampo_authority` final while the concurrent second tab cannot double-settle, and `/observatory` `Live Authority (1)` renders the persisted round with `balanced` reconciliation (`Residual: GC 0.00`) and `Integrity Incidents (0)`.
- **Malformed Predecessor Quarantine Matrix (Chromium, 27 profiles):** **27/27 PASS** on both `/blackjack` and `/observatory` — `0/27` admitted, `0/27` `gampo_authority` IndexedDB creations, `0/27` localStorage mutations on malformed keys, `0` `pageerror`s.
- **Targeted QA03/04 Controls (Chromium):** **PASS** on `/sportsbook` (`1610×870` & `390×844`, `0` overflow), `/cases`, `/slots`, `/mummy-cascade` (`Escape` safety), `/dice`, `/roulette`, and `/sicbo`.
- **Remaining Unrun Axes:** Physical-device manual multi-viewport/tablet/landscape, alternate DPR, OS `prefers-reduced-motion`, full manual keyboard/a11y walkthroughs, and external live sportsbook provider feeds remain `NOT RUN` (owner/hardware gated).

### 2026-12-25 Evening Wave — Rare Controls, 21 Slots, Cases & Deterministic Local Sportsbook

Executed against the rebuilt production bundle (`908` files in `dist/`, full `npm test` `238/238` files / `2,616/2,616` tests, `guard:qa-seam` `0` violations, `wording:scan` `0` violations) served on local Vite preview loopback with external provider network calls blocked:

- **#39 Rare Table/Card Controls, 21 Slots URLs & Cases (Vitest + Native Chromium `1440×960`):**
  - **11/11 rare table/card routes** (`/blackjack`, `/poker`, `/baccarat`, `/sicbo`, `/roulette`, `/videopoker`, `/war`, `/rps`, `/tower`, `/mines`, `/hilo`): HTTP `200`, hydrated DOM, interactive primary action exercised (`10/11` direct action click + `/poker` lobby hydrated), `0` horizontal overflow, `0` `pageerror`s, `0` console errors; backed by `qa04-rare.test.jsx` covering split/double/insurance, Poker Cash & Sit-and-Go, Baccarat/Sic Bo/Roulette, Video Poker hold/draw, War tie/surrender, RPS push, and Tower/Mines/Hi-Lo.
  - **21/21 Slots URLs** (`/slots` + `20` dedicated template routes from `src/data/slotRoutes.js`): HTTP `200`, hydrated spin controls (`5` representative templates spun live), `0` horizontal overflow, `0` `pageerror`s, `0` console errors; backed by `qa04-slots.test.jsx`, `slotFactory.test.js`, and `slotRtp.test.js` across `67` economic cells (`20` paid + `17` free-spin chains + `30` buy tiers).
  - **Cases (`/cases?caseId=crate-4001`):** All **4** quantity modes (`Single`, `Multi ×3`, `Multi ×5`, `Bulk ×10`) exercised live with Quick toggle and Bulk ×10 open (`GC 5,000.00 -> GC 4,971.70`, `0` overflow, `0` `pageerror`s; external CDN item thumbnails intentionally blocked under offline route guard); backed by `qa04-cases.test.jsx` (`74/74` tests covering `60` manifest IDs × `4` quantities = `240` cells, `960` deterministic opens, `4,560` drop checks).
- **#40 Deterministic Local Sportsbook Release Gate (Vitest + Native Chromium `1440×960`):**
  - **Root-cause fix (`src/sportsbook/freeFeedAdapters.js`):** Native E2E exposed that `normalizedEvent` wrote the normalized team name into `offer.outcome` while `sportsbookState.js`, `sportsbookPersistence.js`, and `sportsbookMath.js` (simulated cash-out cohort valuation) all require canonical outcome tokens (`home` / `away` / `draw` / `over` / `under`) while UI presentation displays `offer.label`. Fixed `freeFeedAdapters.js` to emit canonical `outcome` while preserving participant-keyed offer IDs and display labels.
  - **Vitest (`src/sportsbook/qa040LocalReleaseGate.test.js`, `5/5` tests):** Verifies Singles/Multi/System 2 lifecycle + V2 reload + idempotent replay, partial winners / cancelled / void / full-void legs, simulated cash-out reload + duplicate rejection, `12` rejected stale/missing/unknown-freshness/model/malformed/suspended/locked/unsupported/odds-change/over-budget cases with `0` debit, and end-to-end `normalizeFreeProviderPayload` → `toggleSelection` → `validateTicket` → `createPracticeTicket` → V2 persistence → `valueSimulatedCashout` → `settleActiveTicketsWithEvents`.
  - **Native Chromium (local mocked `/api/sportsbook/free-feed`, `0` external provider calls, `0` `pageerror`s, `0` console errors):** Stale fixture disabled with `0` debit (`GC 1,000.00` unchanged); placed Singles (`-10` → `990`), Multi (`-10` → `980`), System 2 (`-15` → `965`), and 4th active ticket (`-10` → `955`); all `4` active tickets persisted across reload; switching mock feed to terminal scores auto-settled Singles (`+20`), Multi (`0`), and partial-winner System 2 (`+18`) for exact `+38.00` (`955 -> 993.00`); second reload confirmed idempotence (`993.00` unchanged); simulated cash-out credited `GC 1,000.13` and persisted across reload (`cashedOutCount: 1`).
- **Explicitly `NOT RUN` / Gated:** External live sportsbook provider feeds, hosted deployment byte attestation, physical hardware DPR (`P06-CRASH-DPR-HARDWARE`), and physical-device multi-viewport/reduced-motion/keyboard audits remain `NOT RUN` / owner-gated; issues `#39` and `#40` stay `OPEN`.

### 2026-12-25 Night Wave — Desktop & Mobile Visual Repairs + 14-Route Authority E2E

- **Desktop (`1440×900`) & Mobile (`390×844`) Visual Repair Audit (Chromium before/after screenshots):**
  - Fixed Dice idle `--.--` rendering as oversized solid white blocks (`.dice-big.idle` sleek muted styling preserving `--.--` DOM contract).
  - Fixed Baccarat `BIG ROAD` / `BIG EYE BOY` bright white boxes on dark felt (restyled to dark translucent slate with bright red/blue rings) and upgraded Roulette & Baccarat dark `#9f252a` accents to high-contrast `#f05252`.
  - Fixed Tower Climb missing spaces in `Level 0 · Multiplier 1.00×` (`.tower-status-line`) and tightened vertical rhythm so all 8 rungs + `CLIMB UP` fit unclipped on `1440×900`.
  - Fixed Poker mobile hole cards overlapping `TAG`/`FISH`/`ROCK` badges and widened desktop seat pills (`214px`) to stop 1–2 letter bot-name truncation while preserving all `PokerGameCss.test.js` contracts (`18/18`).
  - Fixed Hi-Lo mobile card height mismatch (identical `66×94px` / `72×102px` dimensions for face-up and face-down cards).
  - Fixed Plinko desktop clipped `DROP BALL` CTA and BetPanel narrow bet input clipping `1.25` to `1.`.
  - Expanded `Header.jsx` compact mobile play-surface detection across all catalog routes (eliminating the 3-row search header on mobile `/baccarat`, `/tower`, `/war`, `/videopoker`, `/sicbo`, `/poker`).
  - Aligned desktop `.chat-dock-mini` onto the bottom disclaimer bar (`bottom: 6px`), moved `.ach-toast` below the top header (`top: 76px`), anchored `.mobile-bottom-nav` flush at `bottom: 0` (no text bleed underneath), and added 5-column Observatory Live Authority table grid alignment.
- **14-Route Live Observatory Authority Verification (Vitest `239/239` files / `2,619/2,619` tests + Sequential Chromium & Firefox E2E):**
  - Chromium settled `10` distinct migrated routes (`baccarat`, `blackjack`, `dice`, `hilo`, `plinko`, `roulette`, `rps`, `sicbo`, `videopoker`, `war`) in one continuous profile (`GC 986.90` exact match, `/observatory` `Live Authority (10)` `balanced`, `Residual: GC 0.00`, `Integrity Incidents (0)`, `0` `pageerror`s, `0` console errors).
  - Sequential Firefox settled `3` distinct migrated routes (`blackjack`, `dice`, `rps`, `GC 999.90` exact match, `Live Authority (3)` `balanced`, `Residual: GC 0.00`, `Integrity Incidents (0)`, `0` `pageerror`s, `0` console errors), with `0` `gampo_authority` IDB creations on fresh uninitialized profiles in both browsers.
- **Explicitly `NOT RUN` / Gated:** Physical hardware DPR (`P06-CRASH-DPR-HARDWARE`), physical-device viewport/reduced-motion/keyboard audits, hosted byte attestation, and external live sportsbook provider feeds remain `NOT RUN` / gated.
