# Maxroll PoE2 한국어 번역기

[![Sync & Release](https://github.com/rjcnd105/maxroll-kr-extensions/actions/workflows/sync-and-release.yml/badge.svg)](https://github.com/rjcnd105/maxroll-kr-extensions/actions/workflows/sync-and-release.yml)
[![Latest Release](https://img.shields.io/github/v/release/rjcnd105/maxroll-kr-extensions?include_prereleases&label=release)](https://github.com/rjcnd105/maxroll-kr-extensions/releases/tag/latest)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![PoE2](https://img.shields.io/badge/PoE2-1.0%20Korean-c9973e)](https://maxroll.gg/poe2)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

`maxroll.gg/poe2` 빌드 가이드와 플래너에 나오는 Path of Exile 2 아이템, 스킬·보조 젬, 패시브·아틀라스·제네시스 트리 노드, 속성 툴팁을 공식 한국어 용어로 실시간 번역하는 Chromium MV3 확장 프로그램입니다. 외부 번역 API나 LLM 호출 없이 로컬 O(1) 스켈레톤 매칭과 정규식 폴백으로 동작하며, 필요한 순간에만 사전을 지연 로딩합니다.

## 스크린샷

### 1. 패시브 스킬 트리 호버 툴팁 (온디맨드 번역)

패시브 트리 5,592개 노드를 미리 번역하지 않고, 캔버스에서 마우스를 올린 노드 툴팁만 즉시 번역합니다.

![패시브 스킬 트리 한국어 툴팁](docs/screenshots/passive-tree-tooltip.png)

### 2. 장비 및 증강물 아이템 툴팁

기본명, 요구 레벨, 슬롯 접두어(`투구:`, `셉터:`, `결속:`), 속성 수치를 한국어 어순으로 번역하면서 Maxroll의 `.poe2-keyword` 강조 스타일을 유지합니다.

![장비 아이템 한국어 툴팁](docs/screenshots/item-tooltip.png)

### 3. 빌드 가이드 인라인 항목 및 스킬 젬 툴팁

화면에 보이는 인라인 항목만 `IntersectionObserver`로 지연 번역하고, 호버 시 젬 태그, 점유, 요구 사항, 설명을 즉시 번역합니다.

![스킬 젬 한국어 툴팁](docs/screenshots/gem-tooltip.png)

## 핵심 특징과 설계

- **도메인 엄격 제한**: `content_scripts`와 `web_accessible_resources`를 `https://maxroll.gg/*`로 한정해 Maxroll 외 사이트에서는 아예 로드되지 않습니다. Maxroll 내부라도 `/poe2` 외 경로(`/d4` 등)에서는 `dormant` 상태로 사전 fetch `0`건, 옵저버 `0`개를 유지합니다.
- **3-청크 지연 로딩 사전**:
  - `public/dict/names.json` (`422 KB`): 아이템, 고유 아이템, 스킬·보조·계보 젬, 패시브·아틀라스·제네시스 트리 노드, 증강물·룬·영혼 핵·호신부·플라스크·주얼·몬스터, 키워드, 태그(`9,326`개). 화면에 PoE2 항목이 보일 때만 로드합니다.
  - `public/dict/mods.json` (`955 KB`): 정적 옵션(`3,045`개), 수치 치환 스켈레톤(`5,565`개), 슬롯 접두어(`37`개). 첫 툴팁이나 스탯 블록이 열릴 때만 로드합니다.
  - `public/dict/descriptions.json` (`883 KB`): 젬, 아이템, 키워드의 문장형 설명(`2,102`개). 설명 블록이 실제로 렌더링될 때만 로드합니다.
- **패치 대응 O(1) 스켈레톤 + 정규식 폴백**: 숫자와 범위(`(10-15)`, `26`, `1.25`)를 `#`으로 정규화해 상수 시간으로 찾고, `increased`/`reduced`, `more`/`less`, `+#`/`-#` 극성 반전과 73개 지연 컴파일 문법 규칙으로 신규 패치 옵션까지 대응합니다.
- **초저지연·고정 메모리 상한**: 16줄 실제 사전 툴팁 기준 콜드 `0.05 ms`, 웜 `0.01 ms`, LRU 캐시 최대 `512`건 고정, `WeakMap` 원본 스냅샷으로 `Alt+K` 즉시 원문 전환 및 분리 툴팁 자동 GC를 보장합니다.
- **보안과 무결성**: 페이지 본문이나 사용자 데이터를 외부로 전송하지 않습니다. `innerHTML`/`eval`을 사용하지 않고, 원격 사전 업데이트 시 `https://raw.githubusercontent.com/` 경로 제한, 5 MB 크기 상한, SHA-256 해시 실검증을 거칩니다.

## 빠른 설치

### Windows PC 원클릭 설치 및 수동 실행 업데이트 (권장, Node/Git 불필요)

주기 실행이나 백그라운드 상주 프로세스 없이, 필요할 때 실행한 순간에만 최신 릴리스를 내려받아 교체합니다. PowerShell에서 아래 명령을 실행하면 `%LOCALAPPDATA%\maxroll-poe2-kr\extension`에 최신 버전을 설치하고 더블클릭용 `update.cmd`를 생성합니다.

```powershell
irm https://raw.githubusercontent.com/rjcnd105/maxroll-kr-extensions/main/scripts/install-windows-autoupdate.ps1 | iex
```

설치 후 Chrome/Edge/Brave에서 1회만 등록합니다.

1. 주소창에 `chrome://extensions`를 입력합니다.
2. 우측 상단에서 **개발자 모드**를 켭니다.
3. **압축해제된 확장 프로그램 로드**를 누르고 `%LOCALAPPDATA%\maxroll-poe2-kr\extension` 폴더를 선택합니다.

이후 업데이트할 때는 `%LOCALAPPDATA%\maxroll-poe2-kr\update.cmd`를 더블클릭하거나 PowerShell에서 아래 한 줄을 실행한 뒤 Chrome 확장을 새로고침(↻)합니다.

```powershell
irm https://raw.githubusercontent.com/rjcnd105/maxroll-kr-extensions/main/scripts/windows-sync.ps1 | iex
```

### macOS / Linux / 로컬 빌드 설치

Node.js 22와 pnpm 10 이상이 필요합니다.

```bash
git clone https://github.com/rjcnd105/maxroll-kr-extensions.git
cd maxroll-kr-extensions
pnpm install
pnpm build
```

빌드 후 `chrome://extensions`에서 개발자 모드를 켜고 `.output/chrome-mv3` 폴더를 로드합니다. 배포용 ZIP(`.output/*-chrome.zip`)은 `pnpm zip`으로 생성합니다.

### 단축키와 팝업 기능

- `Alt+K`: 현재 `maxroll.gg/poe2` 페이지에서 한국어/원문을 즉시 전환합니다.
- 팝업에서 번역 활성화, 원문 마우스오버 힌트(`title`), 로드된 청크 및 툴팁 지연 시간 확인, 원격 사전 수동 업데이트, 현재 페이지 미번역 JSON 복사를 실행할 수 있습니다.

## 기계적 유지보수 루프

패치 후 에이전트나 수작업 없이 사전을 유지하도록 자동화 스크립트와 CI를 구성했습니다.

1. `pnpm sync:dict`: 최신 게임 버전의 한국어 용어 데이터를 자동 수집해 패시브/아틀라스/제네시스 트리, 고유 아이템, 스킬·보조·정신력·계보 젬 상세 툴팁, 키워드, 전체 속성 페이지를 짝지어 `public/dict/*.json`을 멱등 재생성합니다.
2. `pnpm audit:coverage`: `scripts/audit-coverage.ts`가 실제 사전으로 커버리지를 측정하고 누락 항목을 `data/custom-overrides.json` 키 형식으로 보고합니다.
3. `data/custom-overrides.json`: Maxroll 전용 UI 라벨이나 수동 보정 항목을 기록하면 매 `pnpm sync:dict` 실행 마지막에 자동 병합됩니다.
4. `.github/workflows/sync-and-release.yml`: 매일 `04:00 UTC`에 `pnpm sync:dict`를 실행해 변경 시 자동 커밋하고, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm zip` 통과 후 GitHub Release `latest` 태그를 갱신합니다.

```bash
# 내장 대표 126항목 커버리지 점검
pnpm audit:coverage

# 팝업에서 복사한 미번역 JSON 점검 + 후보 조회 + 보정 초안 출력
pnpm audit:coverage --input missing.json --probe --write-report coverage-report.json
```

## Windows PC 업데이트 경로 비교

| 항목 | 1. 확장 내부 원격 사전 갱신 (기본 활성화) | 2. Windows 수동 실행 동기화 (`update.cmd` / `windows-sync.ps1`) | 3. Chrome Web Store 배포 |
| :--- | :--- | :--- | :--- |
| 갱신 대상 | 사전 JSON(`public/dict/*.json`) | 확장 코드 + 사전 전체 | 확장 코드 + 사전 전체 |
| 필요한 도구 | Chrome만 필요 | Windows PowerShell 5.1 이상 | Chrome만 필요 |
| 자동화 주체 | 확장 내부 `chrome.alarms` + SHA-256 검증 | 실행 시점에만 동작 (주기 예약·상주 프로세스 없음, 원할 때 `-RegisterSchedule` 선택 가능) | GitHub Actions `publish-cws` + Chrome |
| 심사 필요 여부 | 없음 | 없음 | 필요 (비공개/미등록도 공개와 동일 심사) |
| 반영 시점 | 매일 자동 또는 팝업 수동 확인 직후 | `update.cmd` 실행 후 Chrome 재시작 또는 확장 새로고침 | 스토어 심사 통과 후 백그라운드 자동 적용 |

Chrome Web Store 등록 문구와 권한 사유는 [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)에 정리되어 있습니다. 저장소에 `CWS_EXTENSION_ID` 변수와 `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN` 시크릿을 등록하면 워크플로우가 자동 게시를 수행합니다.

## 검증 명령

```bash
pnpm typecheck
pnpm test
pnpm test tests/real-dict.test.ts
pnpm bench
pnpm audit:coverage
```

## 라이선스

[MIT](LICENSE)
