# ![Pipe Flow Lab — Three.js, WebGL 2, WebGPU, CPU](docs/media/banner.svg)

[한국어](README.md) · **English**　/　[Quick start](#quick-start) · [Experiments](#three-experiments) · [Methods](#how-it-works) · [Validation](#validation) · [Full guide in Korean](docs/usage.md)

[![Launch live demo](docs/media/launch-en.svg)](https://nowjdev.github.io/pipe-flow-lab/)

**Where does pressure peak on a car when the wind changes direction?** Pipe Flow Lab is a Three.js playground for heat diffusion along pipes, airflow around objects and water moving through vessels. Change a condition in your browser and inspect the 3D scene alongside the computed values.

[![Surface pressure coefficient and streamlines around a sports coupe in a westerly wind](docs/media/hero.webp)](docs/media/car-full.webp)

*Air enters from the west at 270°. The body color shows the surface pressure coefficient (Cp). The cyan curves trace the flow. Click the image for the full scene, color scale and settings.*

## Three experiments

| Pipes | Airflow | Liquids |
| :---: | :---: | :---: |
| [![Heat spreading towards both ends of a coil](docs/media/diffusion.gif)](docs/media/pipe-full.webp) | [![Arrows following streamlines around the wings and fuselage](docs/media/streamlines.gif)](docs/media/plane-full.webp) | [![Water flowing into a glass boot](docs/media/fill.gif)](docs/media/water-full.webp) |
| [3 shapes](docs/usage.md#배관-온도압력) | [7 models](docs/usage.md#설비-주변-유동) | [28 vessels](docs/usage.md#액체-유동) |

The GIFs are recordings of the app running in Chrome. Playback speed varies by clip. Click a GIF to see a full screenshot.

## Quick start

[Open the live demo](https://nowjdev.github.io/pipe-flow-lab/) in a browser with WebGL 2. All three experiments run without installation. The interface is in Korean. Basic experiments can use the CPU when WebGPU is unavailable. If shared memory is unavailable, the liquid solver uses JavaScript in place of multithreaded WebAssembly.

### Run locally

Use [Node.js](https://nodejs.org/) 20.x from 20.19 onward or 22.12+.

**Windows** users can extract the [source ZIP](https://github.com/nowJDev/pipe-flow-lab/archive/refs/heads/main.zip) and double-click [`start.bat`](start.bat). The first run downloads dependencies. Your default browser opens when the server is ready. Close the command window to stop it.

**From a terminal**, run the following commands and open the local URL printed by Vite.

```sh
git clone https://github.com/nowJDev/pipe-flow-lab.git
cd pipe-flow-lab
npm ci
npm run dev
```

### Your first run

Use these Korean labels to find each control.

1. Open **배관 온도·압력** (pipe), choose **코일 배관** (coil) and click its wall. Heat travels along the tube without jumping between adjacent turns. Hover over another spot to compare temperatures.
2. Open **설비 주변 유동** (airflow) and choose **자동차** (car). Turn the compass from 270° to 45°. Once the solver finishes, click the body to read Cp. The needle points **into the wind**.
3. Open **액체 유동** (liquid) and click **물 붓기** to fill the empty cup. For the boot demo, choose **실험 설정과 계산 장치 → 기존 100 mL 설정 불러오기 → 새 실험 적용** to preload 100 mL. Then select **용기 28종 보기** (gallery) and assign **다스 비어 부츠** (beer boot) to A. Choose **A → B 따르기** (pour) and compare the volumes in both vessels and on the tray.

<details>
<summary>Camera and vessel controls</summary>

| Input | Action |
| --- | --- |
| Click the viewport, then right-drag | Look around |
| `W` `A` `S` `D` · `Q` `E` | Move horizontally · descend and ascend |
| Hold `Shift` while moving · scroll | Speed up · move along the viewing direction |
| Left-drag a vessel · `Shift` + drag | Move · tilt |
| `Space` in the liquid viewport | Pause or resume |

Switching tabs pauses the previous scene and preserves its camera and selection. Confirming a vessel change resets the liquid experiment.

</details>

## What changes when you turn the boot?

![A tilted boot pours into a beaker as some drops fall onto the tray](docs/media/transfer.gif)

The animation shows **automatic transfer**. To isolate orientation, open **용기와 해석기 독립 비교** (independent comparison), choose **부츠 앞코 세 방향 · 150 mL** and press **비교 실행** (run comparison). This separate experiment tilts the same rounded boot to 60° in three orientations.

| Toe | First spill | Left (mL) | Out (mL) |
| --- | ---: | ---: | ---: |
| Up | 52.9° | 117.875 | 32.125 |
| Side | None | 150 | 0 |
| Down | None | 150 | 0 |

These [CPU results at 5 mm particle spacing](docs/liquid/results-11-20.md) still need comparison with a physical vessel.

## How it works

```mermaid
flowchart TD
  A["Geometry and settings"] --> B["Pipe wall"]
  A --> C["External airflow"]
  A --> D["Single-phase water"]
  B --> E["Axial heat equation or local finite volumes"]
  C --> F["D3Q19 lattice Boltzmann method"]
  D --> G["PBF constraints and vessel collisions"]
  E --> H["Temperature and example pressure fields"]
  F --> I["Pressure coefficient and streamlines"]
  G --> J["Water surface and volumes"]
  H --> K["Three.js · WebGL 2"]
  I --> K
  J --> K
```

The diagram covers the basic experiments. Open **계산 원리 보기** (calculation guide) in the app to see the current step, values substituted into equations and validation results. Research modes also cover DFSPH, surface tension, contact angles and water–oil experiments.

### WebGPU and CPU

- **Pipes** run in a CPU worker. Compare full-length diffusion with a local model that accounts for curvature.
- **Airflow** benchmarks both backends in automatic mode and selects a device and grid. If the GPU disconnects, basic experiments restart on the CPU grid. GPU-only wall studies stop.
- **Liquid** checks speed and particle counts when choosing a backend for single-phase position-based fluids (PBF). [GPU-resident mode](docs/liquid/modes-34-45.md) keeps particle state in GPU memory. Some research modes require the CPU.

### Original 3D models

| [Sports coupe](docs/media/coupe.webp) | [Twin-engine airliner](docs/media/aviation.webp) |
| :---: | :---: |
| ![Wheels and bodywork in the coupe detail view](docs/media/coupe.webp) | ![Engines and wings in the airliner detail view](docs/media/aviation.webp) |
| About 190,000 triangles | About 200,000 triangles |

Both models were built directly in Three.js. **모델 상세** shows paint and parts. Use **해석 형상 → 상세 형상** to change which parts enter the solver. See the [comparison of mirrors, spoilers, engine pylons and flap fairings](docs/flow-detail/results.md).

## Validation

```sh
npm test
npm run build
```

Use **화살표 밀도** in the airflow tab to choose automatic density or cap the arrows at 108, 216, 320 or 600. The liquid tab asks before switching to automatic particle spacing for narrow vessels. Expand **계산 근거** below each view to see convergence, errors and missing measurements.

### Browser measurements

**How much water is emitted in six seconds of wall time?** In the [integrated supply tests](docs/improvements/results.md), 5 mm spacing met the 294–306 mL target in all five runs (median 298.375 mL). At 4 mm, all five fell short (median 228.672 mL). These tests used an empty vessel A, 50 mL/s, GPU-resident computation and normal surface quality. Those figures are from the previous release. The app now starts empty at 5 mm with automatic device selection. [Follow-up tests](docs/roadmap/results.md) distinguish the first click from repeated trials. To try the test setup, open **실험 설정과 계산 장치**, select **실시간 5 mm** or **정밀 4 mm**, **WebGPU 상주 실험** and **일반** surface quality, set **초기 A** to 0 and press **새 실험 적용**. [See the procedure in Korean](docs/usage.md#실제-6초-급수-따라-하기).

These are **previously recorded** results on Windows with Chrome 159 and an RTX 3070. Hardware, resolution and solver settings affect the results.

| Experiment | Observation | Conditions and evidence |
| --- | --- | --- |
| Pipe temperature | 20 → 50 → 80 → 50 → 20 °C | [Full-length mode, both ends, two intermediate probes and the source](docs/usage.md#브라우저-실측) |
| DFG cylinder | Absolute lift error at 10 cells fell from 0.003853 to 0.001318 | [TRT with compensated summation passed the original limits at 10, 20 and 40 cells](docs/flow-detail/results-08-20.md) |
| Airflow | All 14 cases converged | [7 original shells × 270° and 45°, high WebGPU grid](docs/usage.md#브라우저-실측) |
| Earlier six-second supply test | 261 mL at 5 mm and 192.384 mL at 4 mm | [GPU-resident mode, 50 mL/s, median of five runs each](docs/liquid/results-34-45.md) |

**Limits.** The pressure distribution demo illustrates diffusion. In **정상 관내 해석** (steady pipe flow), inlet pressure and flow rate determine friction losses and water temperature. Additional losses in elbows and coils remain unverified. Aerodynamic loads are experimental and limited to stationary bodies at 20 ≤ Re ≤ 30 and Ma < 0.1. Some [stricter cylinder checks](docs/flow-detail/results-36-55.md) and all four [vehicle wall pressure grid comparisons](docs/improvements/results.md) missed their targets. These results cannot predict the performance of real vehicles or aircraft.

### Filling and pouring

Select A or B and press **물 붓기** to aim the nozzle at its opening. To set the nozzle manually, open **용기와 수도꼭지** and adjust X, Z or height. Once the vessel contains water, use **A → B 따르기** or **B → A 따르기**. Press **동작 중지** to interrupt a transfer.

In the [tests for priorities 41–80](docs/roadmap/results-41-80.md), all five 5 mm trials on the final local build met the six-second target with automatic device selection. Median output was **298.625 mL**. A single 4 mm trial produced **238.784 mL**. An earlier build under concurrent load missed the target in all five trials at each spacing. The 50 mL/s rate uses simulated time. Actual duration depends on the device and workload.

### Previous checks

In Chrome 159, we supplied an empty glass at 50 mL/s. With **automatic device selection**, the median volume generated in six real seconds was **298.125 mL** at 5 mm (5/5) and **237.632 mL** at 4 mm (0/5). Counts include only runs that met the volume, progress and display targets together. After the paused mesh fix, the first click at 5 mm produced 248 mL. Five separate runs after warm-up had a median of **297.75 mL** (3/5) with automatic device selection. The [verification report for priorities 13–40](docs/roadmap/results-13-40.md) also covers fixed-device trials and interrupted runs.

Open the verdict summary to export a JSON record of the build, requested and applied devices, and reasons for each verdict. The [vessel transfer trials](docs/roadmap/vessels-results.md) and [finite-volume turbulence solver](docs/roadmap/fvm-results.md) have limited validation.

## Technical notes

The detailed guides and measurements are in Korean.

- [Documentation index](docs/README.md) · [Next 12 development priorities](docs/roadmap/README.md)
- [User guide and historical results](docs/usage.md) · [In-app algorithm guide](docs/algorithm-guide/README.md)
- [Numerical methods and boundary conditions](docs/simulation-algorithms.md) · [Implementation design](docs/simulation-design.md)
- [Airflow geometry and loads, stages 1–55](docs/flow-detail/README.md) · [Liquid flow, stages 1–45](docs/liquid/README.md)
