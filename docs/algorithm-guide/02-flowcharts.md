# 해설 2단계 · 계산 순서와 장치 선택 흐름도

[목차](README.md) · [이전 단계](01-layout.md) · [다음 단계](03-equations.md)

아래 세 도식은 배관·설비 해설을 도입할 때의 계산 경로다. 이후 추가한 [액체 탭 도식](../../src/guide/diagrams/liquid.mmd)은 입자 간격 확정부터 급수·계산·재고 측정·수면 표시까지 설명한다. 상자는 논리적인 계산 단위다. 셰이더의 실제 실행 시간이나 별도 GPU 패스 수를 뜻하지 않는다. [진행 표시](06-progress.md)는 확인된 이벤트만 강조한다.

## 배관 표면에서 값이 퍼지는 과정

```mermaid
flowchart TD
    accTitle: 배관의 전체 확산과 국소 확산
    accDescr: 선택한 표면에서 최대값을 유지하고 모드별 계산 결과를 셀에 기록한다. 전체 확산만 재생 끝에서 완료된다.
    PGrid["형상과 표면 격자 준비"] --> PSource["온도 또는 압력 분포와 소스 지정"]
    PSource --> PMode{"확산 방식"}
    PMode -->|전체| PFull["소스 양쪽의 열방정식 해와 둘레 보정"]
    PMode -->|국소| PLocal["이웃 네 방향의 전달과 손실 적분"]
    PFull --> PView["소스 최대값 유지 및 색상 갱신"]
    PLocal --> PView
    PView --> PCheck{"재생 상태"}
    PCheck -->|계속| PMode
    PCheck -->|일시정지| PPause["시간과 분포 보존"]
    PPause -->|재개| PMode
    PCheck -->|전체 확산 종료| PDone["최종 분포 유지"]
    PDone -->|다시 재생| PSource
```

초기 소스는 보간에 쓰는 셀에 즉시 고정한다. 전체 확산은 소스 양쪽의 구간 길이를 따로 계산한다. 국소 확산은 관의 표면을 따라 이웃을 연결하므로 코일의 옆 바퀴로 바로 건너가지 않는다. 장면 변경이나 초기화는 현재 경로를 취소한다.

## 설비 주변의 유동과 하중

```mermaid
flowchart TD
    accTitle: 유동 해석과 종료 조건
    accDescr: 모델과 운전 조건을 검사하고 선택한 격자에서 분포를 반복 갱신한다. 반복 한도에 이른 미리보기와 수렴 결과를 구분한다.
    FInput["형상과 풍향 선택"] --> FCheck{"운전 조건 유효"}
    FCheck -->|아니요| FReject["입력과 제한 사유 표시"]
    FCheck -->|예| FPlan["장치와 격자 준비 및 실제 레벨 재검사"]
    FPlan -->|범위 초과| FReject
    FPlan -->|준비 완료| FRamp["정지 상태부터 점진적 가속"]
    FRamp --> FLoop["분포 이동과 벽 반사 및 BGK 충돌"]
    FLoop -->|국소 격자| FSync["하위 스텝과 격자 경계 교환"]
    FSync --> FInspect["유동 변화와 유량 및 요청한 하중 검사"]
    FLoop -->|균일 격자| FInspect
    FInspect --> FStop{"종료 조건"}
    FStop -->|계속| FLoop
    FStop -->|수렴| FDone["수렴 결과"]
    FStop -->|반복 한도| FLimit["미수렴 미리보기"]
    FDone --> FView["표면 Cp와 유선 및 하중 상태"]
    FLimit --> FView
    FLoop -.-> FPreview["중간 화면 갱신"]
    FLoop -->|수치 오류| FError["계산 중단과 원인 표시"]
```

균일 격자에서는 하위 스텝과 경계 교환을 생략한다. 가속 중에도 이동과 충돌은 실행된다. 상세 형상에서는 BVH로 교점을 준비하고 BFL로 벽의 반사 분포를 복원한다. 벽 하중은 반사에 사용한 분포에서 매 스텝 누적하고 정해진 검사 시점에만 판정한다. 유효한 하중을 요청했을 때는 하중 안정성도 필요하다. 하중 결측은 사유를 표시하고 유동 종료 기준만 적용한다.

## CPU와 WebGPU 선택 및 복구

```mermaid
flowchart TD
    accTitle: 일반 유동 계산 장치와 복구 순서
    accDescr: 직접 지정과 자동 측정을 구분한다. GPU 준비 실패는 지원하는 품질까지 낮추고 실행 도중 장치 손실은 새 CPU 작업으로 복구한다.
    DRequest{"일반 해석 요청"} -->|CPU 지정 또는 복구| DCpu["CPU 기본 8셀"]
    DRequest -->|자동 또는 GPU 우선| DDevice{"GPU 사용 가능"}
    DDevice -->|아니요| DCpu
    DDevice -->|예| DChoose{"선택 정책"}
    DChoose -->|자동| DMeasure["캐시 또는 성능 측정"]
    DMeasure -->|CPU 선택| DCpu
    DMeasure -->|GPU 선택| DPrepare["GPU 격자와 버퍼 준비"]
    DChoose -->|품질 직접 지정| DPrepare
    DPrepare -->|특화 컴파일 실패| DBase["같은 격자의 기준 셰이더"]
    DBase -->|성공| DGpu["WebGPU 계산"]
    DPrepare -->|성공| DGpu
    DPrepare -->|한도 초과| DLower{"가능한 하위 품질"}
    DLower -->|한 단계 낮춤| DPrepare
    DLower -->|없음| DCpu
    DGpu -->|장치 손실| DRetry["최신 조건으로 새 작업 시작"]
    DRetry --> DCpu
    DCpu --> DResult["실제 장치와 격자 표시"]
    DGpu --> DResult
```

자동 선택의 비용 비교와 7일 캐시, 국소 128→64셀 이후의 균일 격자 복구 순서는 [장치 설계](../simulation-design.md#44-계산-장치와-품질-선택)와 [격자 복구](../simulation-design.md#73-worker-계약과-복구)를 따른다. 수치 오류는 장치 하향으로 감추지 않는다. 표준 유동 검증에서 장치가 지원되지 않으면 비교 불가로 남긴다.

## 구현과 시험

- [x] `test/guide-diagrams.test.js`에서 세 소스의 노드 ID, 전이, 제목과 텍스트 대체 설명, 렌더링 실패와 늦은 응답을 시험한다. `node --test test/guide-diagrams.test.js`로 실패를 먼저 확인한다.
- [x] 이 문서의 세 Mermaid 블록을 순서대로 `guide/diagrams/pipe.mmd`, `flow.mmd`, `device.mmd`에 옮기고 줄바꿈 정규화 후 동일성을 검사한다. `guide/diagrams.js`의 `renderDiagram(host, key, current, redraw)`이 고정 소스만 읽는다. [Mermaid 렌더링 API](https://mermaid.js.org/config/usage.html)를 지연 로드하고 `startOnLoad: false`, `securityLevel: 'strict'`로 한 번 초기화한다.
- [x] 렌더링마다 탭·도식·세대별 고유 ID를 주고 이전 요청은 폐기한다. 노드 접근은 [클래스 지정](https://mermaid.js.org/syntax/flowchart.html)을 이용한다. 구현 시 원본에서 추출한 허용 ID마다 `class PFull step-PFull` 같은 선언을 렌더링 직전에 붙인다. 생성된 내부 ID나 한국어 문구에 의존하지 않는다. 사용자 입력과 오류 문구는 별도 텍스트로만 삽입한다.
- [x] 세 도식을 Chrome에서 렌더링해 한글·화살표·분기를 확인한다. 스크립트를 차단해도 같은 순서의 HTML 목록이 남아야 한다. 작은 화면에서는 글자 크기를 지나치게 줄이지 말고 도식 영역만 이동시킨다. [공통 검사](README.md#공통-구현-규칙)를 마친다.

## 구현 확인

세 원본과 문서가 일치한다. Chrome에서 한글과 분기, 강조 노드를 확인했다. 스크립트를 차단해도 배관 9단계가 목록에 남았다. `현재 단계 보기`로 도식 내부의 강조 지점에 이동한다.
