/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({
  default: {
    t: vi.fn((key: string, options?: Record<string, string | number>) => {
      if (options && 'count' in options) return `${key}:${String(options['count'])}`;
      if (options && 'size' in options) return `${key}:${String(options['size'])}`;
      return key;
    }),
    language: 'en',
  },
}));

const getSkillMock = vi.fn();
const updateSkillMock = vi.fn();
const deleteSkillMock = vi.fn();
const getContentMock = vi.fn();
vi.mock('../skill-api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../skill-api')>();
  return {
    ...actual,
    getSkill: (...args: unknown[]) => getSkillMock(...args),
    updateSkill: (...args: unknown[]) => updateSkillMock(...args),
    deleteSkill: (...args: unknown[]) => deleteSkillMock(...args),
    getSkillFileContent: (...args: unknown[]) => getContentMock(...args),
  };
});

const notifyMock = vi.fn();
vi.mock('@/utils/notifications', () => ({
  showNotification: (...args: unknown[]) => notifyMock(...args),
}));

import { createSkillBody } from '../skill-detail';
import type { SkillDetail } from '../skill-api';

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function skill(overrides: Partial<SkillDetail> = {}): SkillDetail {
  return {
    id: 7,
    item_type: 'skill',
    title: 'pdf-tools',
    skill_identifier: 'pdf-tools',
    description: 'Fill PDF forms.',
    category: 'Docs',
    tags: ['pdf'],
    favorite: false,
    file_count: 3,
    total_bytes: 2048,
    format_warnings: [],
    user_id: 'u1',
    created_at: null,
    updated_at: null,
    note: 'my note',
    skill_md: '---\nname: pdf-tools\n---\n# PDF tools\n',
    can_edit: true,
    instructions_html: '<h1>PDF tools</h1><p>Run <code>${CLAUDE_SKILL_DIR}/x.sh</code></p>',
    files: [
      { path: 'SKILL.md', size: 100, is_text: true, sha256: 'a' },
      { path: 'scripts/fill.py', size: 20, is_text: true, sha256: 'b' },
      { path: 'references/sample.bin', size: 2048, is_text: false, sha256: 'c' },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  document.body.innerHTML = '';
  for (const mock of [getSkillMock, updateSkillMock, deleteSkillMock, getContentMock, notifyMock]) {
    mock.mockReset();
  }
  getContentMock.mockResolvedValue({
    path: 'SKILL.md',
    size: 100,
    is_text: true,
    truncated: false,
    text: '# raw skill text',
  });
});

const q = <T extends Element = HTMLElement>(selector: string): T =>
  document.querySelector(selector) as T;

function mount(detail: SkillDetail = skill()): HTMLElement {
  const body = createSkillBody(detail);
  document.body.appendChild(body);
  return body;
}

describe('rendering', () => {
  it('shows the description and metadata', () => {
    mount();
    expect(q('.skill-description').textContent).toBe('Fill PDF forms.');
    const meta = q('.skill-meta').textContent ?? '';
    expect(meta).toContain('pdf-tools');
    expect(meta).toContain('my note');
    expect(meta).toContain('skills.detail.files:3');
    expect(meta).toContain('skills.detail.totalSize:2 KB');
  });

  it('falls back to a translated text when there is no description', () => {
    mount(skill({ description: null }));
    expect(q('.skill-description').textContent).toBe('skills.detail.noDescription');
  });

  it('shows the rendered instructions and keeps placeholders literal', () => {
    mount();
    expect(q('.skill-instructions h1').textContent).toBe('PDF tools');
    expect(q('.skill-instructions').classList.contains('rendered-markdown')).toBe(true);
    expect(q('.skill-instructions').textContent).toContain('${CLAUDE_SKILL_DIR}/x.sh');
  });

  it('lists format warnings when there are any', () => {
    mount(skill({ format_warnings: ['name_missing'] }));
    expect(q('.skill-warnings').textContent).toContain('name_missing');
  });

  it('omits the warnings block when the skill is compliant', () => {
    mount();
    expect(document.querySelector('.skill-warnings')).toBeNull();
  });

  it('renders hostile metadata as text', () => {
    const xss = '<img src=x onerror=alert(1)>';
    const body = mount(
      skill({ title: xss, description: xss, category: xss, tags: [xss], note: xss })
    );
    // Only the server-sanitised instructions may contain elements from data.
    expect(body.querySelector('img')).toBeNull();
    expect(body.querySelector('[onerror]')).toBeNull();
    expect(body.textContent).toContain(xss);
  });
});

describe('files', () => {
  it('shows the tree beside the viewer and opens SKILL.md first', async () => {
    mount();
    await flush();
    const tree = q('[role="tree"]');
    expect(tree.querySelector('[data-path="scripts"]')).not.toBeNull();
    expect(q('.viewer-name').textContent).toBe('SKILL.md');
    expect(q('.viewer-text').textContent).toBe('# raw skill text');
  });

  it('selecting a file in the tree loads it into the viewer', async () => {
    mount();
    await flush();
    getContentMock.mockResolvedValueOnce({
      path: 'scripts/fill.py',
      size: 20,
      is_text: true,
      truncated: false,
      text: 'echo hi',
    });
    q('[data-path="scripts"] .tree-row').click(); // expand
    q('[data-path="scripts/fill.py"] .tree-row').click();
    await flush();
    expect(q('.viewer-name').textContent).toBe('scripts/fill.py');
    expect(getContentMock).toHaveBeenLastCalledWith(7, 'scripts/fill.py');
  });

  it('shows text from a file with markup-shaped content as plain text', async () => {
    getContentMock.mockResolvedValue({
      path: 'SKILL.md',
      size: 100,
      is_text: true,
      truncated: false,
      text: '<script>alert(1)</script>',
    });
    mount();
    await flush();
    expect(q('.viewer-text').textContent).toBe('<script>alert(1)</script>');
    expect(q('.skill-body').querySelector('script')).toBeNull();
  });

  it('shows size and a download link for a binary file instead of text', async () => {
    mount();
    await flush();
    q('[data-path="references"] .tree-row').click();
    q('[data-path="references/sample.bin"] .tree-row').click();
    await flush();
    expect(q('.viewer-name').textContent).toBe('references/sample.bin');
    expect(q('.viewer-size').textContent).toBe('skills.viewer.size:2 KB');
    expect(q<HTMLAnchorElement>('a.viewer-download').getAttribute('href')).toBe(
      '/api/skills/7/files/raw?path=references%2Fsample.bin'
    );
  });
});
