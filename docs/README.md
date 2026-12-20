# Pipe Flow Lab 문서 안내

[한국어 소개](../README.md) · [English](../README.en.md) · [실행과 조작](usage.md) · [후속 개발 1~12순위](roadmap/README.md) · [구현 및 검증 결과](roadmap/results.md)

## 액체 유동 안정성·성능 8~30순위

[조작과 양방향 이송 1~7순위](roadmap/liquid-seven.md)에 이은 [구현 범위와 검증 결과](roadmap/liquid-results-08-30.md)다. 벌집 컵의 연결창이 막히는 문제와 급수를 끈 뒤 계산이 느려지는 문제를 각각 재현했다. 아래의 과거 성능 개선 8~20순위와 번호가 겹치므로 기준 버전을 함께 확인한다.

- [23개 순위와 실험 근거](roadmap/liquid-plan-08-30.md) · [알고리즘](simulation-algorithms.md#액체-유동-안정성성능-830순위) · [개발 상세 설계](simulation-design.md#액체-유동-안정성성능-830순위)
- [급수 중지 후 재계산](roadmap/liquid-settle.md) · [바닥 유출수 처리](roadmap/liquid-tray.md) · [28종 양방향 15,680건 검증 계획](roadmap/liquid-checks-30.md)

## 액체 유동 성능 개선 8~20순위

유리컵과 벌집 컵 조합에서 [1~7순위 실측](roadmap/cup-speed-results.md) 이후 바꾼 계산 경로와 결과를 정리했다. 실제 6초간 급수량은 이번 교대 시험에서 중앙값 103.94 mL에서 114.77 mL로 늘었다. 300 mL 목표에는 미달했다.

- [8~20순위 구현 결과와 남은 검증](roadmap/cup-speed-results-8-20.md) · [784쌍 CPU 실측표](roadmap/cup-speed-8-20.csv) · [화면 교대 시험](roadmap/cup-speed-ui-8-20.csv)

- [알고리즘과 물량 보존식](simulation-algorithms.md#액체-유동-성능-개선-820순위) · [개발 상세 설계와 결과 승인 절차](simulation-design.md#액체-유동-성능-개선-820순위)
- [8~12순위 · WebGPU 시간 측정, 판독과 이웃 탐색, 묶음 크기, 컵 교체](roadmap/cup-gpu-8-12.md)
- [13~17순위 · 물 붓기, 압력 보정, 이동 벽, 혼합 간격과 분할·병합](roadmap/cup-physics-13-17.md)
- [18~20순위 · 특수 용기, 장치 손실 복구, 브라우저 784쌍 검증](roadmap/cup-validation-18-20.md)

## 컵 교체 후 급수·따르기 성능 개선 1~7순위

오른쪽 비커를 벌집 컵으로 바꿨을 때 왼쪽 유리컵의 급수와 이동이 함께 느려지는 현상을 다룬다. `b682f90`에서 [확인한 증상](roadmap/cup-speed-tests.md#확인한-증상)과 이후의 **개발 설계**를 구분한다. 아래 순위는 기존 후속 1~80순위와 별개다.

[계산 원칙](simulation-algorithms.md#컵-교체-후-급수와-따르기-속도) · [개발 상세 설계](simulation-design.md#컵-교체-후-급수와-따르기-속도)

- [1~7순위 구현 결과와 남은 검증](roadmap/cup-speed-results.md) · [28종 784쌍 실측표](roadmap/cup-speed.csv)
- [1~3순위 · 설정 자동 복원, 부하별 장치 선택과 특수 용기 WebGPU 계산](roadmap/cup-switch.md)
- [4~6순위 · 입자 분할·병합, 좁은 통로와 시간 간격 제어](roadmap/cup-resolution.md)
- [7순위 · 28종 784쌍의 브라우저 성능 시험 설계](roadmap/cup-speed-tests.md) · [기존 1 mL 이송 시험 결과](roadmap/pour-pairs.md)

## 41~80순위 알고리즘과 개발 계획

[전체 순서와 인수 시험](roadmap/plan-41-80.md) · [계산 원칙](simulation-algorithms.md#후속-4180순위의-계산-원칙) · [개발 상세 설계](simulation-design.md#후속-4180순위의-구현-계약)

[구현 범위와 검증 결과](roadmap/results-41-80.md)에서 급수·자동 따르기의 재현 방법과 분야별 수치 미달, 추가 검증이 필요한 조건을 확인한다. 아래 다섯 문서는 설계 당시의 목표와 시험 조건이다.

- [41~48 실시간 급수와 WebGPU 승인](roadmap/supply-41-48.md)
- [49~56 벽면·젖음·충돌·기체](roadmap/physics-49-56.md)
- [57~64 특수 용기 이송과 수면](roadmap/vessels-57-64.md)
- [65~72 원통·설비 벽면과 격자](roadmap/walls-65-72.md)
- [73~80 난류·배관 연구와 실행 환경](roadmap/engineering-73-80.md)

## 13~40순위 개발과 검증

[실행 결과와 남은 항목](roadmap/results-13-40.md) · [우선순위와 인수 조건](roadmap/plan-13-40.md).

[급수 원자료](roadmap/supply-19.json), [용기 784쌍](roadmap/vessels-results.md), [벽면과 격자](roadmap/walls-results.md), [유한체적 기준해](roadmap/fvm-results.md)를 분야별로 제공한다. [알고리즘](simulation-algorithms.md#후속-1340순위의-계산-원칙)과 [상세 설계](simulation-design.md#후속-1340순위의-구현-계약)에서 공통 원칙을 확인한다.

[급수와 WebGPU](roadmap/supply-13-20.md) · [용기와 수면](roadmap/vessels-21-30.md) · [벽면 압력과 격자](roadmap/walls-31-36.md) · [공학 연구와 실행 환경](roadmap/engineering-37-40.md)

## 무엇을 확인하고 싶은가

| 질문 | 먼저 읽을 문서 | 더 확인할 자료 |
| --- | --- | --- |
| 처음 켰을 때와 급수 시험에서 물이 왜 다르게 흐르는가? | [급수 모드와 초기량](liquid/modes-34-45.md) | [공식 시험](improvements/results.md) · [기본 설정 재현](roadmap/liquid.md#p01-첫-실행의-급수량과-용량) |
| 배관 전체 확산과 국소 확산은 무엇을 계산하는가? | [알고리즘](simulation-algorithms.md#전체-확산과-국소-확산) | [끝단과 표시 품질 문제](roadmap/pipe-display.md) |
| 자동차·비행기의 압력과 하중을 어디까지 믿을 수 있는가? | [최신 네 조건](improvements/results.md#128256셀-재검사) | [형상·격자·물리 검증](flow-detail/README.md) · [후속 비교](roadmap/airflow.md) |
| 특수 용기에서 물이 실제처럼 나오는가? | [특수 용기 실험](liquid/results-11-20.md) | [액체 계산과 검증 자료](liquid/README.md) |
| 화면의 수식과 흐름도는 어디에서 오는가? | [해설 1~7단계](algorithm-guide/README.md) | [현재 계산과 기록 구분](roadmap/verification.md#p12-실행-근거와-문서의-일치) |
| 어떤 파일을 어떤 순서로 바꿔야 하는가? | [개발 상세 설계](simulation-design.md) | [후속 작업 순서와 인수 조건](roadmap/README.md) |

## 번호와 자료의 성격

- **단계**는 분야별 개발 이력이다. 설비 1~55, 액체 1~45, 화면 해설 1~7은 각각 독립된 번호다. 단계 문서의 목표·예상 시간·제안은 그 단계의 **결과 보고서**에서 실제 적용 여부를 확인한다.
- **통합 개선 1~6순위**는 [기존 설계 묶음](improvements/README.md)이다. [시험 보고서](improvements/results.md)에서 항목별 통과 범위를 확인한다. 기록된 장치에서의 통과를 현재 방문자의 측정값으로 사용하지 않는다.
- **후속 1~12순위**는 [감사 이후 개발 계획](roadmap/README.md)이다. `8c7aebf` 기준의 확인 사항과 제안한 변경을 구분했다. 아직 적용하지 않은 설계는 사용법에서 안내하지 않는다.

## 이번 정리에서 남긴 것과 합친 것

감사 대상은 기준 커밋의 Markdown 136개다. JSON·CSV는 수치의 근거로, 이미지·GIF는 화면 설명 자료로 별도 관리한다.

| 기존 위치 | 문서 수 | 보존·통합 원칙 |
| --- | ---: | --- |
| 루트 README 두 언어 | 2 | 실행 버튼, 실제 화면과 GIF, 언어 전환을 유지한다. 자세한 조작은 사용 안내로 연결한다. |
| `docs/` 최상위 | 3 | 사용 안내, 수학적 근거, 개발 계약을 분리한다. 반복된 단계별 일정과 과거 제안은 해당 분야 문서로 연결한다. |
| [해설](algorithm-guide/README.md) | 8 | 목차와 7개 설계를 유지한다. 코드와 일치해야 하는 Mermaid 블록을 보존한다. |
| [설비](flow-detail/README.md) | 61 | 55개 단계와 5개 결과 보고서를 목차에서 구분한다. 과거 원통 판정과 최신 벽면 판정을 분리한다. |
| [액체](liquid/README.md) | 54 | 45개 단계, 목차와 8개 보조 문서를 유지한다. 설정·명령·판정식을 각각 한 곳에서 관리한다. |
| [통합 개선](improvements/README.md) | 8 | 6개 구현 설계, 목차, 실행 보고서를 유지한다. 재현 명령은 실행 보고서를 기준으로 한다. |

반복된 목록과 더 이상 유효하지 않은 현재형 설명은 줄였다. 실패한 실험, 이전 격자 결과, 거부된 장치 계획은 개선 전후를 비교할 근거라서 보존했다. `docs/flow-detail/`의 수치 파일은 회귀 시험 입력이기도 하다. 화면 자료를 바꿀 때는 두 언어의 README를 함께 점검한다. 정리 전 전문은 [기준 버전](https://github.com/nowJDev/pipe-flow-lab/tree/8c7aebf1e01a92cf598b9135545b645e60169c81/docs)에서 확인할 수 있다.

## 갱신 순서

1. 계산식과 가정이 바뀌면 [알고리즘](simulation-algorithms.md), 데이터·오류·모듈이 바뀌면 [상세 설계](simulation-design.md)를 수정한다. 분야별 문서에는 해당 작업에만 필요한 조건을 둔다.
2. 새 결과는 코드 버전, 환경, 요청값과 실제 적용값, 반복 횟수, 실패·중단 사유와 함께 기록한다. 이전 측정값은 그때의 조건과 함께 둔다.
3. 검증된 사용자 동작만 [사용 안내](usage.md)와 두 언어의 소개에 반영한다. [검증 절차](roadmap/verification.md#p12-실행-근거와-문서의-일치)에 따라 링크와 수치, 시험 입력을 확인한다.
