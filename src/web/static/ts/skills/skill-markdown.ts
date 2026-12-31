/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/**
 * Minimal client-side Markdown rendering for viewing bundled Markdown files
 * and historical SKILL.md snapshots in the file viewer.
 *
 * Unlike `SkillDetail.instructions_html` (rendered and sanitised on the
 * server), file text comes raw from the archive, so this renderer never
 * accepts raw HTML: every literal character is emitted as a text node or an
 * escaped text token, links are restricted to http/https/mailto, and code
 * blocks are created with textContent.
 */

/** Strip YAML frontmatter the same way the server strips SKILL.md frontmatter. */
export function stripSkillFrontmatter(markdown: string): string {
  const normalized = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!normalized.startsWith('---\n')) return normalized;
  const end = normalized.indexOf('\n---', 4);
  if (end === -1) return normalized;
  const after = normalized.slice(end + 4);
  return after.startsWith('\n') ? after.slice(1) : after;
}

function appendInline(target: HTMLElement, text: string): void {
  // Tokenise inline code first, then bold/italic/links over non-code spans.
  const codeParts = text.split(/(`[^`]+`)/g);
  for (const part of codeParts) {
    if (!part) continue;
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      const code = document.createElement('code');
      code.textContent = part.slice(1, -1);
      target.appendChild(code);
      continue;
    }
    appendEmphasis(target, part);
  }
}

function appendEmphasis(target: HTMLElement, text: string): void {
  const pattern = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+(?:\s+"[^"]*")?\))/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) target.appendChild(document.createTextNode(text.slice(last, index)));
    const token = match[0];
    if (token.startsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = token.slice(2, -2);
      target.appendChild(strong);
    } else {
      const label = token.slice(1, token.indexOf(']'));
      const urlPart = token.slice(token.indexOf('(') + 1, -1).split(/\s+/)[0] ?? '';
      if (/^(https?:\/\/|mailto:)/i.test(urlPart)) {
        const link = document.createElement('a');
        link.href = urlPart;
        link.textContent = label;
        link.rel = 'noopener noreferrer nofollow';
        target.appendChild(link);
      } else {
        target.appendChild(document.createTextNode(label));
      }
    }
    last = index + token.length;
  }
  if (last < text.length) target.appendChild(document.createTextNode(text.slice(last)));
}

function isBlockStart(line: string): boolean {
  return (
    /^#{1,6}\s/.test(line) ||
    /^```/.test(line) ||
    /^[-*+]\s+/.test(line) ||
    /^\d+\.\s+/.test(line) ||
    /^>\s?/.test(line) ||
    /^\s*$/.test(line)
  );
}

/** Render Markdown text into a safe DOM fragment (raw HTML is never parsed). */
export function renderMarkdownFragment(markdown: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const lines = stripSkillFrontmatter(markdown).split('\n');
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (line.trim() === '') {
      index += 1;
      continue;
    }

    const fence = line.match(/^```(.*)$/);
    if (fence) {
      index += 1;
      const codeLines: string[] = [];
      while (index < lines.length && !/^```\s*$/.test(lines[index] ?? '')) {
        codeLines.push(lines[index] ?? '');
        index += 1;
      }
      if (index < lines.length) index += 1;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.appendChild(code);
      fragment.appendChild(pre);
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = Math.min(6, Math.max(1, (heading[1] ?? '').length)) as 1 | 2 | 3 | 4 | 5 | 6;
      const el = document.createElement(`h${level}`);
      appendInline(el, heading[2] ?? '');
      fragment.appendChild(el);
      index += 1;
      continue;
    }

    if (/^[-*+]\s+/.test(line)) {
      const ul = document.createElement('ul');
      while (index < lines.length && /^[-*+]\s+/.test(lines[index] ?? '')) {
        const li = document.createElement('li');
        appendInline(li, (lines[index] ?? '').replace(/^[-*+]\s+/, ''));
        ul.appendChild(li);
        index += 1;
      }
      fragment.appendChild(ul);
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const ol = document.createElement('ol');
      while (index < lines.length && /^\d+\.\s+/.test(lines[index] ?? '')) {
        const li = document.createElement('li');
        appendInline(li, (lines[index] ?? '').replace(/^\d+\.\s+/, ''));
        ol.appendChild(li);
        index += 1;
      }
      fragment.appendChild(ol);
      continue;
    }

    if (/^>\s?/.test(line)) {
      const blockquote = document.createElement('blockquote');
      const parts: string[] = [];
      while (index < lines.length && /^>\s?/.test(lines[index] ?? '')) {
        parts.push((lines[index] ?? '').replace(/^>\s?/, ''));
        index += 1;
      }
      appendInline(blockquote, parts.join(' '));
      fragment.appendChild(blockquote);
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      fragment.appendChild(document.createElement('hr'));
      index += 1;
      continue;
    }

    const para: string[] = [];
    while (index < lines.length && !isBlockStart(lines[index] ?? '')) {
      para.push(lines[index] ?? '');
      index += 1;
    }
    const p = document.createElement('p');
    appendInline(p, para.join(' '));
    fragment.appendChild(p);
  }

  return fragment;
}
