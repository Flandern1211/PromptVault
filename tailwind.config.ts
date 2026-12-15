/**
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/.
 */

import type { Config } from 'tailwindcss';

export default {
  darkMode: 'class',
  content: ['./src/web/static/ts/**/*.{ts,html}', './src/web/templates/**/*.html'],
  theme: {
    extend: {
      colors: {
        // Design System Colors
        background: '#FFFFFF',
        foreground: '#111827',
        primary: {
          DEFAULT: '#3B82F6',
          50: '#EFF6FF',
          100: '#DBEAFE',
          200: '#BFDBFE',
          300: '#93C5FD',
          400: '#60A5FA',
          500: '#3B82F6',
          600: '#2563EB',
          700: '#1D4ED8',
          800: '#1E40AF',
          900: '#1E3A8A',
        },
        secondary: {
          DEFAULT: '#10B981',
          50: '#ECFDF5',
          100: '#D1FAE5',
          200: '#A7F3D0',
          300: '#6EE7B7',
          400: '#34D399',
          500: '#10B981',
          600: '#059669',
          700: '#047857',
          800: '#065F46',
          900: '#064E3B',
        },
        accent: {
          DEFAULT: '#F59E0B',
          50: '#FFFBEB',
          100: '#FEF3C7',
          200: '#FDE68A',
          300: '#FCD34D',
          400: '#FBBF24',
          500: '#F59E0B',
          600: '#D97706',
          700: '#B45309',
          800: '#92400E',
          900: '#78350F',
        },
        muted: '#F3F4F6',
        border: '#E5E7EB',
        gray: {
          50: '#F9FAFB',
          100: '#F3F4F6',
          200: '#E5E7EB',
          300: '#D1D5DB',
          400: '#9CA3AF',
          500: '#6B7280',
          600: '#4B5563',
          700: '#374151',
          800: '#1F2937',
          900: '#111827',
        },
        cyan: {
          50: '#ECFDFD',
          100: '#CFF9FC',
          200: '#A5F3FC',
          300: '#67E8F9',
          400: '#22D3EE',
          500: '#06B6D4',
          600: '#0891B2',
          700: '#0E7490',
          800: '#155E75',
          900: '#164E63',
        },
      },
      fontFamily: {
        sans: ['Outfit', 'sans-serif'],
      },
      fontWeight: {
        normal: '400',
        medium: '500',
        semibold: '600',
        bold: '700',
        extrabold: '800',
      },
      // Linear-style UI refresh: the 13px body scale. These used to be
      // xs 12 / sm 14 / base 16; moving them would silently shrink most of
      // the app, so the refresh relies on explicit sizes for its small text.
      fontSize: {
        xs: '13px',
        sm: '14px',
        base: '16px',
        lg: '18px',
        xl: '20px',
        '2xl': '24px',
        '3xl': '28px',
        '4xl': '32px',
        '5xl': '36px',
        '6xl': '40px',
        '7xl': '48px',
        '8xl': '56px',
        '9xl': '64px',
      },
      spacing: {
        // Standard Tailwind scale (multiples of 4)
        // Already included by default, but documented here for clarity
        // 0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 72, 80, 96
      },
      borderRadius: {
        md: '6px',
        lg: '8px',
        full: '999px',
      },
      boxShadow: {
        // Flat design - no shadows
        none: 'none',
        DEFAULT: 'none',
      },
      transitionDuration: {
        DEFAULT: '200ms',
        200: '200ms',
        300: '300ms',
      },
    },
  },
  plugins: [],
} satisfies Config;
