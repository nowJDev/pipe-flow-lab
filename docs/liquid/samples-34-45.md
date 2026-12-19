# 액체 유동 34~45단계 Chrome 측정 원본

[통합 판정과 재현 절차](results-34-45.md) · [판정 규칙](45-realtime-validation.md)

시간은 측정 브라우저의 `performance.timeOrigin + performance.now()` 기준 ms다. `index=0`은 예열이다. `kind=real`은 실제 시간 제한, `sim`은 모의 시간 제한, `audit`은 별도 0.25초 궤적 검사다. `lastSampleA`는 화면에 전달한 표본의 A 재고이며 생성량은 `ml`이다. JSON 한 줄에 한 실행의 계측값을 담았다.

## 실시간 5 mm

```jsonl
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":0,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":5.260013,"progress":0.8766688333333333,"pace":false,"quantity":false,"ml":263,"created":2104,"remainder":0.00065,"leaks":null,"peak":0.019925236701965332,"firstMs":16.735107421875,"display":{"fps":45.166666666666664,"p95":27.625,"latencyP95":6.385009765625,"basic":true,"high":false},"steps":6783,"count":326,"elapsedMs":5994.7900390625,"sentAtMs":1797674068706.955,"appliedAtMs":1797674068715.5198,"approvedAtMs":1797674074710.3098,"receivedAtMs":1797674074710.405,"lastSampleA":256.62500000000006,"lastSampleStep":6796}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":1,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":5.222382,"progress":0.870397,"pace":false,"quantity":false,"ml":261,"created":2088,"remainder":0.1191,"leaks":null,"peak":0.013533830642700195,"firstMs":23.800048828125,"display":{"fps":45.666666666666664,"p95":27.639892578125,"latencyP95":6.679931640625,"basic":true,"high":false},"steps":6770,"count":354,"elapsedMs":5980.10498046875,"sentAtMs":1797674078571.6,"appliedAtMs":1797674078572.27,"approvedAtMs":1797674084552.375,"receivedAtMs":1797674084552.46,"lastSampleA":254.75000000000006,"lastSampleStep":6771}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":2,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":5.276328,"progress":0.8793880000000001,"pace":false,"quantity":false,"ml":263.75,"created":2110,"remainder":0.0664,"leaks":null,"peak":0.013808846473693848,"firstMs":16.52490234375,"display":{"fps":45.833333333333336,"p95":27.7001953125,"latencyP95":6.39501953125,"basic":true,"high":false},"steps":6835,"count":358,"elapsedMs":5995.14013671875,"sentAtMs":1797674088395.615,"appliedAtMs":1797674088405.24,"approvedAtMs":1797674094400.3801,"receivedAtMs":1797674094400.485,"lastSampleA":257.37500000000006,"lastSampleStep":6843}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":3,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":5.219935,"progress":0.8699891666666667,"pace":false,"quantity":false,"ml":260.875,"created":2087,"remainder":0.12175,"leaks":null,"peak":0.019710063934326172,"firstMs":14.019775390625,"display":{"fps":45.666666666666664,"p95":26.6298828125,"latencyP95":6.800048828125,"basic":true,"high":false},"steps":6779,"count":358,"elapsedMs":5997.2099609375,"sentAtMs":1797674098211.335,"appliedAtMs":1797674098219.495,"approvedAtMs":1797674104216.705,"receivedAtMs":1797674104216.87,"lastSampleA":254.62500000000006,"lastSampleStep":6786}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":4,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":5.263394,"progress":0.8772323333333333,"pace":false,"quantity":false,"ml":263.125,"created":2105,"remainder":0.0447,"leaks":null,"peak":0.019180655479431152,"firstMs":19.469970703125,"display":{"fps":45.666666666666664,"p95":27.224853515625,"latencyP95":6.385009765625,"basic":true,"high":false},"steps":6799,"count":333,"elapsedMs":5987.56982421875,"sentAtMs":1797674107992.305,"appliedAtMs":1797674108010.405,"approvedAtMs":1797674113997.9749,"receivedAtMs":1797674113998.0352,"lastSampleA":256.75000000000006,"lastSampleStep":6800}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":5,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":5.215122,"progress":0.869187,"pace":false,"quantity":false,"ml":260.75,"created":2086,"remainder":0.0061,"leaks":null,"peak":0.01964545249938965,"firstMs":15.735107421875,"display":{"fps":44.5,"p95":29.64501953125,"latencyP95":6.875,"basic":true,"high":false},"steps":6706,"count":338,"elapsedMs":5974.5,"sentAtMs":1797674117817.105,"appliedAtMs":1797674117823.355,"approvedAtMs":1797674123797.855,"receivedAtMs":1797674123797.945,"lastSampleA":254.50000000000006,"lastSampleStep":6714}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":0,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":300,"created":2400,"remainder":0,"leaks":null,"peak":0.01275622844696045,"firstMs":16.02001953125,"display":null,"steps":7613,"count":325,"elapsedMs":6581.2099609375,"sentAtMs":1797674127555.6,"appliedAtMs":1797674127573.145,"approvedAtMs":1797674134154.355,"receivedAtMs":1797674134154.465,"lastSampleA":250.50000000000006,"lastSampleStep":7614}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":1,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":300,"created":2400,"remainder":0,"leaks":null,"peak":0.01661217212677002,"firstMs":13.074951171875,"display":null,"steps":7615,"count":325,"elapsedMs":6511.614990234375,"sentAtMs":1797674137691.57,"appliedAtMs":1797674137709.105,"approvedAtMs":1797674144220.72,"receivedAtMs":1797674144220.77,"lastSampleA":251.00000000000006,"lastSampleStep":7616}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":2,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":300,"created":2400,"remainder":0,"leaks":null,"peak":0.01132190227508545,"firstMs":8.31494140625,"display":null,"steps":7616,"count":325,"elapsedMs":6469.77001953125,"sentAtMs":1797674147744.3801,"appliedAtMs":1797674147750.15,"approvedAtMs":1797674154219.92,"receivedAtMs":1797674154219.96,"lastSampleA":250.50000000000006,"lastSampleStep":7623}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":3,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":300,"created":2400,"remainder":0,"leaks":null,"peak":0.013945460319519043,"firstMs":14.280029296875,"display":null,"steps":7609,"count":325,"elapsedMs":6649.465087890625,"sentAtMs":1797674157808.075,"appliedAtMs":1797674157825.07,"approvedAtMs":1797674164474.5352,"receivedAtMs":1797674164474.59,"lastSampleA":250.37500000000006,"lastSampleStep":7610}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":4,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":300,"created":2400,"remainder":0,"leaks":null,"peak":0.013961076736450195,"firstMs":8.300048828125,"display":null,"steps":8444,"count":359,"elapsedMs":7174.22509765625,"sentAtMs":1797674168073.58,"appliedAtMs":1797674168087.125,"approvedAtMs":1797674175261.35,"receivedAtMs":1797674175261.4202,"lastSampleA":251.00000000000006,"lastSampleStep":8458}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":5,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":300,"created":2400,"remainder":0,"leaks":null,"peak":0.016170740127563477,"firstMs":11.02001953125,"display":null,"steps":7613,"count":325,"elapsedMs":6847.195068359375,"sentAtMs":1797674178753.3901,"appliedAtMs":1797674178778.1099,"approvedAtMs":1797674185625.305,"receivedAtMs":1797674185625.36,"lastSampleA":250.25000000000006,"lastSampleStep":7614}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":1,"adaptive":true,"kind":"audit","safe":true,"pass":true,"errors":[],"time":0.25,"progress":0.041666666666666664,"pace":false,"quantity":false,"ml":12.5,"created":100,"remainder":0,"leaks":0,"level":0.0514599047601223,"peak":0.005491733551025391,"firstMs":19.614990234375,"display":null,"steps":252,"count":11,"elapsedMs":179.7900390625,"sentAtMs":1797674189103.945,"appliedAtMs":1797674189121.89,"approvedAtMs":1797674189301.68,"receivedAtMs":1797674189301.8,"lastSampleA":6.125000000000002,"lastSampleStep":253}
{"mode":"realtime","mm":5,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":1,"adaptive":false,"kind":"audit","safe":true,"pass":true,"errors":[],"time":0.25,"progress":0.041666666666666664,"pace":false,"quantity":false,"ml":12.5,"created":100,"remainder":0,"leaks":0,"level":0.05146007612347603,"peak":0.005626201629638672,"firstMs":14.885009765625,"display":null,"steps":252,"count":11,"elapsedMs":200.0400390625,"sentAtMs":1797674192753.5,"appliedAtMs":1797674192763.22,"approvedAtMs":1797674192963.26,"receivedAtMs":1797674192963.45,"lastSampleA":6.125000000000002,"lastSampleStep":260}
```

### 5 mm 진단 실행

일반 시험과 별도로 타임스탬프 쿼리를 켠 실행이다. `profile`에서 `iterations`와 `rebuilds`는 횟수이며 나머지 구간 통계는 ms다. 표시·GPU 구간은 제출 후 경과 시간과 일부 겹친다.

```json
{
  "backend": "WebGPU 상주",
  "reason": "동일 장치 계산·렌더링 · 거리장 실험",
  "measured": true,
  "approvals": 222,
  "first": {
    "receivedAtMs": 1797674412605.28,
    "step": 1,
    "time": 0.00175,
    "ms": 48.04999999701977,
    "a": 0,
    "created": 0,
    "residual": 0,
    "backend": "WebGPU 상주"
  },
  "last": {
    "receivedAtMs": 1797674418822.32,
    "step": 4855,
    "time": 3.690059,
    "ms": 38.00999999046326,
    "a": 178.00000000000003,
    "created": 1475,
    "residual": 0,
    "backend": "WebGPU 상주"
  },
  "hostMedianMs": 23.11999998986721,
  "display": {
    "fps": 30.833333333333332,
    "p95": 41,
    "latencyP95": 17.735107421875,
    "basic": false,
    "high": false
  },
  "profile": {
    "timestamp": true,
    "dropped": 0,
    "correct": {
      "count": 10353,
      "median": 0.065536,
      "p95": 0.065536,
      "worst": 1.31072
    },
    "density": {
      "count": 12941,
      "median": 0.065536,
      "p95": 0.065536,
      "worst": 0.917504
    },
    "decide": {
      "count": 12941,
      "median": 0,
      "p95": 0,
      "worst": 0.65536
    },
    "velocity": {
      "count": 2589,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.589824
    },
    "finish": {
      "count": 2589,
      "median": 0.065536,
      "p95": 0.065536,
      "worst": 0.851968
    },
    "selectDt": {
      "count": 2588,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.32768
    },
    "predict": {
      "count": 2588,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.32768
    },
    "countCells": {
      "count": 2588,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.851968
    },
    "scan": {
      "count": 2588,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.851968
    },
    "scatter": {
      "count": 2588,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.589824
    },
    "candidates": {
      "count": 2588,
      "median": 0.131072,
      "p95": 0.196608,
      "worst": 1.31072
    },
    "markList": {
      "count": 2588,
      "median": 0,
      "p95": 0,
      "worst": 0.065536
    },
    "rebuilds": {
      "count": 2536,
      "median": 1,
      "p95": 1,
      "worst": 1
    },
    "iterations": {
      "count": 2536,
      "median": 4,
      "p95": 4,
      "worst": 4
    },
    "encode": {
      "count": 108,
      "median": 0.7875000014901161,
      "p95": 1.2000000029802322,
      "worst": 2.104999989271164
    },
    "wait": {
      "count": 108,
      "median": 23.33500000834465,
      "p95": 25.62999999523163,
      "worst": 27.25499999523163
    },
    "inspect": {
      "count": 108,
      "median": 0.06000000238418579,
      "p95": 0.08499999344348907,
      "worst": 0.35500000417232513
    },
    "draw": {
      "count": 105,
      "median": 13.30517578125,
      "p95": 16.31494140625,
      "worst": 19.264892578125
    },
    "checkpoint": {
      "count": 4,
      "median": 0.9375000074505806,
      "p95": 1.1899999976158142,
      "worst": 1.1899999976158142
    }
  }
}
```

## 정밀 4 mm

```jsonl
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":0,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":3.86276,"progress":0.6437933333333333,"pace":false,"quantity":false,"ml":193.088,"created":3017,"remainder":0.05,"leaks":null,"peak":0.017156600952148438,"firstMs":14.35986328125,"display":{"fps":45.833333333333336,"p95":32.469970703125,"latencyP95":5.534912109375,"basic":true,"high":false},"steps":6407,"count":427,"elapsedMs":5992.6298828125,"sentAtMs":1797674209255.025,"appliedAtMs":1797674209261.715,"approvedAtMs":1797674215254.345,"receivedAtMs":1797674215254.4248,"lastSampleA":186.816,"lastSampleStep":6418}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":1,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":3.83166,"progress":0.63861,"pace":false,"quantity":false,"ml":191.552,"created":2993,"remainder":0.031,"leaks":null,"peak":0.019418716430664062,"firstMs":15.93505859375,"display":{"fps":45.333333333333336,"p95":32.81494140625,"latencyP95":5.5,"basic":true,"high":false},"steps":6353,"count":422,"elapsedMs":5984.35498046875,"sentAtMs":1797674218880.115,"appliedAtMs":1797674218881.73,"approvedAtMs":1797674224866.085,"receivedAtMs":1797674224866.265,"lastSampleA":185.216,"lastSampleStep":6354}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":2,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":3.821076,"progress":0.636846,"pace":false,"quantity":false,"ml":191.04,"created":2985,"remainder":0.0138,"leaks":null,"peak":0.019415736198425293,"firstMs":13.875,"display":{"fps":45.5,"p95":32.945068359375,"latencyP95":6.43994140625,"basic":true,"high":false},"steps":6336,"count":419,"elapsedMs":5994.19482421875,"sentAtMs":1797674228403.6948,"appliedAtMs":1797674228415.81,"approvedAtMs":1797674234410.005,"receivedAtMs":1797674234410.0698,"lastSampleA":184.768,"lastSampleStep":6337}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":3,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":3.868512,"progress":0.644752,"pace":false,"quantity":false,"ml":193.40800000000002,"created":3022,"remainder":0.0176,"leaks":null,"peak":0.016183853149414062,"firstMs":14.784912109375,"display":{"fps":45.5,"p95":32.489990234375,"latencyP95":5.419921875,"basic":true,"high":false},"steps":6416,"count":431,"elapsedMs":5997.304931640625,"sentAtMs":1797674238040.51,"appliedAtMs":1797674238047.955,"approvedAtMs":1797674244045.26,"receivedAtMs":1797674244045.305,"lastSampleA":187.072,"lastSampleStep":6423}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":4,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":3.868916,"progress":0.6448193333333333,"pace":false,"quantity":false,"ml":193.40800000000002,"created":3022,"remainder":0.0378,"leaks":null,"peak":0.01631462574005127,"firstMs":12.655029296875,"display":{"fps":43.5,"p95":33.10986328125,"latencyP95":5.68017578125,"basic":true,"high":false},"steps":6418,"count":431,"elapsedMs":5999.27490234375,"sentAtMs":1797674247637.8398,"appliedAtMs":1797674247641.49,"approvedAtMs":1797674253640.765,"receivedAtMs":1797674253640.865,"lastSampleA":187.136,"lastSampleStep":6425}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":5,"adaptive":true,"kind":"real","safe":true,"pass":false,"errors":["진행률","생성량"],"time":3.848937,"progress":0.6414894999999999,"pace":false,"quantity":false,"ml":192.38400000000001,"created":3006,"remainder":0.06285,"leaks":null,"peak":0.017791032791137695,"firstMs":12.1650390625,"display":{"fps":45.5,"p95":31.889892578125,"latencyP95":6.06005859375,"basic":true,"high":false},"steps":6385,"count":433,"elapsedMs":5992.6298828125,"sentAtMs":1797674257258.27,"appliedAtMs":1797674257265.3,"approvedAtMs":1797674263257.93,"receivedAtMs":1797674263258.01,"lastSampleA":186.112,"lastSampleStep":6392}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":0,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":299.968,"created":4687,"remainder":0.032,"leaks":null,"peak":0.017529010772705078,"firstMs":8.1201171875,"display":null,"steps":9619,"count":607,"elapsedMs":9864,"sentAtMs":1797674266877.45,"appliedAtMs":1797674266879.925,"approvedAtMs":1797674276743.925,"receivedAtMs":1797674276744.025,"lastSampleA":251.328,"lastSampleStep":9620}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":1,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":299.968,"created":4687,"remainder":0.032,"leaks":null,"peak":0.01648259162902832,"firstMs":15.010009765625,"display":null,"steps":9613,"count":607,"elapsedMs":9640.75,"sentAtMs":1797674280155.6748,"appliedAtMs":1797674280171.1501,"approvedAtMs":1797674289811.9001,"receivedAtMs":1797674289811.9949,"lastSampleA":251.328,"lastSampleStep":9614}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":2,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":299.968,"created":4687,"remainder":0.032,"leaks":null,"peak":0.015034675598144531,"firstMs":10.25,"display":null,"steps":9613,"count":607,"elapsedMs":9642.60986328125,"sentAtMs":1797674293222.16,"appliedAtMs":1797674293226.745,"approvedAtMs":1797674302869.355,"receivedAtMs":1797674302869.575,"lastSampleA":251.392,"lastSampleStep":9627}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":3,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":299.968,"created":4687,"remainder":0.032,"leaks":null,"peak":0.013930082321166992,"firstMs":8.465087890625,"display":null,"steps":9613,"count":606,"elapsedMs":9747.89990234375,"sentAtMs":1797674306196.4548,"appliedAtMs":1797674306198.34,"approvedAtMs":1797674315946.24,"receivedAtMs":1797674315946.325,"lastSampleA":251.008,"lastSampleStep":9626}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":4,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":299.968,"created":4687,"remainder":0.032,"leaks":null,"peak":0.01998114585876465,"firstMs":18.60498046875,"display":null,"steps":9613,"count":607,"elapsedMs":9651.97998046875,"sentAtMs":1797674319336.91,"appliedAtMs":1797674319351.3699,"approvedAtMs":1797674329003.3499,"receivedAtMs":1797674329003.405,"lastSampleA":250.56,"lastSampleStep":9614}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":5,"adaptive":true,"kind":"sim","safe":true,"pass":true,"errors":[],"time":6,"progress":1,"pace":true,"quantity":true,"ml":299.968,"created":4687,"remainder":0.032,"leaks":null,"peak":0.015955209732055664,"firstMs":9.93994140625,"display":null,"steps":9612,"count":607,"elapsedMs":9677.7451171875,"sentAtMs":1797674332339.75,"appliedAtMs":1797674332342.22,"approvedAtMs":1797674342019.965,"receivedAtMs":1797674342020.03,"lastSampleA":250.752,"lastSampleStep":9613}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":1,"adaptive":true,"kind":"audit","safe":true,"pass":true,"errors":[],"time":0.25,"progress":0.041666666666666664,"pace":false,"quantity":false,"ml":12.48,"created":195,"remainder":0.02,"leaks":0,"level":0.052235499024391174,"peak":0.013930082321166992,"firstMs":10.72509765625,"display":null,"steps":319,"count":20,"elapsedMs":283.574951171875,"sentAtMs":1797674345373.545,"appliedAtMs":1797674345377.505,"approvedAtMs":1797674345661.0798,"receivedAtMs":1797674345661.1848,"lastSampleA":6.144,"lastSampleStep":320}
{"mode":"precision","mm":4,"backend":"WebGPU 상주","reason":"동일 장치 계산·렌더링 · 거리장 실험","index":1,"adaptive":false,"kind":"audit","safe":true,"pass":true,"errors":[],"time":0.25,"progress":0.041666666666666664,"pace":false,"quantity":false,"ml":12.48,"created":195,"remainder":0.02,"leaks":0,"level":0.052235666662454605,"peak":0.011758089065551758,"firstMs":11.1650390625,"display":null,"steps":319,"count":20,"elapsedMs":319.195068359375,"sentAtMs":1797674348989.2249,"appliedAtMs":1797674348990.79,"approvedAtMs":1797674349309.985,"receivedAtMs":1797674349310.0999,"lastSampleA":6.144,"lastSampleStep":320}
```

### 4 mm 진단 실행

일반 시험과 별도로 타임스탬프 쿼리를 켠 실행이다. `profile`에서 `iterations`와 `rebuilds`는 횟수이며 나머지 구간 통계는 ms다. 표시·GPU 구간은 제출 후 경과 시간과 일부 겹친다.

```json
{
  "backend": "WebGPU 상주",
  "reason": "동일 장치 계산·렌더링 · 거리장 실험",
  "measured": true,
  "approvals": 293,
  "first": {
    "receivedAtMs": 1797674424598.605,
    "step": 1,
    "time": 0.000255,
    "ms": 44.11499999463558,
    "a": 0,
    "created": 0,
    "residual": 0,
    "backend": "WebGPU 상주"
  },
  "last": {
    "receivedAtMs": 1797674430801.36,
    "step": 4502,
    "time": 2.731955,
    "ms": 18.939999997615814,
    "a": 128,
    "created": 2098,
    "residual": 0,
    "backend": "WebGPU 상주"
  },
  "hostMedianMs": 19.28999999165535,
  "display": {
    "fps": 32.166666666666664,
    "p95": 45.90478515625,
    "latencyP95": 22.070068359375,
    "basic": false,
    "high": false
  },
  "profile": {
    "timestamp": true,
    "dropped": 0,
    "density": {
      "count": 13125,
      "median": 0.065536,
      "p95": 0.065536,
      "worst": 0.917504
    },
    "decide": {
      "count": 13125,
      "median": 0,
      "p95": 0,
      "worst": 0.393216
    },
    "correct": {
      "count": 10500,
      "median": 0.065536,
      "p95": 0.065536,
      "worst": 1.179648
    },
    "velocity": {
      "count": 2625,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.458752
    },
    "finish": {
      "count": 2625,
      "median": 0.065536,
      "p95": 0.065536,
      "worst": 0.917504
    },
    "rebuilds": {
      "count": 2605,
      "median": 1,
      "p95": 1,
      "worst": 1
    },
    "iterations": {
      "count": 2605,
      "median": 4,
      "p95": 4,
      "worst": 4
    },
    "encode": {
      "count": 165,
      "median": 0.5349999964237213,
      "p95": 1.0549999922513962,
      "worst": 1.6449999958276749
    },
    "wait": {
      "count": 165,
      "median": 16.25,
      "p95": 18.694999992847443,
      "worst": 20.79000000655651
    },
    "inspect": {
      "count": 165,
      "median": 0.04999999701976776,
      "p95": 0.08499999344348907,
      "worst": 0.1850000023841858
    },
    "draw": {
      "count": 131,
      "median": 13.275146484375,
      "p95": 18.43994140625,
      "worst": 32.80517578125
    },
    "selectDt": {
      "count": 2624,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.589824
    },
    "predict": {
      "count": 2624,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.65536
    },
    "countCells": {
      "count": 2624,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.65536
    },
    "scan": {
      "count": 2624,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.98304
    },
    "scatter": {
      "count": 2624,
      "median": 0,
      "p95": 0.065536,
      "worst": 0.786432
    },
    "candidates": {
      "count": 2624,
      "median": 0.131072,
      "p95": 0.32768,
      "worst": 1.507328
    },
    "markList": {
      "count": 2624,
      "median": 0,
      "p95": 0,
      "worst": 0.196608
    },
    "checkpoint": {
      "count": 3,
      "median": 1.0600000023841858,
      "p95": 3.3400000035762787,
      "worst": 3.3400000035762787
    }
  }
}
```
