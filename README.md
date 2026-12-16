# Maxroll PoE2 한국어 번역기

`maxroll.gg/poe2` 빌드 가이드와 플래너에 나오는 Path of Exile 2 아이템, 스킬 젬, 패시브 노드, 속성 툴팁을 `poe2db.tw/kr/` 용어로 번역하는 Chrome MV3 확장 프로그램입니다.

## 목적과 동작 방식

영문 Maxroll 가이드를 읽을 때 한국어 인게임 명칭과 옵션 표현을 바로 대조하기 위해 만들었습니다. 번역은 전부 브라우저 로컬에서 처리하며 외부 번역 API나 페이지 본문 전송을 사용하지 않습니다.

사전은 용도별 3개 청크로 분리해 지연 로딩합니다.

- `public/dict/names.json`: 아이템, 고유 아이템, 스킬 젬, 보조 젬, 패시브 노드, 키워드, 태그의 정확 일치 사전입니다. 첫 PoE2 요소나 툴팁을 만날 때만 읽습니다.
- `public/dict/mods.json`: 정적 옵션(`exactLines`), 수치 치환 스켈레톤(`templates`), 슬롯 접두어(`prefixes`) 사전입니다. 툴팁이나 스탯 블록이 열릴 때만 읽습니다.
- `public/dict/descriptions.json`: 젬과 키워드의 문장형 설명 사전입니다. 45자 이상의 설명 텍스트가 `names`와 `mods`에서 미스났을 때만 읽습니다.

번역 엔진(`src/core/translator.ts`)은 두 단계로 미번역을 줄입니다.

1. O(1) 스켈레톤 매칭: 숫자와 범위 토큰(`(10-15)`, `26`, `1.25`)을 `#`으로 정규화해 `mods.templates`에서 상수 시간에 찾고, `{0}`, `{1}` 위치에 원래 수치를 복원합니다. `increased`/`reduced`, `more`/`less`, `+#`/`-#` 극성 반전도 자동 처리합니다.
2. 정규식 폴백(`src/core/fallback-rules.ts`): 신규 패치로 사전에 아직 없는 헤더나 옵션이 나오면 속성 형식과 PoE2 문법 규칙으로 조립해 번역합니다. 미지 용어는 억지 치환하지 않고 원문을 유지합니다.

사전 메타데이터(`public/dict/manifest.json`)는 `pnpm sync:dict` 실행 시 자동 갱신되며, 현재 스냅샷에는 이름 8,076개, 정적 옵션 893개, 수치 템플릿 2,407개, 설명 1,929개가 들어 있습니다.

## 빠른 시작

Node.js 22와 pnpm 10이 필요합니다.

```bash
pnpm install
pnpm sync:dict
pnpm build
pnpm test
```

배포용 Chrome MV3 압축 파일(`.output/*-chrome.zip`)을 만들려면 `pnpm zip`을 실행합니다.

로컬 개발 빌드를 Chrome에 바로 올리려면 `chrome://extensions`에서 개발자 모드를 켜고 `.output/chrome-mv3` 폴더를 선택합니다.

## 기계적 유지보수 루프

게임 패치나 Maxroll UI 변경 뒤에도 수작업으로 사전을 고치지 않도록 4단계 자동화 루프를 제공합니다.

1. `pnpm sync:dict`: `scripts/sync-poe2db.ts`가 `poe2db.tw/us/`와 `poe2db.tw/kr/`의 자동완성, 패시브 및 아틀라스 트리, 고유 아이템, 스킬 및 보조 젬, 키워드, 전체 Modifier 페이지를 짝지어 `public/dict/{names,mods,descriptions,manifest}.json`을 다시 생성합니다.
2. `pnpm audit:coverage`: `scripts/audit-coverage.ts`가 실제 `public/dict/*.json`으로 번역 커버리지를 측정하고 누락 항목을 `data/custom-overrides.json` 키 형식으로 출력합니다.
3. `data/custom-overrides.json`: `poe2db.tw`에 없는 Maxroll 전용 UI 라벨이나 수동 보정 항목을 기록합니다. 다음 `pnpm sync:dict` 실행 시 사전 맨 마지막에 덮어씁니다.
4. `.github/workflows/sync-and-release.yml`: 매일 `04:00 UTC`에 `pnpm sync:dict`를 실행하고, `public/dict/`에 변경이 있을 때만 자동 커밋한 뒤 `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm zip`을 거쳐 GitHub Release `latest` 태그를 갱신합니다. 수동 실행(`workflow_dispatch`)에서는 `force_release` 옵션으로 사전 변경 없이도 릴리스를 강제 생성할 수 있습니다.

`pnpm audit:coverage` 주요 옵션입니다.

```bash
# 기본 내장 Maxroll 대표 스위트 점검
pnpm audit:coverage

# 팝업의 "현재 페이지 미번역 복사" JSON 파일 점검
pnpm audit:coverage --input missing.json

# 누락 항목을 poe2db.tw 자동완성에서 조회하고 리포트 JSON 저장
pnpm audit:coverage --input missing.json --probe --write-report coverage-report.json

# 목표 커버리지 미만일 때 실패 코드 반환 (CI 게이트용)
pnpm audit:coverage --min-coverage 95
```

`--write-report`가 만드는 JSON 파일에는 `coverageRate`, `missesByMode`, 그리고 `data/custom-overrides.json`에 바로 병합할 수 있는 `suggestedOverrides`가 포함됩니다.

## Windows PC 자동 업데이트 경로 비교

Windows PC에서 확장을 최신 상태로 유지하는 3가지 경로를 지원합니다. 목적에 맞는 경로를 선택하면 됩니다.

| 항목 | 1. 확장 내부 원격 사전 갱신 | 2. Windows Task Scheduler + GitHub Releases | 3. Chrome Web Store 자동 배포 |
|------|-----------------------------|---------------------------------------------|-------------------------------|
| 갱신 대상 | 사전 JSON(`public/dict/*.json`) | 확장 코드 + 사전 전체 | 확장 코드 + 사전 전체 |
| 필요한 도구 | Chrome만 필요 | Windows PowerShell 5.1 이상 (Node, Git 불필요) | Chrome만 필요 |
| 자동화 주체 | 확장 내부 `chrome.alarms` + GitHub raw | `scripts/windows-sync.ps1` + 작업 스케줄러 | GitHub Actions `publish-cws` + Chrome 자동 업데이트 |
| 초기 설정 난이도 | 팝업에 raw URL 입력 | PowerShell 1회 실행 + unpacked 폴더 1회 로드 | Chrome Web Store 개발자 등록 및 OAuth 시크릿 4개 설정 |
| 반영 시점 | 다음 사전 동기화 주기 또는 수동 확인 직후 | 다음 Chrome 재시작 또는 확장 새로고침 | Chrome 스토어 심사 통과 후 백그라운드 자동 적용 |

### 경로 1. 확장 내부 원격 사전 자동 갱신

사전만 매일 최신으로 유지하려면 확장 팝업의 원격 사전 기본 URL에 아래 형식의 주소를 입력합니다.

```text
https://raw.githubusercontent.com/<owner>/maxroll-kr-extensions/main/public/dict
```

### 경로 2. Windows Task Scheduler + GitHub Releases 자동 동기화

Node.js나 Git 없이 Windows PC에서 코드와 사전을 모두 자동 동기화합니다. PowerShell에서 아래 명령을 1회 실행합니다.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows-autoupdate.ps1 -Repo "<owner>/maxroll-kr-extensions"
```

설치 스크립트는 `scripts/windows-sync.ps1`을 `%LOCALAPPDATA%\maxroll-poe2-kr\`에 복사하고 초기 동기화를 수행한 뒤, 로그온 시와 2시간마다 백그라운드로 실행되는 `MaxrollPoe2KrAutoSync` 작업을 등록합니다. 릴리스 에셋에 변경이 없으면 디스크 쓰기 없이 0.5초 이내에 종료되며, 새 릴리스가 있을 때만 임시 폴더에 압축을 푼 뒤 `%LOCALAPPDATA%\maxroll-poe2-kr\extension` 폴더를 원자적으로 교체합니다.

로컬 Git 저장소를 직접 빌드하는 방식을 원하면 `-LocalGitDir` 옵션을 넘깁니다.

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows-autoupdate.ps1 -LocalGitDir "C:\dev\maxroll-kr-extensions"
```

설치 후 Chrome에서 한 번만 확장 폴더를 등록합니다.

1. 주소창에 `chrome://extensions`를 입력합니다.
2. 우측 상단에서 **개발자 모드**를 켭니다.
3. **압축해제된 확장 프로그램 로드**를 누르고 `%LOCALAPPDATA%\maxroll-poe2-kr\extension` 폴더를 선택합니다.

### 경로 3. Chrome Web Store 업로드와 자동 배포

스토어 등록 문구, 권한 사유, 개인정보 공개 항목은 `CHROMEWEBSTORE.md`에 정리되어 있습니다. 최초 1회 Unlisted 또는 Public으로 업로드한 뒤 GitHub 저장소에 아래 변수와 시크릿을 등록하면 `.github/workflows/sync-and-release.yml`의 `publish-cws` 단계가 자동으로 새 버전을 업로드하고 게시합니다.

- Repository Variable: `CWS_EXTENSION_ID`
- Repository Secrets: `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`, `CWS_REFRESH_TOKEN`

## 검증 명령

변경 후 아래 명령으로 타입, 단위 테스트, 실제 사전 통합 테스트, 성능 벤치마크, 커버리지를 검증합니다.

```bash
pnpm typecheck
pnpm test
pnpm test tests/real-dict.test.ts
pnpm bench
pnpm audit:coverage
```
