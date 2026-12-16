import type { ExtensionSettings, TranslatorLifecycle } from '../../src/core/types';
import {
  loadCurrentManifestVersion,
  loadSettings,
  saveSettings,
  type ContentStatusResponse,
  type DictUpdateResult,
  type MissingTextsReport,
} from '../../src/dom/chunk-loader';

interface Elements {
  extVersion: HTMLElement;
  lifecyclePill: HTMLElement;
  toggleEnabled: HTMLInputElement;
  toggleHint: HTMLInputElement;
  statChunks: HTMLElement;
  statNodes: HTMLElement;
  statCache: HTMLElement;
  statTooltipMs: HTMLElement;
  remoteUrlInput: HTMLInputElement;
  btnCheckUpdate: HTMLButtonElement;
  btnResetDict: HTMLButtonElement;
  dictStatus: HTMLElement;
  btnCopyMissing: HTMLButtonElement;
  toast: HTMLElement;
}

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing popup element #${id}`);
  }
  return el as T;
}

function getElements(): Elements {
  return {
    extVersion: requireEl<HTMLElement>('ext-version'),
    lifecyclePill: requireEl<HTMLElement>('lifecycle-pill'),
    toggleEnabled: requireEl<HTMLInputElement>('toggle-enabled'),
    toggleHint: requireEl<HTMLInputElement>('toggle-hint'),
    statChunks: requireEl<HTMLElement>('stat-chunks'),
    statNodes: requireEl<HTMLElement>('stat-nodes'),
    statCache: requireEl<HTMLElement>('stat-cache'),
    statTooltipMs: requireEl<HTMLElement>('stat-tooltip-ms'),
    remoteUrlInput: requireEl<HTMLInputElement>('remote-url-input'),
    btnCheckUpdate: requireEl<HTMLButtonElement>('btn-check-update'),
    btnResetDict: requireEl<HTMLButtonElement>('btn-reset-dict'),
    dictStatus: requireEl<HTMLElement>('dict-status'),
    btnCopyMissing: requireEl<HTMLButtonElement>('btn-copy-missing'),
    toast: requireEl<HTMLElement>('toast'),
  };
}

let toastTimer: number | null = null;

function showToast(
  toastEl: HTMLElement,
  message: string,
  tone: 'info' | 'success' | 'error' = 'info',
): void {
  toastEl.textContent = message;
  toastEl.dataset.tone = tone;
  toastEl.hidden = false;

  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true;
    toastTimer = null;
  }, 2600);
}

function formatTimestamp(ms: number | null): string {
  if (ms === null) return '미확인';
  try {
    return new Intl.DateTimeFormat('ko-KR', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

async function getActiveTabId(): Promise<number | null> {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    return typeof tab?.id === 'number' ? tab.id : null;
  } catch {
    return null;
  }
}

async function sendToActiveTab<T>(message: unknown): Promise<T | null> {
  const tabId = await getActiveTabId();
  if (tabId === null) return null;
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  } catch {
    return null;
  }
}

function renderLifecycle(
  pill: HTMLElement,
  status: ContentStatusResponse | null,
): void {
  if (!status) {
    pill.textContent = 'Maxroll 탭 아님';
    pill.dataset.state = 'inactive';
    return;
  }

  const map: Record<TranslatorLifecycle, { label: string; state: string }> = {
    observing: { label: '활성 (/poe2)', state: 'observing' },
    paused: { label: '일시중지', state: 'paused' },
    dormant: { label: '대기 (비-PoE2)', state: 'dormant' },
  };
  const info = map[status.lifecycle];
  pill.textContent = info.label;
  pill.dataset.state = info.state;
}

function renderStats(
  els: Elements,
  status: ContentStatusResponse | null,
): void {
  if (!status) {
    els.statChunks.textContent = '-';
    els.statNodes.textContent = '-';
    els.statCache.textContent = '-';
    els.statTooltipMs.textContent = '-';
    return;
  }

  const { stats } = status;
  els.statChunks.textContent =
    stats.loadedChunks.length > 0 ? stats.loadedChunks.join(', ') : '없음';
  els.statNodes.textContent = stats.translatedNodes.toLocaleString('ko-KR');
  els.statCache.textContent = stats.cacheSize.toLocaleString('ko-KR');
  els.statTooltipMs.textContent =
    stats.lastTooltipMs > 0 ? `${stats.lastTooltipMs.toFixed(2)} ms` : '-';
}

function renderDictStatus(
  els: Elements,
  settings: ExtensionSettings,
  bundledOrLocalVersion: string | null,
): void {
  const verLabel = settings.remoteDictVersion
    ? `원격 v${settings.remoteDictVersion}`
    : bundledOrLocalVersion
      ? `기본 v${bundledOrLocalVersion}`
      : '기본 사전';
  const checkedLabel = formatTimestamp(settings.lastCheckedAt);
  els.dictStatus.textContent = `사전: ${verLabel} · 마지막 확인: ${checkedLabel}`;
}

async function refreshView(els: Elements): Promise<void> {
  const [settings, manifestVersion, tabStatus] = await Promise.all([
    loadSettings(),
    loadCurrentManifestVersion(),
    sendToActiveTab<ContentStatusResponse>({ type: 'GET_STATUS' }),
  ]);

  els.toggleEnabled.checked = settings.enabled;
  els.toggleHint.checked = settings.showOriginalHint;
  if (document.activeElement !== els.remoteUrlInput) {
    els.remoteUrlInput.value = settings.remoteDictBaseUrl;
  }

  renderLifecycle(els.lifecyclePill, tabStatus);
  renderStats(els, tabStatus);
  renderDictStatus(els, settings, tabStatus?.manifestVersion ?? manifestVersion);
}

async function init(): Promise<void> {
  const els = getElements();
  const manifest = chrome.runtime.getManifest();
  els.extVersion.textContent = `v${manifest.version}`;

  await refreshView(els);

  els.toggleEnabled.addEventListener('change', () => {
    void (async () => {
      const enabled = els.toggleEnabled.checked;
      await saveSettings({ enabled });
      await sendToActiveTab({ type: 'SET_ENABLED', enabled });
      await refreshView(els);
    })();
  });

  els.toggleHint.addEventListener('change', () => {
    void (async () => {
      const showOriginalHint = els.toggleHint.checked;
      await saveSettings({ showOriginalHint });
      await sendToActiveTab({
        type: 'SET_SETTINGS',
        patch: { showOriginalHint },
      });
      await refreshView(els);
    })();
  });

  els.remoteUrlInput.addEventListener('change', () => {
    void (async () => {
      const remoteDictBaseUrl = els.remoteUrlInput.value.trim();
      await saveSettings({ remoteDictBaseUrl });
    })();
  });

  els.btnCheckUpdate.addEventListener('click', () => {
    void (async () => {
      els.btnCheckUpdate.disabled = true;
      els.btnResetDict.disabled = true;
      try {
        const remoteDictBaseUrl = els.remoteUrlInput.value.trim();
        await saveSettings({ remoteDictBaseUrl });

        const result = (await chrome.runtime.sendMessage({
          type: 'CHECK_DICT_UPDATE',
        })) as DictUpdateResult | undefined;

        if (!result) {
          showToast(els.toast, '백그라운드 응답을 받지 못했습니다.', 'error');
        } else if (!result.ok) {
          showToast(els.toast, result.error ?? '업데이트 확인 실패', 'error');
        } else if (result.reason === 'no-url') {
          showToast(els.toast, 'GitHub Raw URL을 먼저 입력하세요.', 'info');
        } else if (result.updated) {
          showToast(
            els.toast,
            `사전 업데이트 완료 (${result.updatedChunks.join(', ')})`,
            'success',
          );
        } else {
          showToast(els.toast, '이미 최신 사전입니다.', 'success');
        }
      } catch (error) {
        showToast(
          els.toast,
          error instanceof Error ? error.message : '업데이트 오류',
          'error',
        );
      } finally {
        els.btnCheckUpdate.disabled = false;
        els.btnResetDict.disabled = false;
        await refreshView(els);
      }
    })();
  });

  els.btnResetDict.addEventListener('click', () => {
    void (async () => {
      els.btnCheckUpdate.disabled = true;
      els.btnResetDict.disabled = true;
      try {
        const result = (await chrome.runtime.sendMessage({
          type: 'CLEAR_REMOTE_DICT',
        })) as { ok?: boolean; error?: string } | undefined;

        if (result?.ok) {
          showToast(els.toast, '기본 내장 사전으로 초기화했습니다.', 'success');
        } else {
          showToast(els.toast, result?.error ?? '초기화 실패', 'error');
        }
      } catch (error) {
        showToast(
          els.toast,
          error instanceof Error ? error.message : '초기화 오류',
          'error',
        );
      } finally {
        els.btnCheckUpdate.disabled = false;
        els.btnResetDict.disabled = false;
        await refreshView(els);
      }
    })();
  });

  els.btnCopyMissing.addEventListener('click', () => {
    void (async () => {
      els.btnCopyMissing.disabled = true;
      try {
        const res = await sendToActiveTab<{
          ok: boolean;
          report?: MissingTextsReport;
          error?: string;
        }>({ type: 'COLLECT_MISSING' });

        if (!res || !res.ok || !res.report) {
          showToast(
            els.toast,
            'maxroll.gg/poe2 탭에서 실행해 주세요.',
            'error',
          );
          return;
        }

        const { names, mods, descriptions } = res.report;
        const total = names.length + mods.length + descriptions.length;
        const json = JSON.stringify(res.report, null, 2);
        await navigator.clipboard.writeText(json);

        if (total === 0) {
          showToast(
            els.toast,
            '미번역 항목 없음 (빈 JSON 복사됨)',
            'success',
          );
        } else {
          showToast(
            els.toast,
            `미번역 ${total}건 복사 완료 (이름 ${names.length} · 모드 ${mods.length} · 설명 ${descriptions.length})`,
            'success',
          );
        }
      } catch (error) {
        showToast(
          els.toast,
          error instanceof Error ? error.message : '클립보드 복사 실패',
          'error',
        );
      } finally {
        els.btnCopyMissing.disabled = false;
      }
    })();
  });
}

void init();
