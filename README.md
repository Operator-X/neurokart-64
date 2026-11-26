# Afterglow

A browser kart racer where you race against neuroevolved AI rivals that you can **see think** — built from scratch with TypeScript and Three.js, with **zero external assets** (every mesh, texture, particle effect, and Web Audio sound is generated in code).

**[Play Live](https://neurokart-64.vercel.app)** · **[Technical Paper (PDF)](paper/afterglow.pdf)** · **[LaTeX Source](paper/afterglow.tex)**

<table>
  <tr>
    <td width="50%" align="center">
      <img src="paper/figures/menu.jpg" alt="Main menu over a live AI race" /><br />
      <sub><b>Main menu</b> over a live race filmed by the cinematic camera</sub>
    </td>
    <td width="50%" align="center">
      <img src="paper/figures/race.jpg" alt="Mid-drift with lidar fan and neural network overlay" /><br />
      <sub><b>Explainable AI</b>: mid-drift (orange charge), lidar fan, and live 7→10→3 network</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="paper/figures/learn.jpg" alt="Watch AI Learn live neuroevolution" /><br />
      <sub><b>Watch AI Learn</b>: 20 ghost karts evolving live (elites in gold) with fitness sparkline</sub>
    </td>
    <td width="50%" align="center">
      <img src="paper/figures/jump.jpg" alt="Neon Abyss ULTRA boost jump" /><br />
      <sub><b>Neon Abyss</b>: airborne on an ULTRA boost over the 41 m gap</sub>
    </td>
  </tr>
</table>

---

## Features

- **First-principles arcade physics**: fixed 60 Hz deterministic step (`dt = 1/60 s`), hop-to-drift, spark charge stages (blue → **orange** mini-turbo at 0.65 s → **ULTRA** at 1.35 s), banked-track slope gravity, barrier restitution, and ballistic jumps.
- **Zero-asset procedural visuals & Web Audio**: rainbow emissive track ribbon, canvas-drawn curbs/gantries, synthwave sun & shader horizon grid, custom point-sprite sparks/flames, UnrealBloom post-processing, and synthesized engine/screech/boost/void audio.
- **Explainable neural rivals (`AXON`, `SYNAPSE`, `DENDRITE`)**: each rival is a **113-parameter** `7 → 10 → 3` `tanh` MLP driven by 5 egocentric lidar rays plus forward speed and yaw rate. Toggle the overlay (`T`) to watch live lidar hits, neuron activations, weight signs, vehicle dynamics, and a g-g diagram.
- **Emergent drifting & zero-shot transfer**: trained offline by neuroevolution on **Neon Rainbow Circuit** alone (without hard-coded drift rules), agents discovered hop-drifting on their own—cutting best lap time from **28.2 s** (hand-written baseline) to **23.6 s**—and lap all 7 unseen walled tracks zero-shot.
- **Watch AI Learn (`L`)**: runs the same genetic algorithm live in the browser at up to 40× real time with 20 ghost karts per generation, 4 elites, and a live fitness curve—then lets you race the generation you just evolved.
- **8-step interactive tutorial**: teaches hop-drifting and mini-turbos in a blank holodeck *"Training Ground"* world, checking real driving inputs and explaining mistimed releases.
- **Online rooms (`M`, up to 4 players)**: peer-to-peer WebRTC rooms via PeerJS with shareable `?room=` links, host-selected track/laps (or random), optional AI bot fill, 25 Hz snapshots, and 100 ms interpolated remote rendering.
- **Banked Catmull-Rom tracks with O(1) projection**: Taubin-smoothed closed splines sampled into uniform arc-length frames, using a local hint window and 16 m spatial hash fallback. Every circuit and jump is automatically validated before release.

---

## Gallery

<table>
  <tr>
    <td width="50%" align="center">
      <img src="paper/figures/start.jpg" alt="Countdown under the start gantry" /><br />
      <sub>Lights out: race countdown under the procedural start gantry</sub>
    </td>
    <td width="50%" align="center">
      <img src="paper/figures/sunduel.jpg" alt="Drift battle under the synthwave sun" /><br />
      <sub>Cinematic camera: drift battle under the striped synthwave sun</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="paper/figures/duel.jpg" alt="Door to door cornering with sparks" /><br />
      <sub>Door-to-door cornering with drift sparks flying</sub>
    </td>
    <td width="50%" align="center">
      <img src="paper/figures/tutorial.jpg" alt="Interactive tutorial in Training Ground" /><br />
      <sub>8-step tutorial coach in the blank Training Ground</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="paper/figures/lobby.jpg" alt="Online room lobby" /><br />
      <sub>Online room lobby: player slots, bot fill, track preview, and lap count</sub>
    </td>
    <td width="50%" align="center">
      <img src="paper/figures/online.jpg" alt="Online race on Neon Abyss" /><br />
      <sub>Live two-player online room with AI bots on Neon Abyss (<code>NET</code> tags)</sub>
    </td>
  </tr>
</table>

---

## Circuits

Ten circuits ranging from wide flowing sweepers to unrailed nightmare tracks with boost-gated jumps:

| Circuit | Difficulty | Length | Half-width | Walls | Character |
|---|---|---|---|---|---|
| Synapse Speedway | Easy | 1171 m | 10 m | Yes | Long straights, banked sweeper, chicane |
| Lumen Ring | Easy | 972 m | 11 m | Yes | Wide flowing sweepers, gentle chicane |
| Neon Rainbow Circuit | Medium | 916 m | 10 m | Yes | The original: climbing sweeper, infield esses, 20.5 m hairpin |
| Prism Peaks | Medium | 857 m | 10 m | Yes | Crests and dips, one flat-out kicker jump |
| Chroma Coast | Medium | 842 m | 10 m | Yes | Rhythmic S-bends and a banked carousel |
| Cortex Canyon | Hard | 988 m | 10 m | Yes | Summit hairpin, switchbacks, 17 m plunge |
| Spire Run | Hard | 1023 m | 8 m | Yes | 17 m spire of switchbacks, two kickers off corners |
| Vortex Gate | Hard | 1023 m | 8 m | Yes | Double-hairpin gate, climbing high loop, one kicker |
| **Void Spiral** | **Nightmare** | 1753 m | 7 m | **No** | 39 m climb, 16 m hairpins; leave the road and fall into the void |
| **Neon Abyss** | **Nightmare** | 1100 m | 7 m | **No** | 15.7 m hairpins, 3 jumps; the 41 m gap requires an **ULTRA** boost |

The two wall-less nightmare tracks run specialist weights fine-tuned from the generalist policy with a fall penalty, verified for **0 falls** across all four starting grid slots.

---

## Controls

| Key | Action |
|---|---|
| `←` `→` (menu) | Change track |
| `↑` / `W` | Accelerate |
| `↓` / `S` | Brake / reverse |
| `←` `→` / `A` `D` | Steer |
| `Space` | Hop — hold and steer to drift, release to boost |
| `Enter` | Start / restart |
| `L` | Watch AI Learn (live neuroevolution from random weights) |
| `M` | Online rooms (create a room, share the `?room=` link) |
| `N` | Sound on / off |
| `T` | Toggle AI telemetry |
| `V` | Cycle which AI rival to inspect |
| `R` | Respawn |
| `?` | Tech architecture overlay |

---

## Architecture & Development

The core simulation (`src/track`, `src/physics`, `src/ai`, `src/game`) has zero DOM or Three.js scene dependencies, so the exact same TypeScript runs in the browser, in the headless test suite, and in the offline trainer.

```text
src/
  track/     SplineTrack, LapTracker, 10 circuits + Training Ground
  physics/   Deterministic 60 Hz KartPhysics & KartCollisions
  ai/        5-ray lidar Sensors, 7->10->3 NeuralAgent, offline/live GA, weights
  game/      Race state machine & 8-step Tutorial
  net/       PeerJS WebRTC rooms & 100 ms interpolated RemoteKart
  render/    Three.js procedural meshes, shaders, particles, bloom, cameras, LidarViz
  audio/     Procedural Web Audio synthesizer
  ui/        Menus, TelemetryHUD, NetworkViz, TrackInspector
scripts/     Headless track, physics, race, jump, drift-feel, and training checks
paper/       Technical paper (afterglow.tex / afterglow.pdf) and figures
```

```bash
npm install
npm run dev        # Start dev server at http://localhost:5173
npm run typecheck  # TypeScript check
npm test           # Headless track, physics, 10-track race, jump, and live-learn checks
npm run train      # Re-run offline neuroevolution (writes src/ai/pretrainedWeights.ts)
npm run build      # Build static bundle to dist/ (deployed on Vercel)
```
