# NeuroKart 64

A browser kart racer in which you race against neural-network AI rivals that you can **see think**. Built with Three.js and TypeScript, with zero external assets: the track, textures, karts and effects are all procedural.

## Features
- **First-principles arcade physics**: a fixed 60 Hz step, hop-to-drift, three-stage mini-turbo charge, banked-track slope gravity and barrier restitution.
- **Banked Catmull-Rom circuit**: Taubin-smoothed spline with arc-length frames. Kart-to-track projection is O(1) using a hint window and a spatial hash.
- **Neural rivals**: each rival is a 7→10→3 tanh MLP fed by 5 lidar rays plus speed and yaw rate. The MLPs were trained offline by neuroevolution (GA with elitism, tournament selection, crossover and Gaussian mutation). The AI discovered hop-drifting on its own.
- **Explainable-AI overlay**: live lidar rays, network activations, a vehicle dynamics panel and a g-g diagram.

## Controls
| Key | Action |
|---|---|
| ↑ / W | Accelerate |
| ↓ / S | Brake / reverse |
| ← → / A D | Steer |
| Space | Hop: hold and steer to drift, release to boost |
| Enter | Start / restart |
| T | Toggle AI telemetry |
| V | Cycle which AI to inspect |
| R | Respawn |
| ? | Tech architecture |

## Develop
```bash
npm install
npm run dev        # http://localhost:5173
npm test           # headless track / physics / race checks
npm run train      # re-run neuroevolution (writes src/ai/pretrainedWeights.ts)
npm run build      # static dist/ (deployed on Vercel)
```
