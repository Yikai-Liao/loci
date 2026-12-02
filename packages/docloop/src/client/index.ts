type FeedbackStance = 'agree' | 'push-back' | 'need-proof';

interface FeedbackThread {
  id: string;
  ts: string;
  doc: string;
  anchor: string;
  kind: 'comment' | 'answer';
  choice?: string;
  stance?: FeedbackStance;
  text: string;
  quote?: string;
  author: 'reviewer' | 'agent';
  status: 'open' | 'resolved';
  orphaned: boolean;
  stale?: boolean;
  resolution?: {
    id: string;
    ts: string;
    text: string;
    author: 'reviewer' | 'agent';
  };
}

interface PageData {
  docId: string | null;
  status: string;
  mode: 'dev' | 'static' | 'production';
  locale: string;
  baseUrl?: string;
  dashboardRoute: string;
  anchors: string[];
  threads: FeedbackThread[];
}

function feedbackEndpoint(baseUrl?: string): string {
  const b = (baseUrl ?? '/').replace(/\/+$/, '');
  return `${b}/__docloop/feedback`;
}

function formatThreadBodyText(t: FeedbackThread): string {
  if (!t.choice) return t.text;
  const trimmed = (t.text ?? '').trim();
  if (!trimmed || trimmed === t.choice || trimmed === `选择：${t.choice}`) {
    return `[${t.choice}]`;
  }
  return `[${t.choice}] ${trimmed}`;
}

const RECOMMENDED_RE = /^\((?:推荐|recommended)\)\s*/i;

function readInitialPageData(): PageData | null {
  const el = document.getElementById('docloop-page-data');
  if (!el?.textContent) return null;
  try {
    return JSON.parse(el.textContent) as PageData;
  } catch {
    return null;
  }
}

function isEnLocale(locale: string | undefined): boolean {
  return (locale ?? document.documentElement.lang ?? '').toLowerCase().startsWith('en');
}

function formatStanceLabel(stance: FeedbackStance | undefined, isEn: boolean): string {
  if (!stance) return '';
  if (isEn) {
    switch (stance) {
      case 'agree':
        return 'Agree';
      case 'push-back':
        return 'Push back';
      case 'need-proof':
        return 'Need proof';
    }
  }
  switch (stance) {
    case 'agree':
      return '同意';
    case 'push-back':
      return '反对';
    case 'need-proof':
      return '要证据';
  }
}

function buildLabels(isEn: boolean) {
  return isEn
    ? {
        commentBtn: '✎ Note',
        commentsCount: (n: number) => `${n} note${n > 1 ? 's' : ''}`,
        quoteLabel: 'Quoted text',
        placeholder: 'Jot your review note, concern, or suggestion (optional if stance selected)…',
        submitComment: 'Submit Feedback',
        copyMd: 'Copy as Markdown',
        copied: 'Copied',
        copyFailed: 'Clipboard unavailable — copy manually below:',
        cancel: 'Cancel',
        submitAnswer: 'Submit Decision',
        recommended: '★ Recommended',
        askPlaceholder: 'Jot down your rationale on the scratchpad…',
        chooseFirst: 'Select an option first.',
        enterComment: 'Please pick a stance or write feedback text first.',
        stances: [
          { value: 'agree' as const, label: 'Agree' },
          { value: 'push-back' as const, label: 'Push back' },
          { value: 'need-proof' as const, label: 'Need proof' },
        ],
        openBadge: 'Open',
        resolvedBadge: '✓ Resolved',
        orphanBadge: 'Orphaned anchor',
        staleBadge: 'Section edited',
        resolvedBy: 'Resolved',
        panelTitle: 'Page Notes',
        panelBtn: (pending: number) => (pending > 0 ? `✎ Notes (${pending})` : '✎ Notes'),
        filterPending: 'Pending',
        filterAll: 'All',
        copyAllForAgent: 'Copy All Pending Feedback for Agent',
        noThreads: 'No feedback items yet.',
        staticHint: 'Static preview mode: copy Markdown to paste into PR / Agent chat.',
        askCopyHint: 'Paste into PR comment or Agent chat',
        sourceToggle: 'Source',
        expandEmbed: '⛶ Fullscreen',
      }
    : {
        commentBtn: '✎ 贴便利贴',
        commentsCount: (n: number) => `${n} 条反馈`,
        quoteLabel: '引用原文',
        placeholder: '在便利贴写下你的评审意见、担忧或修改建议（若已选立场可留空）…',
        submitComment: '提交批注',
        copyMd: '复制为 Markdown',
        copied: '已复制',
        copyFailed: '剪贴板写入被拦截，请手动全选复制以下内容：',
        cancel: '取消',
        submitAnswer: '提交拍板',
        recommended: '★ 推荐',
        askPlaceholder: '在草稿本写下你的想法（可选）…',
        chooseFirst: '请先选择一个方案。',
        enterComment: '请至少选择一个快捷立场或填写批注内容。',
        stances: [
          { value: 'agree' as const, label: '同意' },
          { value: 'push-back' as const, label: '反对' },
          { value: 'need-proof' as const, label: '要证据' },
        ],
        openBadge: '📌 待处理',
        resolvedBadge: '✓ 已核销',
        orphanBadge: '锚点已漂移',
        staleBadge: '内容已改动',
        resolvedBy: '已处理',
        panelTitle: '本页便利贴清单',
        panelBtn: (pending: number) => (pending > 0 ? `✎ 便利贴 (${pending})` : '✎ 评审便利贴'),
        filterPending: '仅看待处理',
        filterAll: '全部',
        copyAllForAgent: '复制全部待处理反馈给 Agent',
        noThreads: '当前页面暂无反馈记录。',
        staticHint: '静态预览模式：可复制为 Markdown 后粘贴至 PR 评论或 Agent 对话。',
        askCopyHint: '复制后粘贴至 PR 评论或 Agent 对话',
        sourceToggle: '源码',
        expandEmbed: '⛶ 全屏',
      };
}

class FeedbackStore {
  pageData: PageData;
  threads: FeedbackThread[];
  listeners = new Set<() => void>();

  constructor(initial: PageData) {
    this.pageData = initial;
    this.threads = [...(initial.threads ?? [])];
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify(): void {
    for (const fn of this.listeners) fn();
  }

  setThreads(next: FeedbackThread[]): void {
    this.threads = next;
    this.notify();
  }

  async refresh(): Promise<void> {
    if (this.pageData.mode !== 'dev' || !this.pageData.docId) return;
    try {
      const endpoint = feedbackEndpoint(this.pageData.baseUrl);
      const res = await fetch(
        `${endpoint}?doc=${encodeURIComponent(this.pageData.docId)}`,
      );
      if (!res.ok) return;
      const body = (await res.json()) as { threads?: FeedbackThread[] };
      if (Array.isArray(body.threads)) {
        this.setThreads(body.threads);
      }
    } catch {
      // ignore transient dev fetch failure
    }
  }

  async submit(payload: {
    anchor: string;
    kind: 'comment' | 'answer';
    choice?: string;
    stance?: FeedbackStance;
    text: string;
    quote?: string;
  }): Promise<boolean> {
    if (this.pageData.mode !== 'dev' || !this.pageData.docId) return false;
    const res = await fetch(feedbackEndpoint(this.pageData.baseUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        doc: this.pageData.docId,
        ...payload,
      }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `HTTP ${res.status}`);
    }
    const body = (await res.json()) as { folded?: { threads?: FeedbackThread[] } };
    if (Array.isArray(body.folded?.threads)) {
      this.setThreads(body.folded!.threads);
    } else {
      await this.refresh();
    }
    return true;
  }
}

let activeStore: FeedbackStore | null = null;

function formatAnchorUrl(anchor: string): string {
  const url = new URL(window.location.href);
  url.hash = anchor ? `#${anchor}` : '';
  return url.toString();
}

function formatSingleMarkdown(opts: {
  docId: string | null;
  anchor: string;
  quote?: string;
  choice?: string;
  stance?: FeedbackStance;
  text: string;
}): string {
  const parts: string[] = [];
  const label = opts.docId ? `${opts.docId}#${opts.anchor}` : `#${opts.anchor}`;
  parts.push(`### Feedback @ [${label}](${formatAnchorUrl(opts.anchor)})`);
  if (opts.quote) parts.push(`> ${opts.quote.replace(/\n/g, '\n> ')}`);
  if (opts.choice) parts.push(`- **Choice**: ${opts.choice}`);
  if (opts.stance) parts.push(`- **Stance**: ${formatStanceLabel(opts.stance, false)} (${opts.stance})`);
  if (opts.text) parts.push(`- **Note**: ${opts.text}`);
  return parts.join('\n');
}

function formatAllPendingMarkdown(docId: string | null, threads: FeedbackThread[]): string {
  const pending = threads.filter((t) => t.status === 'open');
  if (pending.length === 0) return '';
  const header = `# 待处理文档反馈 · \`${docId ?? document.title}\`\n\n页面：${window.location.href}\n`;
  const items = pending.map((t, idx) => {
    const lines: string[] = [];
    const orphanFlag = t.orphaned ? ' [ORPHANED 锚点已失效]' : '';
    const stanceTag = t.stance ? ` [${formatStanceLabel(t.stance, false)}]` : '';
    lines.push(`${idx + 1}. **\`${t.id}\`** (${t.kind}${stanceTag}) @ \`#${t.anchor}\`${orphanFlag}`);
    if (t.choice) lines.push(`   - 选择：${t.choice}`);
    if (t.stance) lines.push(`   - 立场：${formatStanceLabel(t.stance, false)} (${t.stance})`);
    if (t.quote) lines.push(`   - 引用：> ${t.quote}`);
    if (t.text) lines.push(`   - 反馈：${t.text}`);
    return lines.join('\n');
  });
  return `${header}\n${items.join('\n\n')}\n`;
}

async function copyText(text: string, button: HTMLButtonElement, copiedLabel: string): Promise<void> {
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {
    copied = false;
  }

  if (!copied) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    try {
      ta.focus();
      ta.select();
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    } finally {
      ta.remove();
    }
  }

  const host = button.parentElement ?? button;
  const inDrawerFoot = host.classList.contains('docloop-panel-drawer__foot');
  const scope = inDrawerFoot ? host : host.parentElement;
  const existingFallback = scope?.querySelector('.docloop-copy-fallback');

  if (copied) {
    existingFallback?.remove();
    const orig = button.textContent ?? '';
    button.textContent = copiedLabel;
    setTimeout(() => {
      button.textContent = orig;
    }, 1500);
    return;
  }

  const labels = buildLabels(isEnLocale(activeStore?.pageData.locale));
  const fallback =
    existingFallback ??
    (() => {
      const wrap = document.createElement('div');
      wrap.className = 'docloop-copy-fallback';
      const hint = document.createElement('div');
      hint.className = 'docloop-copy-fallback__hint';
      hint.textContent = labels.copyFailed;
      const box = document.createElement('textarea');
      box.className = 'docloop-copy-fallback__box';
      box.readOnly = true;
      box.rows = 5;
      box.addEventListener('focus', () => box.select());
      wrap.append(hint, box);
      if (inDrawerFoot) {
        button.insertAdjacentElement('afterend', wrap);
      } else {
        host.insertAdjacentElement('afterend', wrap);
      }
      return wrap;
    })();

  const box = fallback.querySelector<HTMLTextAreaElement>('.docloop-copy-fallback__box');
  if (box) {
    box.value = text;
    box.focus();
    box.select();
  }
}

function renderThreadNodes(
  container: HTMLElement,
  threads: FeedbackThread[],
  labels: ReturnType<typeof buildLabels>,
): void {
  container.replaceChildren();
  if (threads.length === 0) {
    container.hidden = true;
    return;
  }
  container.hidden = false;

  for (const t of threads) {
    const item = document.createElement('div');
    item.className = `docloop-thread ${t.status === 'resolved' ? 'docloop-thread--resolved' : ''}`;
    item.dataset.feedbackId = t.id;
    item.dataset.status = t.status;

    const meta = document.createElement('div');
    meta.className = 'docloop-thread__meta';

    const statusBadge = document.createElement('span');
    statusBadge.className = `docloop-thread__badge docloop-thread__badge--${t.status}`;
    statusBadge.textContent = t.status === 'resolved' ? labels.resolvedBadge : labels.openBadge;
    meta.appendChild(statusBadge);

    if (t.orphaned) {
      const orphanBadge = document.createElement('span');
      orphanBadge.className = 'docloop-thread__badge docloop-thread__badge--orphan';
      orphanBadge.textContent = labels.orphanBadge;
      meta.appendChild(orphanBadge);
    }

    if (t.stale) {
      const staleBadge = document.createElement('span');
      staleBadge.className = 'docloop-thread__badge docloop-thread__badge--stale';
      staleBadge.textContent = labels.staleBadge;
      meta.appendChild(staleBadge);
    }

    if (t.stance) {
      const stanceBadge = document.createElement('span');
      stanceBadge.className = `docloop-thread__badge docloop-thread__stance docloop-thread__stance--${t.stance}`;
      stanceBadge.textContent = formatStanceLabel(t.stance, isEnLocale(activeStore?.pageData.locale));
      meta.appendChild(stanceBadge);
    }

    const idSpan = document.createElement('span');
    idSpan.textContent = `${t.author} · ${t.id}`;
    meta.appendChild(idSpan);
    item.appendChild(meta);

    if (t.quote) {
      const q = document.createElement('blockquote');
      q.className = 'docloop-thread__quote';
      q.textContent = t.quote;
      item.appendChild(q);
    }

    const p = document.createElement('p');
    p.className = 'docloop-thread__text';
    p.textContent = formatThreadBodyText(t);
    item.appendChild(p);

    if (t.resolution) {
      const resDiv = document.createElement('p');
      resDiv.className = 'docloop-thread__resolution';
      resDiv.textContent = `${labels.resolvedBy} (${t.resolution.author}): ${t.resolution.text}`;
      item.appendChild(resDiv);
    }

    container.appendChild(item);
  }
}

class DocloopAskElement extends HTMLElement {
  private initialized = false;
  private unsubscribe?: () => void;
  private threadsEl?: HTMLElement;

  connectedCallback(): void {
    if (this.initialized) return;
    this.initialized = true;

    const store = activeStore;
    const isEn = isEnLocale(store?.pageData.locale);
    const labels = buildLabels(isEn);
    const askId = this.dataset.askId || this.id || 'ask';
    const body = this.querySelector('.docloop-ask__body');
    if (!body) return;

    const list = body.querySelector('ul');
    const options: Array<{ value: string; html: string; recommended: boolean }> = [];
    if (list) {
      for (const li of Array.from(list.querySelectorAll(':scope > li'))) {
        const rawText = (li.textContent ?? '').trim();
        const recommended = RECOMMENDED_RE.test(rawText);
        const cleanValue = recommended ? rawText.replace(RECOMMENDED_RE, '').trim() : rawText;
        const cleanHtml = recommended
          ? li.innerHTML.replace(/^\s*\((?:推荐|recommended)\)\s*/i, '')
          : li.innerHTML;
        options.push({
          value: cleanValue,
          html: cleanHtml,
          recommended,
        });
      }
      list.remove();
    }

    const controlsWrap = document.createElement('div');
    controlsWrap.className = 'docloop-ask__controls';

    const radioGroup = document.createElement('div');
    radioGroup.className = 'docloop-ask__options';
    radioGroup.setAttribute('role', 'radiogroup');

    const groupName = `docloop-ask-${askId}`;
    options.forEach((opt, idx) => {
      const labelEl = document.createElement('label');
      labelEl.className = 'docloop-ask__option';

      const input = document.createElement('input');
      input.type = 'radio';
      input.name = groupName;
      input.value = opt.value;
      if (opt.recommended && idx === 0) input.checked = true;

      const textSpan = document.createElement('span');
      textSpan.className = 'docloop-ask__option-content';
      textSpan.innerHTML = opt.html;
      if (opt.recommended) {
        const rec = document.createElement('span');
        rec.className = 'docloop-ask__rec';
        rec.textContent = labels.recommended;
        textSpan.appendChild(rec);
      }

      labelEl.append(input, textSpan);
      radioGroup.appendChild(labelEl);
    });

    const note = document.createElement('textarea');
    note.className = 'docloop-ask__note';
    note.placeholder = labels.askPlaceholder;

    const actions = document.createElement('div');
    actions.className = 'docloop-ask__actions';

    const statusMsg = document.createElement('span');
    statusMsg.className = 'docloop-ask__status';

    if (store?.pageData.mode === 'dev' && store.pageData.docId) {
      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'docloop-btn docloop-btn--primary';
      submitBtn.textContent = labels.submitAnswer;
      submitBtn.addEventListener('click', async () => {
        const selected = radioGroup.querySelector<HTMLInputElement>('input[type="radio"]:checked');
        if (!selected) {
          statusMsg.textContent = labels.chooseFirst;
          return;
        }
        submitBtn.disabled = true;
        try {
          await store.submit({
            anchor: askId,
            kind: 'answer',
            choice: selected.value,
            text: note.value.trim(),
          });
          note.value = '';
          statusMsg.textContent = '';
        } catch (err) {
          statusMsg.textContent = err instanceof Error ? err.message : String(err);
        } finally {
          submitBtn.disabled = false;
        }
      });
      actions.appendChild(submitBtn);
    }

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className =
      store?.pageData.mode === 'dev' ? 'docloop-btn' : 'docloop-btn docloop-btn--primary';
    copyBtn.textContent = labels.copyMd;
    copyBtn.addEventListener('click', () => {
      const selected = radioGroup.querySelector<HTMLInputElement>('input[type="radio"]:checked');
      const md = formatSingleMarkdown({
        docId: store?.pageData.docId ?? null,
        anchor: askId,
        choice: selected?.value,
        text: note.value.trim(),
      });
      void copyText(md, copyBtn, labels.copied);
    });
    actions.append(copyBtn);
    if (store?.pageData.mode !== 'dev') {
      const hintSpan = document.createElement('span');
      hintSpan.className = 'docloop-ask__hint';
      hintSpan.textContent = labels.askCopyHint;
      actions.appendChild(hintSpan);
    }
    actions.append(statusMsg);

    const threadsEl = document.createElement('div');
    threadsEl.className = 'docloop-threads';
    this.threadsEl = threadsEl;

    controlsWrap.append(radioGroup, note, actions, threadsEl);
    body.appendChild(controlsWrap);

    if (store) {
      const sync = () => {
        if (!this.threadsEl) return;
        const matching = store.threads.filter((t) => t.anchor === askId);
        renderThreadNodes(this.threadsEl, matching, labels);
      };
      sync();
      this.unsubscribe = store.subscribe(sync);
    }
  }

  disconnectedCallback(): void {
    this.unsubscribe?.();
  }
}

class DocloopEmbedElement extends HTMLElement {
  private observer?: MutationObserver;
  private onWindowMessage?: (ev: MessageEvent) => void;

  connectedCallback(): void {
    const iframe = this.querySelector<HTMLIFrameElement>('iframe.docloop-embed__frame');
    const bar = this.querySelector('.docloop-embed__bar');
    if (!iframe) return;

    const currentTheme = (): 'light' | 'dark' => {
      const explicit = document.documentElement.dataset.theme;
      if (explicit === 'dark' || explicit === 'light') return explicit;
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    };

    const postTheme = () => {
      try {
        iframe.contentWindow?.postMessage({ type: 'docloop:theme', theme: currentTheme() }, '*');
      } catch {
        // ignore disconnected iframe
      }
    };

    this.onWindowMessage = (ev: MessageEvent) => {
      if (ev.source !== iframe.contentWindow) return;
      const data = ev.data as { type?: unknown; height?: unknown } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'docloop:ready') {
        postTheme();
        return;
      }
      if (data.type === 'docloop:resize') {
        const rawH = Number(data.height);
        if (!Number.isFinite(rawH) || rawH <= 0) return;
        const minH = Number(this.dataset.height || 0);
        const targetH = Math.min(2400, Math.max(minH, Math.ceil(rawH)));
        if (iframe.height !== String(targetH)) {
          iframe.style.height = `${targetH}px`;
          iframe.height = String(targetH);
        }
      }
    };

    window.addEventListener('message', this.onWindowMessage);
    iframe.addEventListener('load', postTheme);
    // Sync immediately in case the iframe finished loading before the custom element upgraded.
    postTheme();
    this.observer = new MutationObserver(postTheme);
    this.observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    if (bar && !bar.querySelector('.docloop-embed__expand')) {
      bar.querySelector('.docloop-embed__open')?.remove();
      const labels = buildLabels(isEnLocale(activeStore?.pageData.locale));
      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'docloop-btn docloop-embed__expand';
      expandBtn.textContent = labels.expandEmbed;
      expandBtn.addEventListener('click', () => {
        if (document.fullscreenElement === this) {
          void document.exitFullscreen();
        } else {
          void this.requestFullscreen?.();
        }
      });
      bar.appendChild(expandBtn);
    }
  }

  disconnectedCallback(): void {
    this.observer?.disconnect();
    if (this.onWindowMessage) {
      window.removeEventListener('message', this.onWindowMessage);
    }
  }
}

let mermaidSeq = 0;

class DocloopMermaidElement extends HTMLElement {
  private observer?: MutationObserver;
  private mqNarrow?: MediaQueryList;
  private onMediaChange?: () => void;
  private renderedTheme = '';
  private renderedNarrow: boolean | null = null;

  private resolveTheme(): 'light' | 'dark' {
    const explicit = document.documentElement.dataset.theme;
    if (explicit === 'dark' || explicit === 'light') return explicit;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  connectedCallback(): void {
    this.mqNarrow = window.matchMedia?.('(max-width: 639px)');
    this.onMediaChange = () => {
      const narrow = Boolean(this.mqNarrow?.matches);
      if (narrow !== this.renderedNarrow) {
        void this.renderDiagram();
      }
    };
    this.mqNarrow?.addEventListener('change', this.onMediaChange);

    void this.renderDiagram();
    this.observer = new MutationObserver(() => {
      const currentTheme = this.resolveTheme();
      if (currentTheme !== this.renderedTheme) {
        void this.renderDiagram();
      }
    });
    this.observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }

  disconnectedCallback(): void {
    this.observer?.disconnect();
    if (this.mqNarrow && this.onMediaChange) {
      this.mqNarrow.removeEventListener('change', this.onMediaChange);
    }
  }

  async renderDiagram(): Promise<void> {
    const stage = this.querySelector<HTMLElement>('.docloop-mermaid__stage');
    const sourceEl = this.querySelector<HTMLElement>('.docloop-mermaid__source');
    if (!stage || !sourceEl) return;
    const rawCode = (sourceEl.textContent ?? '').trim();
    if (!rawCode) return;

    const isNarrow = Boolean(this.mqNarrow?.matches);
    const code = isNarrow
      ? rawCode.replace(/^(\s*(?:flowchart|graph)\s+)LR\b/m, '$1TD')
      : rawCode;

    const theme = this.resolveTheme();
    const isDark = theme === 'dark';
    this.renderedTheme = theme;
    this.renderedNarrow = isNarrow;

    const styles = getComputedStyle(document.documentElement);
    const tok = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
    const paper = tok('--dl-paper', isDark ? '#1f2428' : '#fcfbf7');
    const ink = tok('--dl-ink', isDark ? '#e7e5e0' : '#1f2937');
    const inkSoft = tok('--dl-ink-soft', isDark ? '#b6bdc6' : '#4b5563');
    const penBlue = tok('--dl-pen-blue', isDark ? '#60a5fa' : '#2563eb');
    const stickyYellow = tok('--dl-sticky-yellow', isDark ? '#252b31' : '#fef9c3');
    const stickyMint = tok('--dl-sticky-mint', isDark ? '#252b31' : '#dcfce7');
    const handFont = tok('--dl-font-hand', "'LXGW WenKai Screen', 'Kaiti SC', sans-serif");
    const rawLook = tok('--dl-mermaid-look', 'handDrawn');
    const look = rawLook === 'classic' ? 'classic' : 'handDrawn';
    const arrowStroke = isDark ? '#cbd5e1' : ink;

    try {
      const { default: mermaid } = await import('mermaid');
      mermaid.initialize({
        startOnLoad: false,
        look,
        handDrawnSeed: 42,
        theme: 'base',
        themeVariables: {
          fontFamily: handFont,
          background: paper,
          primaryColor: isDark ? '#262c32' : '#ffffff',
          primaryTextColor: ink,
          primaryBorderColor: penBlue,
          secondaryColor: stickyYellow,
          secondaryTextColor: ink,
          secondaryBorderColor: inkSoft,
          tertiaryColor: stickyMint,
          tertiaryTextColor: ink,
          lineColor: arrowStroke,
          textColor: ink,
          mainBkg: isDark ? '#262c32' : '#ffffff',
          nodeBorder: penBlue,
          clusterBkg: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(254, 249, 195, 0.35)',
          clusterBorder: inkSoft,
          edgeLabelBackground: paper,
        },
        securityLevel: 'strict',
      });
      const id = `docloop-mermaid-${++mermaidSeq}`;
      const { svg } = await mermaid.render(id, code);
      stage.innerHTML = svg;
      this.dataset.rendered = 'true';

      if (!this.querySelector('.docloop-mermaid__toolbar')) {
        const labels = buildLabels(isEnLocale(activeStore?.pageData.locale));
        const toolbar = document.createElement('div');
        toolbar.className = 'docloop-mermaid__toolbar';
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'docloop-mermaid__toggle';
        toggle.textContent = labels.sourceToggle;
        toggle.addEventListener('click', () => {
          const showing = sourceEl.style.display === 'block';
          sourceEl.style.display = showing ? '' : 'block';
        });
        toolbar.appendChild(toggle);
        this.prepend(toolbar);
      }
    } catch {
      this.dataset.rendered = 'false';
    }
  }
}

function getMarkdownSelectionQuote(): string {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return '';
  const text = sel.toString().trim();
  if (!text) return '';
  const anchorNode = sel.anchorNode;
  if (!anchorNode) return '';
  const el = anchorNode instanceof Element ? anchorNode : anchorNode.parentElement;
  if (!el?.closest('.sl-markdown-content')) return '';
  return text.slice(0, 400);
}

function getHeadingDepth(el: Element): number | null {
  if (/^H[1-6]$/.test(el.tagName)) return Number(el.tagName.slice(1));
  if (el.classList.contains('sl-heading-wrapper')) {
    const h = el.querySelector('h1, h2, h3, h4, h5, h6');
    if (h) return Number(h.tagName.slice(1));
  }
  return null;
}

function findHeadingSectionEnd(wrapper: Element, depth: number): Element {
  let last: Element = wrapper;
  let cur = wrapper.nextElementSibling;
  while (cur) {
    if (cur.classList.contains('pagination-links') || cur.tagName === 'FOOTER') {
      break;
    }
    if (cur.classList.contains('docloop-threads')) {
      cur = cur.nextElementSibling;
      continue;
    }
    const nextDepth = getHeadingDepth(cur);
    if (nextDepth !== null && nextDepth <= depth) {
      break;
    }
    last = cur;
    cur = cur.nextElementSibling;
  }
  return last;
}

function attachAnchorCommentControls(store: FeedbackStore): void {
  const labels = buildLabels(isEnLocale(store.pageData.locale));
  const contentRoot = document.querySelector('.sl-markdown-content');
  if (!contentRoot || !store.pageData.docId) return;

  const anchorTargets: Array<{
    anchor: string;
    buttonHost: Element;
    marginMountAfter: Element;
    inlineMountAfter: Element;
  }> = [];

  for (const heading of Array.from(contentRoot.querySelectorAll<HTMLElement>('h2[id], h3[id]'))) {
    const wrapper = heading.closest('.sl-heading-wrapper') ?? heading;
    const depth = Number(heading.tagName.slice(1)) || 2;
    anchorTargets.push({
      anchor: heading.id,
      buttonHost: wrapper,
      marginMountAfter: wrapper,
      inlineMountAfter: findHeadingSectionEnd(wrapper, depth),
    });
  }

  for (const dec of Array.from(
    contentRoot.querySelectorAll<HTMLElement>('[data-docloop="decision"][id]'),
  )) {
    const head = dec.querySelector('.docloop-decision__head') ?? dec;
    const bodyMount = dec.querySelector('.docloop-decision__body') ?? dec;
    anchorTargets.push({
      anchor: dec.id,
      buttonHost: head,
      marginMountAfter: dec.parentElement === contentRoot ? dec : bodyMount,
      inlineMountAfter: dec.parentElement === contentRoot ? dec : bodyMount,
    });
  }

  const mqMobileNotes = window.matchMedia('(max-width: 77.999rem)');
  const placeContainers: Array<() => void> = [];

  for (const target of anchorTargets) {
    if (target.buttonHost.querySelector(`.docloop-anchor-trigger[data-anchor="${CSS.escape(target.anchor)}"]`)) {
      continue;
    }

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'docloop-anchor-trigger';
    trigger.dataset.anchor = target.anchor;
    trigger.textContent = labels.commentBtn;
    target.buttonHost.appendChild(trigger);

    const threadsContainer = document.createElement('div');
    threadsContainer.className = 'docloop-threads';
    threadsContainer.dataset.anchorThreads = target.anchor;

    const place = () => {
      const mountTarget = mqMobileNotes.matches ? target.inlineMountAfter : target.marginMountAfter;
      if (mountTarget.nextElementSibling !== threadsContainer) {
        mountTarget.insertAdjacentElement('afterend', threadsContainer);
      }
    };
    place();
    placeContainers.push(place);

    let composer: HTMLElement | null = null;

    const closeComposer = () => {
      composer?.remove();
      composer = null;
    };

    trigger.addEventListener('click', () => {
      if (composer) {
        closeComposer();
        return;
      }
      const quote = getMarkdownSelectionQuote();
      composer = document.createElement('div');
      composer.className = 'docloop-composer';
      composer.dataset.composerAnchor = target.anchor;

      if (quote) {
        const qEl = document.createElement('div');
        qEl.className = 'docloop-composer__quote';
        qEl.textContent = `${labels.quoteLabel}：${quote}`;
        composer.appendChild(qEl);
      }

      const stanceBar = document.createElement('div');
      stanceBar.className = 'docloop-stance-bar';
      let selectedStance: FeedbackStance | undefined;
      const stanceButtons: HTMLButtonElement[] = [];

      for (const st of labels.stances) {
        const sBtn = document.createElement('button');
        sBtn.type = 'button';
        sBtn.className = `docloop-stance-btn docloop-stance-btn--${st.value}`;
        sBtn.dataset.stance = st.value;
        sBtn.setAttribute('aria-pressed', 'false');
        sBtn.textContent = st.label;
        sBtn.addEventListener('click', () => {
          selectedStance = selectedStance === st.value ? undefined : st.value;
          for (const b of stanceButtons) {
            b.setAttribute('aria-pressed', String(b.dataset.stance === selectedStance));
          }
        });
        stanceButtons.push(sBtn);
        stanceBar.appendChild(sBtn);
      }
      composer.appendChild(stanceBar);

      const ta = document.createElement('textarea');
      ta.placeholder = labels.placeholder;
      composer.appendChild(ta);

      const actions = document.createElement('div');
      actions.className = 'docloop-composer__actions';

      const statusSpan = document.createElement('span');

      if (store.pageData.mode === 'dev') {
        const submitBtn = document.createElement('button');
        submitBtn.type = 'button';
        submitBtn.className = 'docloop-btn docloop-btn--primary';
        submitBtn.textContent = labels.submitComment;
        submitBtn.addEventListener('click', async () => {
          const text = ta.value.trim();
          if (!text && !selectedStance) {
            statusSpan.textContent = labels.enterComment;
            return;
          }
          submitBtn.disabled = true;
          try {
            await store.submit({
              anchor: target.anchor,
              kind: 'comment',
              stance: selectedStance,
              text,
              quote: quote || undefined,
            });
            closeComposer();
          } catch (err) {
            statusSpan.textContent = err instanceof Error ? err.message : String(err);
            submitBtn.disabled = false;
          }
        });
        actions.appendChild(submitBtn);
      }

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'docloop-btn';
      copyBtn.textContent = labels.copyMd;
      copyBtn.addEventListener('click', () => {
        const md = formatSingleMarkdown({
          docId: store.pageData.docId,
          anchor: target.anchor,
          quote: quote || undefined,
          stance: selectedStance,
          text: ta.value.trim(),
        });
        void copyText(md, copyBtn, labels.copied);
      });

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'docloop-btn';
      cancelBtn.textContent = labels.cancel;
      cancelBtn.addEventListener('click', closeComposer);

      actions.append(copyBtn, cancelBtn, statusSpan);
      composer.appendChild(actions);
      target.marginMountAfter.insertAdjacentElement('afterend', composer);
      ta.focus();
    });

    const sync = () => {
      const list = store.threads.filter((t) => t.anchor === target.anchor);
      const openCount = list.filter((t) => t.status === 'open').length;
      trigger.dataset.hasComments = String(list.length > 0);
      trigger.dataset.hasOpen = String(openCount > 0);
      trigger.textContent =
        openCount > 0 ? `${labels.commentBtn} (${openCount})` : labels.commentBtn;
      renderThreadNodes(threadsContainer, list, labels);
    };
    sync();
    store.subscribe(sync);
  }

  if (placeContainers.length > 0) {
    mqMobileNotes.addEventListener('change', () => {
      for (const fn of placeContainers) fn();
    });
  }
}

function attachReviewPanel(store: FeedbackStore): void {
  if (!store.pageData.docId) return;
  const existing = document.querySelector('.docloop-panel-drawer');
  if (existing) return;

  const banner = document.querySelector('.sl-banner');
  if (!banner) return;

  const labels = buildLabels(isEnLocale(store.pageData.locale));

  const drawer = document.createElement('aside');
  drawer.className = 'docloop-panel-drawer';
  drawer.hidden = true;
  drawer.setAttribute('aria-label', labels.panelTitle);

  const bannerTrigger = document.createElement('button');
  bannerTrigger.type = 'button';
  bannerTrigger.className = 'docloop-banner-trigger';

  const setDrawerOpen = (open: boolean) => {
    drawer.hidden = !open;
    document.body.classList.toggle('docloop-drawer-open', open);
    if (!open) {
      bannerTrigger.focus();
    }
  };

  bannerTrigger.addEventListener('click', () => {
    setDrawerOpen(drawer.hidden);
  });
  banner.appendChild(document.createTextNode(' '));
  banner.appendChild(bannerTrigger);

  const head = document.createElement('header');
  head.className = 'docloop-panel-drawer__head';
  const title = document.createElement('strong');
  title.textContent = labels.panelTitle;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'docloop-btn';
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => {
    setDrawerOpen(false);
  });
  head.append(title, closeBtn);

  const filterBar = document.createElement('div');
  filterBar.style.display = 'flex';
  filterBar.style.gap = '0.4rem';
  filterBar.style.padding = '0.6rem 1rem 0';

  let showAll = false;
  const pendingFilterBtn = document.createElement('button');
  pendingFilterBtn.type = 'button';
  pendingFilterBtn.className = 'docloop-btn docloop-btn--primary';
  pendingFilterBtn.textContent = labels.filterPending;

  const allFilterBtn = document.createElement('button');
  allFilterBtn.type = 'button';
  allFilterBtn.className = 'docloop-btn';
  allFilterBtn.textContent = labels.filterAll;

  filterBar.append(pendingFilterBtn, allFilterBtn);

  const body = document.createElement('div');
  body.className = 'docloop-panel-drawer__body';

  const foot = document.createElement('footer');
  foot.className = 'docloop-panel-drawer__foot';
  const copyAllBtn = document.createElement('button');
  copyAllBtn.type = 'button';
  copyAllBtn.className = 'docloop-btn docloop-btn--primary';
  copyAllBtn.textContent = labels.copyAllForAgent;
  copyAllBtn.addEventListener('click', () => {
    const md = formatAllPendingMarkdown(store.pageData.docId, store.threads);
    if (md) {
      void copyText(md, copyAllBtn, labels.copied);
    }
  });
  foot.appendChild(copyAllBtn);

  if (store.pageData.mode === 'static') {
    const hint = document.createElement('p');
    hint.style.margin = '0.35rem 0 0';
    hint.style.fontSize = '0.78rem';
    hint.style.color = 'var(--dl-ink-muted)';
    hint.textContent = labels.staticHint;
    foot.appendChild(hint);
  }

  drawer.append(head, filterBar, body, foot);
  document.body.appendChild(drawer);

  const onKeyDown = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape' && !drawer.hidden) {
      setDrawerOpen(false);
    }
  };
  document.addEventListener('keydown', onKeyDown);

  const renderPanel = () => {
    const pending = store.threads.filter((t) => t.status === 'open');
    bannerTrigger.dataset.pending = String(pending.length > 0);
    bannerTrigger.textContent = labels.panelBtn(pending.length);
    copyAllBtn.disabled = pending.length === 0;

    pendingFilterBtn.className = showAll ? 'docloop-btn' : 'docloop-btn docloop-btn--primary';
    allFilterBtn.className = showAll ? 'docloop-btn docloop-btn--primary' : 'docloop-btn';

    const list = showAll ? store.threads : pending;
    body.replaceChildren();
    if (list.length === 0) {
      const p = document.createElement('p');
      p.textContent = labels.noThreads;
      body.appendChild(p);
      return;
    }

    for (const t of list) {
      const card = document.createElement('div');
      card.className = `docloop-thread ${t.status === 'resolved' ? 'docloop-thread--resolved' : ''}`;
      const meta = document.createElement('div');
      meta.className = 'docloop-thread__meta';

      const anchorLink = document.createElement('a');
      anchorLink.href = `#${encodeURIComponent(t.anchor)}`;
      anchorLink.textContent = `#${t.anchor}`;
      anchorLink.addEventListener('click', () => {
        if (window.innerWidth <= 720) {
          setDrawerOpen(false);
        }
      });
      meta.appendChild(anchorLink);

      const statusBadge = document.createElement('span');
      statusBadge.className = `docloop-thread__badge docloop-thread__badge--${t.status}`;
      statusBadge.textContent = t.status === 'resolved' ? labels.resolvedBadge : labels.openBadge;
      meta.appendChild(statusBadge);

      if (t.orphaned) {
        const orphan = document.createElement('span');
        orphan.className = 'docloop-thread__badge docloop-thread__badge--orphan';
        orphan.textContent = labels.orphanBadge;
        meta.appendChild(orphan);
      }

      if (t.stale) {
        const staleBadge = document.createElement('span');
        staleBadge.className = 'docloop-thread__badge docloop-thread__badge--stale';
        staleBadge.textContent = labels.staleBadge;
        meta.appendChild(staleBadge);
      }

      if (t.stance) {
        const stanceBadge = document.createElement('span');
        stanceBadge.className = `docloop-thread__badge docloop-thread__stance docloop-thread__stance--${t.stance}`;
        stanceBadge.textContent = formatStanceLabel(t.stance, isEnLocale(store.pageData.locale));
        meta.appendChild(stanceBadge);
      }

      const idSpan = document.createElement('span');
      idSpan.textContent = `${t.author} · ${t.id}`;
      meta.appendChild(idSpan);

      card.appendChild(meta);
      if (t.quote) {
        const q = document.createElement('blockquote');
        q.className = 'docloop-thread__quote';
        q.textContent = t.quote;
        card.appendChild(q);
      }
      const p = document.createElement('p');
      p.className = 'docloop-thread__text';
      p.textContent = formatThreadBodyText(t);
      card.appendChild(p);
      if (t.resolution) {
        const res = document.createElement('p');
        res.className = 'docloop-thread__resolution';
        res.textContent = `${labels.resolvedBy}: ${t.resolution.text}`;
        card.appendChild(res);
      }
      body.appendChild(card);
    }
  };

  pendingFilterBtn.addEventListener('click', () => {
    showAll = false;
    renderPanel();
  });
  allFilterBtn.addEventListener('click', () => {
    showAll = true;
    renderPanel();
  });

  renderPanel();
  store.subscribe(renderPanel);
}

let lastDataEl: Element | null = null;

function bootstrap(): void {
  const dataEl = document.getElementById('docloop-page-data');
  if (dataEl && dataEl === lastDataEl) return;
  lastDataEl = dataEl;

  const initial = readInitialPageData();
  if (initial) {
    activeStore = new FeedbackStore(initial);
  }

  if (!customElements.get('docloop-ask')) {
    customElements.define('docloop-ask', DocloopAskElement);
  }
  if (!customElements.get('docloop-embed')) {
    customElements.define('docloop-embed', DocloopEmbedElement);
  }
  if (!customElements.get('docloop-mermaid')) {
    customElements.define('docloop-mermaid', DocloopMermaidElement);
  }

  if (activeStore && activeStore.pageData.mode !== 'production') {
    attachAnchorCommentControls(activeStore);
    attachReviewPanel(activeStore);
    void activeStore.refresh();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
document.addEventListener('astro:page-load', bootstrap);
