# 설비 주변 유동과 통합 검증 기록

[전체 순서](plan-41-80.md) · [벽면 설계](walls-65-72.md) · [공학 및 실행 설계](engineering-73-80.md)

## 구현 범위와 남은 시험

아래 판정은 계산 경로와 검증기 구현 범위를 설명한다. 수치 통과 여부는 해당 실행의 원자료로 확인한다.

| 순위 | 구현과 검증 범위 |
| --- | --- |
| P65 | 결합 탐침과 원점 이동 0·0.25·0.5셀을 함께 시험하는 `--axis=probeShift`를 추가했다. 이차장·고체 혼입·부분 시험 거절을 검사했다. 두 등급 전체의 3회 반복 및 수렴 입증 전에는 선형 탐침을 유지한다. |
| P66 | D2Q9의 교점과 마지막 구간 링크별 운동량, 위·아래 합력 및 독립 원호의 압력·점성 적분을 저장한다. 정지장 상쇄·중복 방지는 확인했다. 단일 장 응력값을 시간창 평균 양력으로 대체하지 않는다. |
| P67 | 주소·법선·격자 세대 변경 시 계수를 무효화하고 같은 장치의 정적 주소와 가중치만 재사용한다. GPU 재할당·폐기 시험을 통과했다. 96개를 넘는 표본의 QR은 CPU 경로이며 실제 속도 이득은 미확정이다. |
| P68 | 물리 반경 12.8셀과 접선 반경 10.24셀을 지원하고 후보 수에 따라 검색 묶음을 제한한다. 제조장 극값과 반대편 배제를 검사했다. 실제 날개·자동차의 전체 면적 비교는 남았다. |
| P69 | 단계별 동시 보유량과 버퍼·바인딩 상한을 검사한다. 희소 타일·고스트 주소 검사를 유지하고 중복 할당, 호스트 및 GPU 예산 초과를 검증했다. 논리 주소 지도는 여전히 메모리를 사용한다. |
| P70 | 면적 오차·최대 편차·결측·곡률·교점 대체 순위를 분리하고 표본별 소유 레벨과 세대, 면적을 검증한다. 256셀에서 승인되지 않은 부품의 512셀 계산은 거절한다. 전체 형상의 512셀 승인 근거는 없다. |
| P71 | 동일 Worker·조건 및 중단 여부를 확인한다. 기존 활성 목록·블록·교환·보상 합산·간접 제출 후보에 예열 후 다섯 쌍의 동등성과 시간 범위 분리를 요구한다. 자동 채택 근거는 없다. |
| P72 | 네 형상·풍향 조합마다 36행의 실제 부품·정책·하중·공통 표본과 계산 조건을 검사한다. 누락·중복·장치 변경을 거절한다. 단기 점검은 144행 정식 통과로 집계하지 않는다. |
| P79 | Chrome 로컬 작업본에서 WebGPU 수치 읽기, 자동·CPU 지정·API 숨김, 비격리, 정지 메시, 급수와 초기화, 600개 화살표 선택과 모바일 너비를 확인했다. GPU 종류는 미분류이며 내장·외장별 30분 실측은 없다. |
| P80 | 실행 ID와 적용 장치, 분모 및 출처를 표시하고 별도의 필수 시험 목록으로 재계산한다. 실험·기기 자료 누락은 비교 불가다. 화면 JSON과 전체 시험 묶음의 용도는 다르다. |

## 실행 및 입력

기존 `node scripts/check-roadmap.mjs --strict`는 종전 17개 조건을 유지한다. 후속 시험은 다음과 같이 실행한다.

```sh
node scripts/check-roadmap.mjs --audit=run.json --strict
node scripts/check-roadmap.mjs --audit=run.json --policies=wall72.jsonl --strict
```

`run.json`은 아래처럼 상위 코드 버전과 실행 목록을 담는다. 예시는 형식 검사 전용이다. P54 한 건만 있어 다른 필수 항목이 누락되고 엄격 검사 종료 코드는 1이다.

```json
{
  "codeVersion": "example",
  "runs": [
    {
      "schemaVersion": 4,
      "codeVersion": "example",
      "runId": "example-54",
      "caseId": "P54",
      "warmup": false,
      "data": {"target": 12, "checked": 12, "unresolved": 0, "penetrations": 0}
    }
  ]
}
```

각 항목은 고유한 `runId`, 실제 빌드의 동일한 `codeVersion`, `warmup: false`가 필요하다. 아래 `caseId`마다 한 건씩 담는다. 원자료를 다른 빌드의 기록으로 재표기하지 않는다. 이전 자료에 없는 관측값은 0으로 채우지 않는다.

| caseId | data 형식과 기준 |
| --- | --- |
| P48 | `{mm,device,worker,rows}` 네 묶음의 배열이다. 4·5 mm와 resident·auto를 교차한다. 각 묶음에는 실제·모의 예열과 각 5회, 단기 대조 2회와 전 구간 감사 1회를 담는다. |
| P54 | 실제 연속 충돌 검사에서 얻은 `sweepAudit().stats`다. 양수인 전체 구간을 모두 확인하고 관통과 미해결이 0건이어야 한다. |
| P64 | `node scripts/check-liquid-gallery.mjs 5 784 0 10 baseline`의 JSON과 같은 16개 묶음의 배열이다. 4·5 mm, 1·10·100·150 mL, baseline·candidate 각각 784쌍이다. 실제 초기량, `caseKey`, `continuous`, `purpose`를 대조한다. 기존·목적별 성공률 모두 분모를 유지한다. |
| P65 | `node scripts/check-engineering.mjs --run --profile=both --axis=probeRule`에서 나온 `{profile,result}` 두 행의 배열이다. 격자 제한 없는 T*=160, 세 반복의 마지막 열 구간을 재판정한다. |
| P72 | 144개 표본 행의 배열이다. 큰 원자료는 `--policies`에 지정하고 `data`에는 빈 배열을 넣는다. `node scripts/benchmark-flow.mjs --policies --raw=wall72.jsonl`에서 생성된 형상·풍향별 연속 행을 읽는다. |
| P73·P74·P75 | 각 항목에 `node scripts/check-fvm.mjs --mg --retau --profile --out=fvm.json` 형식의 보고서를 넣는다. P73은 제조해·저속 7개, P74는 Reτ 180의 마지막 10회 잔차·하중·y⁺를 확인한다. P75는 같은 행에 `cpu`, `gpu`, `resident`가 모두 필요하다. 혼합 경로만 있으면 비교 불가다. |
| P76 | 거친 순서로 세 격자의 `{meshId,wallDistance,nonOrthogonality,skewness,invalidIds,fluxError,massError,yPlus}`를 담은 배열이다. 양의 벽 거리, 결함 없음, 유량 오차 감소와 수지·벽 단위를 확인한다. |
| P77 | Ahmed와 NACA 각각 `{caseId,experiment,series}`를 담은 배열이다. 독립 세 격자와 오차 예산을 재검사한다. 합성 자료는 실제 실험으로 인정하지 않는다. |
| P78 | SI 단위의 `{segments,inlet,fluid}`다. [배관 시험](../../test/pipe-transport.test.js)의 입력 형식을 사용한다. 정상 단상 해를 다시 계산하고 압력·열수지 절댓값이 각각 10⁻⁶ Pa, 10⁻⁶ W 미만인지 확인한다. |
| P79 | `node scripts/check-runtime-browser.mjs`의 각 JSON 행에서 `P79` 객체만 모은 배열이다. local과 pages에서 integrated·discrete·hidden·cpu를 한 번씩 넣는다. 실제 장치 종류를 확인한 경우에만 `--hardware=integrated` 또는 `--hardware=discrete`를 쓰며 `--soak`는 자동 경로를 30분 관찰한다. `--pages --revision=<배포 커밋>`은 공개본을 확인한다. |

## 판정 경계

- Chrome의 자동차 45° 시험에서 64→128셀 공통 표면의 MAE는 0.04396으로 목표 0.01을 넘었다. 공통 면적은 98.84%였고 GPU 후보 검색 54,962건에서 불일치는 없었다. CPU와 GPU의 최대 Cp 차이는 3.73×10⁻⁶ 미만이었다. 256셀은 필수 타일 예산을 초과해 실행하지 않았다.

- 실행별 측정 미달은 `failed`, 입력 누락·불일치는 `missing`에 보존한다. 둘 중 하나라도 있으면 `--strict`에서 종료 코드 1이다.
- `node scripts/check-fvm.mjs --mg --profile --retau`의 로컬 CPU 시험에서는 저속 7개 및 제조해를 통과했다. Reτ 180에서 128회 종료 시 마지막 열 구간의 최대 상대 잔차는 운동량 0.888708, 연속 0.002388, k 0.015267, ω 0.004179로 10⁻⁵ 기준을 넘었다. 상주 GPU 비교는 자료 부족이다.
- P79의 장치 시험은 32바이트의 입력·읽기 버퍼를 사용하는 별도 연산이다. `throughput`은 초기화를 포함한 경과 시간 대비 모의 시간 비율이며 `p95`는 서로 다른 스텝의 Worker 표본 간격(ms)이다. 실제 그리기 성능과 6초 급수 여부는 P48에서 판단한다.
- 브라우저에서 내려받는 단일 실행 근거는 기존 `schemaVersion: 3`을 유지한다. `runId`, `values`, `denominators`, `thresholds`, `fallback`, `missing`과 원래 `axes`를 함께 보관한다. 다른 기기의 결과를 현재 화면의 결과로 합산하지 않는다.
