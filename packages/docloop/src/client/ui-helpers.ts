import { isNullable } from '@deepseek-ai/cosmokit';
import type { FeedbackStance, FeedbackThread } from './types.js';

export const RECOMMENDED_RE = /^\((?:推荐|recommended)\)\s*/i;

export function isEnLocale(locale: string | undefined): boolean {
  return (locale ?? document.documentElement.lang ?? '').toLowerCase().startsWith('en');
}

export function formatStanceLabel(stance: FeedbackStance | undefined, isEn: boolean): string {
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

export function buildLabels(isEn: boolean) {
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
        submitAskComment: 'Submit Comment',
        recommended: '★ Recommended',
        askPlaceholder: 'Write a rationale or comment (optional if an option is chosen)…',
        chooseFirst: 'Select an option first.',
        chooseOrComment: 'Select an option or write a comment first.',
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
        exitFullscreenEmbed: '✕ Exit fullscreen',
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
        submitAskComment: '提交评论',
        recommended: '★ 推荐',
        askPlaceholder: '填写评论或补充理由（若已选方案可留空）…',
        chooseFirst: '请先选择一个方案。',
        chooseOrComment: '请至少选择一个选项或填写评论。',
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
        exitFullscreenEmbed: '✕ 退出全屏',
      };
}

export type DocloopLabels = ReturnType<typeof buildLabels>;

export function formatThreadBodyText(t: FeedbackThread): string {
  if (!t.choice) return t.text;
  const trimmed = (t.text ?? '').trim();
  if (!trimmed || trimmed === t.choice || trimmed === `选择：${t.choice}`) {
    return `[${t.choice}]`;
  }
  return `[${t.choice}] ${trimmed}`;
}

export function formatAnchorUrl(anchor: string): string {
  const url = new URL(window.location.href);
  url.hash = anchor ? `#${anchor}` : '';
  return url.toString();
}

export function formatSingleMarkdown(opts: {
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

export function formatAllPendingMarkdown(
  docId: string | null,
  threads: readonly FeedbackThread[],
): string {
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

export async function copyText(
  text: string,
  button: HTMLButtonElement,
  labels: DocloopLabels,
): Promise<void> {
  let copied = false;
  try {
    if (!isNullable(navigator.clipboard?.writeText)) {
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
    button.textContent = labels.copied;
    setTimeout(() => {
      button.textContent = orig;
    }, 1500);
    return;
  }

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

export function renderThreadNodes(
  container: HTMLElement,
  threads: readonly FeedbackThread[],
  labels: DocloopLabels,
  isEn: boolean,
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
      stanceBadge.textContent = formatStanceLabel(t.stance, isEn);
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

export function getMarkdownSelectionQuote(): string {
  const sel = window.getSelection?.();
  if (!sel || sel.isCollapsed) return '';
  const text = sel.toString().trim();
  if (!text) return '';
  const anchorNode = sel.anchorNode;
  if (!anchorNode) return '';
  const el = anchorNode instanceof Element ? anchorNode : anchorNode.parentElement;
  if (!el?.closest('.sl-markdown-content')) return '';
  return text.slice(0, 400);
}
