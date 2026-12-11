/* Pure accessibility helpers shared by renderer/a11y-ui.js and node:test:
   focus-trap arithmetic, WCAG contrast math and motion/chart preferences.
   No DOM access here, so every rule is unit-testable (Fase 2, frente A). */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.VsaA11yCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    /* Elements that can receive keyboard focus inside a dialog/drawer.
       tabindex="-1" is excluded on purpose: it is programmatic-only. */
    const FOCUSABLE_SELECTOR = [
        'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
        'select:not([disabled])', 'textarea:not([disabled])', 'summary',
        '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]'
    ].join(', ');

    /* Next index for a Tab press trapped inside a container.
       currentIndex is -1 when focus is outside the list (or on the
       container itself); the trap then enters at the first/last item. */
    function nextFocusIndex(count, currentIndex, shiftKey) {
        if (!count || count < 1) return -1;
        if (currentIndex < 0 || currentIndex >= count) return shiftKey ? count - 1 : 0;
        if (shiftKey) return currentIndex === 0 ? count - 1 : currentIndex - 1;
        return currentIndex === count - 1 ? 0 : currentIndex + 1;
    }

    /* Arrow-key navigation for tablists/toolbars (WAI-APG pattern):
       returns the index to focus, or -1 when the key is not handled. */
    function arrowKeyIndex(count, currentIndex, key, {homeEnd = true} = {}) {
        if (!count || count < 1 || currentIndex < 0) return -1;
        if (key === 'ArrowRight' || key === 'ArrowDown') return (currentIndex + 1) % count;
        if (key === 'ArrowLeft' || key === 'ArrowUp') return (currentIndex - 1 + count) % count;
        if (homeEnd && key === 'Home') return 0;
        if (homeEnd && key === 'End') return count - 1;
        return -1;
    }

    function parseHexColor(hex) {
        const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex || '').trim());
        if (!match) return null;
        let digits = match[1];
        if (digits.length === 3) digits = digits.split('').map(c => c + c).join('');
        return [0, 2, 4].map(i => parseInt(digits.slice(i, i + 2), 16) / 255);
    }

    function relativeLuminance(hex) {
        const rgb = parseHexColor(hex);
        if (!rgb) return NaN;
        const linear = rgb.map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
    }

    /* WCAG 2.x contrast ratio, 1 (none) to 21 (black on white). */
    function contrastRatio(foreground, background) {
        const a = relativeLuminance(foreground);
        const b = relativeLuminance(background);
        if (!Number.isFinite(a) || !Number.isFinite(b)) return NaN;
        const [lighter, darker] = a >= b ? [a, b] : [b, a];
        return (lighter + 0.05) / (darker + 0.05);
    }

    function meetsContrast(foreground, background, minimum = 4.5) {
        return contrastRatio(foreground, background) >= minimum;
    }

    /* Accepts a matchMedia function (browser) or a boolean (tests). */
    function prefersReducedMotion(matchMediaOrValue) {
        if (typeof matchMediaOrValue === 'boolean') return matchMediaOrValue;
        if (typeof matchMediaOrValue !== 'function') return false;
        try { return !!matchMediaOrValue('(prefers-reduced-motion: reduce)').matches; }
        catch (_) { return false; }
    }

    /* Chart tick/label colors that keep >= 4.5:1 on the app background in
       both themes (the old #64748B was 3.95:1 on the dark background). */
    function chartTextColor(isLight) {
        return isLight ? '#52637A' : '#94A3B8';
    }

    /* Accessible name fallback: visible text first, then title, then a
       caller-provided label. Whitespace/emoji-only text does not count. */
    function accessibleName({text = '', title = '', ariaLabel = '', fallback = ''} = {}) {
        const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
        const meaningful = value => /[\p{L}\p{N}]/u.test(value);
        for (const candidate of [ariaLabel, text, title, fallback]) {
            const value = clean(candidate);
            if (value && meaningful(value)) return value;
        }
        return clean(fallback);
    }

    return {
        FOCUSABLE_SELECTOR, nextFocusIndex, arrowKeyIndex,
        parseHexColor, relativeLuminance, contrastRatio, meetsContrast,
        prefersReducedMotion, chartTextColor, accessibleName
    };
});
