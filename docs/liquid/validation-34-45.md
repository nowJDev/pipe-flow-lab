# 액체 유동 34~45단계 검증 도구와 CPU·용기 회귀 기록

[단계별 설계](README.md#webgpu-실시간-급수-개발-계획) · [현재 모드 사용법](modes-34-45.md) · [통합 검증 결과](../improvements/results.md) · [진단 설계](34-profiling.md) · [판정 기준](45-realtime-validation.md)

## 실행 방법

저장소 루트에서 실행한다. 브라우저 도구는 빌드한 앱을 로컬 미리보기 서버에서 연다. Chrome과 Node.js가 찾을 수 있는 `playwright-core`가 필요하다. 별도 설치했다면 설치 디렉터리의 `node_modules`를 `NODE_PATH`로 지정한다. 기본 화면은 1440×980이다.

**실행별 조건을 보존하려면 아래 명령을 순서대로 하나씩 실행한다.** 모드별 CPU·브라우저 엄격 시험은 해당 기준 미달 시 종료 코드 1을 반환한다. 어떤 조건이 실패했는지 확인하고 독립적인 다음 시험을 진행한다.

```sh
npm test
node --test test/liquid-realtime-validation.test.js test/liquid-qualification.test.js test/liquid-validation.test.js
node scripts/validate-liquid.js --supply --mode realtime --strict
node scripts/validate-liquid.js --supply --mode precision --strict
npm run build
node scripts/check-liquid-browser.mjs
node scripts/check-liquid-browser.mjs --gallery
node scripts/check-liquid-browser.mjs --recovery --mode realtime
node scripts/check-liquid-browser.mjs --recovery --mode precision
node scripts/check-liquid-browser.mjs --profile --mode realtime
node scripts/check-liquid-browser.mjs --profile --mode precision
node scripts/check-liquid-browser.mjs --supply --mode realtime --runs 5 --strict
node scripts/check-liquid-browser.mjs --supply --mode precision --runs 5 --strict
```

- `validate-liquid.js`는 표시를 제외하고 CPU에서 한 번 계산한다. 한 실행의 첫 실제 6초 수량과 모의 6초 종료 상태를 보고한다. 엄격 판정은 모의 종료·수지·누수를 검사한다. 120초가 지나면 새 스텝을 시작하지 않고 시간 초과를 보고한다.
- 옵션 없는 `check-liquid-browser.mjs`는 정지 메시의 CPU·GPU 정점과 출력 한도를 대조한다. `--recovery`는 장치 손실을 주입해 직전 승인 상태와 CPU 재개를 확인한다.
- `--gallery`는 784쌍의 정적 배치·통로 처리와 CPU 강제 선택 시 28종 × 두 모드의 UI 전환을 확인한다. 통합 개선 이후에는 제한된 조합의 취소·자동 전환, 자동 간격 28종과 비커 왕복도 검사한다. [현재 검사 범위](../improvements/results.md)와 아래의 과거 기록을 구분한다.
- `--profile`은 급수를 시작해 호스트 비용과 가능한 GPU 구간별 통계를 출력한다. 진단 계측이 성능에 영향을 주므로 엄격 판정과 동시에 사용할 수 없다.
- 브라우저의 모드별 `--supply`는 초기 A 0 mL, WebGPU 상주, 수면 일반으로 고정한다. 자동 장치 선택이나 기본 설정의 성능을 판정하지 않는다. 실제 6초와 모의 6초를 각각 새 실험에서 예열 1회와 측정 5회로 실행한다. 결과의 `index: 0`은 예열이다. 계산 오류로 안전성을 확인할 수 없으면 해당 반복을 중단하고 미달로 처리한다. 기한은 Worker의 급수 적용 시각을 기준으로 한다. 마감 뒤 승인된 묶음과 반복 표시된 스텝은 제외한다.
- `--runs 1 --kind real`은 실제 6초 단일 시험이다. `sim`은 모의 6초, `audit`은 0.25초 급수에서 별도 벽 관통 검사와 고정 4회 보정 대조다. 단축 검사는 전체 판정에 필요한 반복 수를 충족하지 못한다. `--strict`는 전체 시험에만 허용하고 미달 시 실패 종료 코드를 반환한다.
- 모드별 브라우저 결과의 수치 대조는 단기 유입 시 최고 입자 높이와 승인 묶음의 최대 압축을 비교한다. 0.25초 이후 관통, 움직이는 벽과 유출각 정확도까지 확인하려면 별도 시험이 필요하다. 자동 채택 여부는 장치 복구와 용기·기존 탭 회귀 등 독립 시험을 함께 검토해 결정한다. 모드를 지정하지 않은 기존 `--supply`는 33단계 대조용이다.

## CPU 급수 기록

아래 CPU와 Chrome 기록은 34~45단계 구현본 `5b5e037`에서 보존한 값이다. Windows에서 Node.js 24.17.0으로 실행했다. 단상 물 PBF, 유리컵 A·비커 B, 시드 17, 초기 0 mL, 높이 170 mm, 유량 50 mL/s를 사용했다. 두 CPU 검사는 같은 기기에서 일부 겹쳐 실행했다. 아래 시간은 독립 성능 비교용이 아니다.

| 모드 | CPU 엄격 판정 | 마지막 승인 모의 시간 | 생성 수 | 생성량 | 잔여량 | 누수 |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 실시간 5 mm | 통과, 종료 0 | 6초 | 2,400개 | 300 mL | 0 mL | 0건 |
| 정밀 4 mm | 시간 초과, 종료 1 | 4.554179초 | 3,557개 | 227.648 mL | 0.06095 mL | 0건 |

5 mm는 정수 시간·수지 검사와 종료 코드로 확인했다. 첫 실제 6초 표본과 전체 소요 시간은 이번 기록에 보존되지 않았다. 4 mm에서는 실제 6초까지 모의 1.194967초, 생성 59.712 mL였다. 마지막 유효 승인은 실제 119.975초의 7,453번째 스텝이었다. 이 결과만으로 화면을 포함한 실시간 달성을 판정할 수 없다.

## Chrome 용기 회귀

Chrome 159.0.8154.112에서 `--gallery`가 종료 코드 0으로 끝났다. 순서가 있는 784쌍의 정적 검사에서 문제가 없었다. A에 28종을 차례로 적용하고 B는 비커로 유지했다.

| 모드 | 주입 성공 | 통로 폭 제한 | 제한된 용기 ID |
| --- | ---: | ---: | --- |
| 실시간 5 mm | 16종 | 12종 | spiral, maze, twin, honeycomb, pythagoras, hourglass, teapot, wateringCan, funnel, duck, dumbbell, dragon |
| 정밀 4 mm | 23종 | 5종 | honeycomb, pythagoras, hourglass, wateringCan, duck |

지원한 39건에서 생성 수 증가, 10° 기울임 명령 이후 각도 변화, 받침 배수 명령 처리와 초기화 후 생성 수 0을 확인했다. 검사 표본의 수지 차이와 누수는 0이었다. 배수 시 받침 위에 물이 있는지는 강제하지 않았다. 제한된 17건은 사유를 표시하며 직전 작업 번호와 모델을 보존했다. 이 시험은 짧은 조작 회귀이며 장시간 특수 용기 유동의 정확도는 평가하지 않는다.
