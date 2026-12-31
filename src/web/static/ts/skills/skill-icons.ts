/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

/** Monochrome 1.75px-stroke SVG icons for the skill detail modal (no emoji icons). */

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS = {
  box: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M12 12l8-4.5M12 12L4 7.5M12 12v9'],
  close: ['M6 6l12 12M18 6L6 18'],
  chevronRight: ['M9 6l6 6-6 6'],
  chevronDown: ['M6 9l6 6 6-6'],
  file: ['M6 3h8l4 4v14H6z', 'M14 3v5h4'],
  folder: ['M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z'],
  download: ['M12 4v12m0 0l-4-4m4 4l4-4', 'M5 20h14'],
  upload: ['M12 16V4m0 0L8 8m4-4l4 4', 'M5 20h14'],
  edit: ['M4 20h4l11-11-4-4L4 16v4z', 'M13.5 6.5l4 4'],
  warning: ['M12 3L2 20h20L12 3z', 'M12 10v4M12 17.5v.5'],
  info: ['M12 21a9 9 0 100-18 9 9 0 000 18z', 'M12 11v5M12 7.5V8'],
  error: ['M12 21a9 9 0 100-18 9 9 0 000 18z', 'M9 9l6 6M15 9l-6 6'],
  lock: ['M6 10h12v10H6z', 'M9 10V7a3 3 0 016 0v3'],
  check: ['M5 12.5l4.5 4.5L19 7'],
  copy: ['M9 9h10v12H9z', 'M15 5V3H4v12h2'],
  rotate: ['M4 12a8 8 0 108-8 8 8 0 00-6 2.7L4 8', 'M4 3v5h5'],
  trash: ['M4 7h16M9 7V4h6v3', 'm18 7-1 13H7L6 7'],
  search: ['M11 18a7 7 0 100-14 7 7 0 000 14z', 'M20 20l-4-4'],
  star: ['M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9 6.75 19.6l1-5.8L3.5 9.7l5.9-.9z'],
} as const;

export type SkillIconName = keyof typeof ICON_PATHS;

/** Build a decorative monochrome SVG icon element. */
export function createSkillIcon(name: SkillIconName, className = 'h-4 w-4'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `skill-icon shrink-0 ${className}`);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.75');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.dataset.icon = name;
  for (const d of ICON_PATHS[name]) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.appendChild(path);
  }
  return svg;
}
