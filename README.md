# NeuroKart 64

A browser kart racer in which you race against neural-network AI rivals that you can **see think**. Built with Three.js and TypeScript, with zero external assets: the track, textures, karts and effects are all procedural.

## Features
- **First-principles arcade physics**: a fixed 60 Hz step, hop-to-drift, three-stage mini-turbo charge, banked-track slope gravity and barrier restitution.
- **Four circuits**: Neon Rainbow Circuit, Synapse Speedway (easy, fast), Cortex Canyon (hard, technical) and **Void Spiral** (NIGHTMARE: 1.75 km, narrow, *no walls*; leave the road and you fall into the void). Each is validated automatically for corner radius, clearance between road sections, banking and gradient.
- **Tutorial in a blank "Training Ground"**: a holodeck-style simulation room with an 8-step coach that checks your real driving.
- **AI generalisation**: the rivals trained only on Neon Rainbow and lap the walled tracks zero-shot. Void Spiral uses a specialist fine-tuned with a fall penalty (verified 0 falls).
- **Banked Catmull-Rom circuits**: Taubin-smoothed spline with arc-length frames. Kart-to-track projection is O(1) using a hint window and a spatial hash.
- **Neural rivals**: each rival is a 7→10→3 tanh MLP fed by 5 lidar rays plus speed and yaw rate. The MLPs were trained offline by neuroevolution (GA with elitism, tournament selection, crossover and Gaussian mutation). The AI discovered hop-drifting on its own.
- **Watch AI Learn**: the same GA runs live in the browser. 20 ghost karts per generation, elites carried over, sparkline of fitness, then race the generation you just evolved.
- **1v1 online**: PeerJS/WebRTC room links. Each client is authoritative for its own kart, streams 25 Hz snapshots, and renders the rival 100 ms behind with interpolation.
- **Explainable-AI overlay**: live lidar rays, network activations, a vehicle dynamics panel and a g-g diagram.

## Controls
| Key | Action |
|---|---|
| ← → (menu) | Change track |
| ↑ / W | Accelerate |
| ↓ / S | Brake / reverse |
| ← → / A D | Steer |
| Space | Hop: hold and steer to drift, release to boost |
| Enter | Start / restart |
| L | Watch AI Learn: live neuroevolution from random weights |
| M | 1v1 online: create a room, share the `?room=` link |
| N | Sound on / off |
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
