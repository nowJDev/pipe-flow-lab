# 해설 6단계 · 실제 진행 상태와 흐름도 연결

[목차](README.md) · [이전 단계](05-substitution.md) · [다음 단계](07-explorers.md)

계산이 끝난 뒤 해설을 처음 펼쳐도 마지막 상태부터 읽을 수 있어야 한다. [도식](02-flowcharts.md)의 모든 상자가 독립적인 실행 이벤트를 갖지는 않는다. 실제로 관측할 수 있는 구간만 강조하고 나머지는 설명으로 둔다.

## 어떤 신호가 어떤 상자를 바꾸는가

| 신호 | 도식 노드 | 화면에서 읽을 상태 |
| --- | --- | --- |
| 배관 `configure` → `geometryReady` | `PGrid` → `PSource` | 격자 준비 후 소스 지정 대기. 재시도 때 이미 지정된 소스가 있으면 재계산으로 간다. |
| `setSource`와 현재 필드의 `mode` | `PMode` → `PFull` 또는 `PLocal` | 적용한 경로만 강조한다. 다른 모드는 선택하지 않은 경로다. |
| `pipeSnapshot` | `PView`와 현재 확산 경로 | 유효한 분포가 들어온 시각, 진행률 또는 모의 시간을 갱신한다. `delayed`는 지연 안내다. |
| `setRunning`, `done`, `reset` | `PPause`, `PDone`, `PSource` | 일시정지, 전체 확산 완료, 소스 대기를 구분한다. 국소 모드에는 완료율을 만들지 않는다. |
| 유동 입력 초안과 거부 | `FCheck`, `FReject` | 적용 전 표시와 입력 사유를 보여 준다. 기존 작업이 실패한 것으로 처리하지 않는다. |
| `start`, `measuring` | `FPlan`, `DMeasure` | 실제 측정 이벤트가 있을 때만 측정 중이라고 한다. 캐시 사용 시 건너뛴다. |
| `selected` | `DCpu` 또는 `DGpu`, `FRamp` | 실제 장치와 격자, 적용 Re, 복구 사유를 반영한다. `fluxVariant=reference`면 기준 셰이더 사용을 명시한다. |
| `progress.stage` 또는 `flowSnapshot.status` | `FRamp` 또는 `FLoop` | `initializing`은 가속, `running`은 반복 계산이다. 최근 검사 스텝과 잔차를 병기한다. |
| 계산 중 `flowSnapshot` | `FPreview` | 중간 결과가 표시됐다는 표식을 남기고 현재 계산 구간을 유지한다. |
| 종료 `flowSnapshot` | `FDone` 또는 `FLimit`, `FView` | `converged`만 수렴이다. `limit`는 미수렴 결과를 볼 수 있는 상태다. |
| `error` | `DRetry`, `FReject` 또는 `FError` | 복구 가능한 GPU 오류는 CPU로 한 번 새 작업을 시작한다. 조건 거부와 수치 실패는 구분한다. |

한 번의 `selected`만으로 메모리 하향 순서, 실제 측정 이력, 교환 패스별 소요 시간을 알아낼 수 없다. `reason`은 설명으로만 사용하고 문장 분석으로 새로운 상태를 만들지 않는다. `FSync`는 적용 격자가 국소일 때 계산에 포함됨을 표시한다. `FInspect`는 최근 검사 정보를 보여 준다. 이동·반사·충돌을 임의 타이머로 순환시키지 않는다.

## 상태 보존과 갱신 비용

- `guide/progress.js`의 `projectProgress(state)`는 `{diagram, active, completed, skipped, outcome, detail}` 목록을 만든다. 노드 집합은 서로 겹치지 않게 한다. 분기 선택 전은 대기, 선택하지 않은 경로는 생략으로 둔다. 배관 오류는 새로운 상자를 추정하지 않고 마지막 유효 단계와 오류 안내를 표시한다.
- 진행 중은 강조 테두리와 ‘진행 중’, 완료는 체크와 ‘완료’, 미수렴은 ‘한도 도달’, 실패는 오류 기호와 사유로 표시한다. SVG와 같은 내용의 HTML 단계 목록에 `aria-current="step"`을 적용한다. 스크린 리더에는 시작·종료·오류처럼 의미가 바뀌는 순간만 알린다.
- 탭 숨김과 수동 일시정지를 분리한다. 숨김 중에는 갱신을 보류하고 복귀 시 마지막 상태를 그린다. 유선 재생 버튼은 계산 정지를 뜻하지 않는다. 검증 중에는 일반 흐름도에 대기 또는 기존 완료 상태를 남기고 `validationProgress`는 검증 영역에서만 처리한다.
- 새 일반 작업이나 재시도는 이전 강조·하중·선택점 수치를 지운다. 같은 이름의 배관·유동 작업 번호도 채널별로 분리한다. 필드 변경 전의 늦은 메시지는 해당 필드의 유효 상태에만 반영한다. 취소와 폐기 뒤 이벤트는 버린다.
- 도식 구조가 같으면 노드 클래스와 문구만 바꾼다. 연속 수치는 100 ms마다 최신값 한 번으로 합치고 종료·오류·취소는 대기 갱신을 취소한 뒤 즉시 반영한다. 이 제한은 해설에만 적용한다. `prefers-reduced-motion`에서 깜박임이나 이동 효과를 쓰지 않는다.

## 개발 및 검증 순서

- [x] `test/guide-progress.test.js`에서 `start → selected → running → limit`, GPU 오류 뒤 이전 작업의 수렴, 배관 재클릭 뒤 늦은 완료, 필드 복귀, 검증 취소를 재현한다. `node --test test/guide-progress.test.js`에서 누락된 상태 변환을 확인한다.
- [x] `guide/progress.js`와 `guide/diagrams.js`를 연결한다. `src/main.js`의 기존 유효성 검사 뒤에만 관측 지점을 둔다. 추가 Worker 메시지 없이 표시한 경로와 도식 ID가 일치하는지 검사한다.
- [x] Chrome에서 계산 중 스크롤, 숨김·복귀, CPU 지정, GPU 복구, 미수렴·오류·검증 중단을 확인한다. 동일한 도식에 진행 이벤트 100개를 보내도 Mermaid 렌더 횟수가 늘지 않아야 한다. [공통 검사](README.md#공통-구현-규칙)를 마친다.

## 구현 확인

Chrome에서 배관의 완료와 수동 일시정지, CPU와 WebGPU 수렴을 확인했다. 시험 이벤트로 진행 100회 동안 같은 SVG가 유지되는지, 복구와 조건 거부·실패 및 한도 도달이 구분되는지 확인했다.
