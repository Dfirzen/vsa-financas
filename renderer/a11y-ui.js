/* DOM accessibility manager (Fase 2, frente A).
 *
 * The existing screens open/close dialogs by toggling the `hidden` class
 * (and the chat drawer by toggling `open`) from many call sites. Instead of
 * rewriting every caller, this manager observes those class changes and
 * provides the behavior a modal dialog owes the user, for every path:
 * focus moves in, Tab is trapped, the background is inert, Escape closes
 * the drawer (modals keep their existing Escape handler, including the
 * first-run config guard) and focus returns to the opener on close.
 * Pure rules (trap arithmetic, contrast, names) live in a11y-core.js. */
(function () {
    'use strict';
    const Core = window.VsaA11yCore;
    const MODAL_SELECTOR = '.modal-overlay, .raiox-overlay';
    const stack = []; // [{el, kind: 'modal'|'drawer', returnTo}]
    const originalState = new WeakMap();
    let lastFocusedOutside = null;
    let liveRegion = null;
    let enhanceQueued = false;

    const isOpen = el => el.id === 'chat-drawer'
        ? el.classList.contains('open')
        : !el.classList.contains('hidden');

    function reducedMotion() {
        return Core.prefersReducedMotion(window.matchMedia?.bind(window));
    }

    function announce(message) {
        if (!liveRegion || !message) return;
        liveRegion.textContent = '';
        window.setTimeout(() => { liveRegion.textContent = String(message); }, 30);
    }

    function visible(el) {
        if (!el || el.disabled) return false;
        if (typeof el.checkVisibility === 'function') {
            // Opacity is not checked: dialogs/screens fade in, and an element
            // mid-animation is still the right focus target.
            return el.checkVisibility({checkVisibilityCSS: true});
        }
        return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
    }

    function focusables(container) {
        return Array.from(container.querySelectorAll(Core.FOCUSABLE_SELECTOR)).filter(visible);
    }

    function setInert(el, inert) {
        if (!originalState.has(el)) {
            originalState.set(el, {inert: !!el.inert, ariaHidden: el.getAttribute('aria-hidden')});
        }
        const original = originalState.get(el);
        el.inert = inert ? true : original.inert;
        if (inert) el.setAttribute('aria-hidden', 'true');
        else if (original.ariaHidden === null) el.removeAttribute('aria-hidden');
        else el.setAttribute('aria-hidden', original.ariaHidden);
    }

    /* Only the top dialog/drawer (plus live region, toast and the drawer
       overlay that closes the chat) stays interactive. */
    function applyInert() {
        const top = stack[stack.length - 1];
        const drawer = document.getElementById('chat-drawer');
        const fab = document.getElementById('btn-toggle-chat');
        if (drawer && !isOpen(drawer)) setInert(drawer, true);
        if (fab) fab.setAttribute('aria-expanded', String(!!drawer && isOpen(drawer)));
        if (!top) {
            for (const child of document.body.children) {
                if (child !== drawer) setInert(child, false);
            }
            return;
        }
        const allowed = new Set([top.el, liveRegion]);
        document.querySelectorAll('.config-toast').forEach(el => allowed.add(el));
        if (top.kind === 'drawer') {
            const overlay = document.getElementById('chat-overlay');
            if (overlay) allowed.add(overlay);
        }
        for (const child of document.body.children) {
            if (child.tagName === 'SCRIPT') continue;
            setInert(child, !allowed.has(child));
        }
    }

    function pickInitialFocus(container) {
        const field = Array.from(container.querySelectorAll(
            'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])'
        )).find(visible);
        if (field) return field;
        const action = Array.from(container.querySelectorAll(
            '.modal-actions button, .config-modal-footer button, [data-autofocus]'
        )).find(visible);
        if (action) return action;
        return focusables(container)[0] ||
            container.querySelector('[role="dialog"], .modal-content, .raiox-modal') || container;
    }

    function focusInside(entry) {
        if (entry.el.contains(document.activeElement) && document.activeElement !== document.body) return;
        const target = pickInitialFocus(entry.el);
        if (target && !target.matches(Core.FOCUSABLE_SELECTOR) && !target.hasAttribute('tabindex')) {
            target.setAttribute('tabindex', '-1');
        }
        target?.focus({preventScroll: true});
    }

    function restoreFocus(entry) {
        const active = document.activeElement;
        const stranded = !active || active === document.body || entry.el.contains(active);
        if (!stranded && stack.length === 0) return;
        const candidates = [entry.returnTo, document.getElementById('btn-toggle-chat'),
            document.getElementById('btn-open-config'), document.querySelector('main')];
        for (const candidate of candidates) {
            if (candidate && candidate.isConnected && !entry.el.contains(candidate) && visible(candidate)) {
                if (candidate.tagName === 'MAIN' && !candidate.hasAttribute('tabindex')) {
                    candidate.setAttribute('tabindex', '-1');
                }
                candidate.focus({preventScroll: true});
                return;
            }
        }
    }

    function onOpen(el, kind) {
        if (stack.some(entry => entry.el === el)) return;
        const active = document.activeElement;
        const returnTo = (active && active !== document.body && !el.contains(active))
            ? active : lastFocusedOutside;
        const entry = {el, kind, returnTo};
        stack.push(entry);
        if (kind === 'drawer') { el.inert = false; el.removeAttribute('aria-hidden'); }
        applyInert();
        // Let a caller that focuses a field synchronously win; otherwise
        // move focus into the dialog on the next frame.
        window.requestAnimationFrame(() => {
            if (stack.includes(entry)) focusInside(entry);
        });
        const label = el.getAttribute('aria-label') ||
            document.getElementById(el.getAttribute('aria-labelledby') || '')?.textContent;
        if (label) announce(label.replace(/\s+/g, ' ').trim());
    }

    function onClose(el) {
        const index = stack.findIndex(entry => entry.el === el);
        if (index === -1) { applyInert(); return; }
        const [entry] = stack.splice(index, 1);
        applyInert();
        const top = stack[stack.length - 1];
        if (top) focusInside(top);
        else restoreFocus(entry);
    }

    function syncToggleState(el) {
        if (el.hasAttribute('aria-pressed')) {
            el.setAttribute('aria-pressed', String(el.classList.contains('active')));
        }
        if (el.getAttribute('role') === 'tab') {
            const selected = el.classList.contains('active');
            el.setAttribute('aria-selected', String(selected));
            el.tabIndex = selected ? 0 : -1;
        }
    }

    /* Icon-only buttons get their accessible name from title; scrollable
       table regions become keyboard-focusable landmarks. Runs on init and
       for dynamically rendered content (tables, chat, goals). */
    function enhance(root = document) {
        root.querySelectorAll?.('button[title]:not([aria-label])').forEach(button => {
            const name = Core.accessibleName({text: button.textContent, title: button.title});
            if (name && !/[\p{L}\p{N}]/u.test(button.textContent || '')) {
                button.setAttribute('aria-label', name);
            }
        });
        root.querySelectorAll?.('.table-responsive:not([tabindex]), .exec-table-scroll:not([tabindex])')
            .forEach(region => {
                region.setAttribute('tabindex', '0');
                if (!region.hasAttribute('role')) region.setAttribute('role', 'region');
                if (!region.hasAttribute('aria-label')) {
                    region.setAttribute('aria-label', 'Tabela com rolagem horizontal');
                }
            });
        root.querySelectorAll?.('[aria-pressed], [role="tab"]').forEach(syncToggleState);
    }

    function queueEnhance() {
        if (enhanceQueued) return;
        enhanceQueued = true;
        window.requestAnimationFrame(() => { enhanceQueued = false; enhance(); applyInert(); });
    }

    function init() {
        liveRegion = document.createElement('div');
        liveRegion.id = 'vsa-live-region';
        liveRegion.className = 'sr-only';
        liveRegion.setAttribute('role', 'status');
        liveRegion.setAttribute('aria-live', 'polite');
        document.body.appendChild(liveRegion);

        document.documentElement.classList.toggle('reduced-motion', reducedMotion());
        window.matchMedia?.('(prefers-reduced-motion: reduce)')
            .addEventListener?.('change', event => {
                document.documentElement.classList.toggle('reduced-motion', event.matches);
            });

        document.addEventListener('focusin', event => {
            // A caller may focus a field synchronously while opening, before
            // the MutationObserver registers the dialog: anything inside a
            // dialog/drawer element never counts as the opener.
            const insideDialog = event.target.closest?.(`${MODAL_SELECTOR}, #chat-drawer`);
            if (!insideDialog && event.target !== document.body) lastFocusedOutside = event.target;
        });

        const dialogs = Array.from(document.querySelectorAll(MODAL_SELECTOR));
        const drawer = document.getElementById('chat-drawer');
        // The drawer ships inert/aria-hidden while closed; its "original"
        // interactive state is open, so restoring must not re-inert it.
        if (drawer) originalState.set(drawer, {inert: false, ariaHidden: null});
        if (drawer) dialogs.push(drawer);
        const classObserver = new MutationObserver(mutations => {
            for (const mutation of mutations) {
                const el = mutation.target;
                if (el === drawer || el.matches(MODAL_SELECTOR)) {
                    if (isOpen(el)) onOpen(el, el === drawer ? 'drawer' : 'modal');
                    else onClose(el);
                } else {
                    syncToggleState(el);
                }
            }
        });
        dialogs.forEach(el => classObserver.observe(el, {attributes: true, attributeFilter: ['class']}));
        // Toggle buttons (aria-pressed / tabs) anywhere in the app.
        classObserver.observe(document.body, {attributes: true, attributeFilter: ['class'], subtree: true});
        new MutationObserver(queueEnhance).observe(document.body, {childList: true, subtree: true});

        document.addEventListener('keydown', event => {
            const top = stack[stack.length - 1];
            if (event.key === 'Tab' && top) {
                const items = focusables(top.el);
                event.preventDefault();
                if (!items.length) { focusInside(top); return; }
                const index = items.indexOf(document.activeElement);
                items[Core.nextFocusIndex(items.length, index, event.shiftKey)]
                    .focus({preventScroll: true});
                return;
            }
            if (event.key === 'Escape' && top?.kind === 'drawer') {
                document.getElementById('btn-close-chat')?.click();
                return;
            }
            const tab = event.target.closest?.('[role="tab"]');
            if (tab) {
                const tabs = Array.from(tab.closest('[role="tablist"]')
                    ?.querySelectorAll('[role="tab"]') || []);
                const next = Core.arrowKeyIndex(tabs.length, tabs.indexOf(tab), event.key);
                if (next >= 0) {
                    event.preventDefault();
                    tabs[next].focus();
                    tabs[next].click();
                }
                return;
            }
            // Accordion headers are div[role=button]: Enter/Space toggles.
            if ((event.key === 'Enter' || event.key === ' ') &&
                event.target.classList?.contains('asset-group-header')) {
                event.preventDefault();
                event.target.click();
            }
        });

        enhance();
        applyInert();
        dialogs.filter(isOpen).forEach(el => onOpen(el, el === drawer ? 'drawer' : 'modal'));
    }

    window.VsaA11y = {
        announce, reducedMotion, enhance,
        openModal: id => document.getElementById(id)?.classList.remove('hidden'),
        closeModal: id => document.getElementById(id)?.classList.add('hidden'),
        isDialogOpen: () => stack.length > 0
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
