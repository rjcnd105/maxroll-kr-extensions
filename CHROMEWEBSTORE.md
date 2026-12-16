# Chrome Web Store Listing — Maxroll PoE2 한국어 번역기 (poe2db)

> Last Updated: 2026-12-16

## Store Listing

**Extension Name** [REQUIRED]
Maxroll PoE2 한국어 번역기 (poe2db)

**Short Description** [REQUIRED]
Maxroll.gg Path of Exile 2 가이드의 아이템, 스킬 젬, 패시브 노드, 옵션 툴팁을 poe2db.tw/kr/ 공식 한국어 용어로 즉시 번역합니다.

**Detailed Description** [REQUIRED]
Maxroll.gg의 Path of Exile 2 빌드 가이드와 플래너에 표시되는 영어 아이템, 스킬 젬, 패시브 스킬, 옵션 툴팁을 poe2db.tw/kr/ 기준 한국어 용어로 번역해 줍니다.

주요 기능
아이템 이름, 고유 아이템, 스킬 젬, 보조 젬, 패시브 스킬, 어센던시 노드를 한국어 공식 용어로 표시합니다.
아이템 툴팁과 플래너 스탯의 수치 범위를 유지한 채 옵션을 자연스러운 한국어로 변환합니다.
마우스를 올리면 원문 영어 힌트를 함께 확인할 수 있어 영문 가이드와 인게임 한국어 용어를 대조하기 쉽습니다.
패치로 새 아이템이나 옵션이 추가되면 최신 한국어 사전 업데이트를 자동으로 받아 최신 용어를 유지합니다.
Maxroll Path of Exile 2 페이지에서만 동작하여 다른 웹사이트 탐색 속도에 영향을 주지 않습니다.

사용 방법
1. 확장 프로그램을 설치한 뒤 maxroll.gg/poe2 빌드 가이드 또는 플래너 페이지를 엽니다.
2. 아이템, 스킬 젬, 패시브 노드에 마우스를 올리면 한국어 번역이 즉시 표시됩니다.
3. 브라우저 툴바 아이콘을 눌러 번역을 켜거나 끄고, 원문 힌트 표시와 최신 사전 동기화를 제어할 수 있습니다.

개인정보 및 권한 안내
이 확장 프로그램은 사용자의 검색 기록, 계정 정보, 페이지 본문을 수집하거나 외부 서버로 전송하지 않습니다. 모든 번역은 브라우저 내부에서 처리되며, 사용자가 원격 사전 주소를 설정한 경우에만 최신 한국어 사전 파일을 내려받습니다.

문의 및 피드백
번역 누락 제보와 버그 리포트는 GitHub 저장소 이슈 페이지를 통해 접수해 주세요.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Translates Path of Exile 2 items, gems, passive skill nodes, and modifier tooltips on maxroll.gg/poe2 into Korean using poe2db.tw/kr/ terminology.

**Primary Language** [REQUIRED]
Korean

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `public/icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | `store-assets/screenshot-1-gem-tooltip.png` |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | `store-assets/screenshot-2-item-tooltip.png` |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | `store-assets/screenshot-3-passive-tree.png` |
| Screenshot 4 | 1280×800 or 640×400 | ⬜ Not created | `store-assets/screenshot-4-popup-controls.png` |
| Screenshot 5 | 1280×800 or 640×400 | ⬜ Not created | |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | `store-assets/promo-small-440x280.png` |
| Marquee Promo Tile | 1400×560 | ⬜ Not created | |

### Screenshot Notes
- Screenshot 1 (`1280×800`): Maxroll PoE2 build guide page showing a translated Skill Gem tooltip (`격노의 유령` with translated tags, requirements, and description) next to the guide content.
- Screenshot 2 (`1280×800`): Maxroll PoE2 gear planner showing a translated Rare item tooltip (`사파이어 반지` with item level, quality, resistances, and numeric modifiers intact).
- Screenshot 3 (`1280×800`): Maxroll PoE2 passive skill tree showing translated notable and keystone tooltips with original English hover hint enabled.
- Screenshot 4 (`1280×800`): Extension popup open on a Maxroll PoE2 page showing the enable/disable toggle, original-text hint toggle, dictionary version status, and manual dictionary update button.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores user preferences (translation on/off toggle, original English hover hint toggle, optional remote dictionary URL) and caches downloaded Korean terminology dictionary files locally so pages translate immediately without repeated network requests. |
| `alarms` | permissions | Schedules a periodic daily check for updated Path of Exile 2 Korean terminology files when the user enables automatic remote dictionary updates, so new game patches appear without waiting for a full extension update. |
| `https://raw.githubusercontent.com/*` | host_permissions | Downloads updated read-only Korean Path of Exile 2 terminology dictionary files and their version manifest from the project's public GitHub raw repository when the user opts into or triggers a dictionary update. No user data or page content is ever uploaded. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | Not collected | No |
| Health info | No | No | Not collected | No |
| Financial info | No | No | Not collected | No |
| Authentication info | No | No | Not collected | No |
| Personal communications | No | No | Not collected | No |
| Location | No | No | Not collected | No |
| Web history | No | No | Not collected | No |
| User activity | No | No | Not collected | No |
| Website content | No | No | Not collected | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
`https://github.com/<owner>/maxroll-kr-extensions/blob/main/PRIVACY.md` (Replace `<owner>` and publish a static privacy policy page before store submission confirming zero data collection and local-only translation.)

## Distribution

**Visibility**: Unlisted (switch to Public once store screenshots and privacy policy URL are finalized)
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
`<Publisher Name>`

**Contact Email** [REQUIRED]
`<contact@example.com>`

**Support URL / Email** [RECOMMENDED]
`https://github.com/<owner>/maxroll-kr-extensions/issues`

**Homepage URL** [RECOMMENDED]
`https://github.com/<owner>/maxroll-kr-extensions`

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 0.1.0 | 2026-12-16 | Initial release with poe2db.tw/kr/ Path of Exile 2 Korean terminology dictionary for Maxroll build guides and planners. | Draft |

## Review Notes

### Known Issues / Limitations
- Manifest icons packaged at `16×16`, `48×48`, and `128×128` (`public/icons/icon-{16,48,128}.png`), matching `wxt.config.ts`.
- Content translation runs strictly on `https://maxroll.gg/*` pages and activates only on Path of Exile 2 pages.
- No remote code execution occurs; `https://raw.githubusercontent.com/*` is used solely to fetch static JSON terminology dictionaries validated against their manifest hashes.

### Rejection History
None.
