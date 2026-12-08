const menuToggle = document.querySelector('.menu-toggle');
const menu = document.getElementById('app-menu');

function setMenuVisible(visible) {
    menu.hidden = !visible;
    menuToggle.setAttribute('aria-expanded', String(visible));
    document.body.classList.toggle('menu-collapsed', !visible);
}

const narrowLayout = window.matchMedia('(max-width: 760px)');
const startCollapsed = menu.hasAttribute('data-start-collapsed');
setMenuVisible(!startCollapsed && !narrowLayout.matches);
narrowLayout.addEventListener('change', event => setMenuVisible(!startCollapsed && !event.matches));
menuToggle.addEventListener('click', () => setMenuVisible(menu.hidden));

const documentConfirmation = document.getElementById('document-confirmation');
let confirmedForm;

function confirmNawa(message, title = 'Confirmar operación') {
    if (!documentConfirmation || documentConfirmation.open) return Promise.resolve(false);
    documentConfirmation.querySelector('h2').textContent = title;
    documentConfirmation.querySelector('p').textContent = message;
    documentConfirmation.returnValue = '';
    return new Promise(resolve => {
        documentConfirmation.addEventListener('close', () => {
            resolve(documentConfirmation.returnValue === 'accept');
        }, {once:true});
        documentConfirmation.showModal();
    });
}

document.addEventListener('submit', async event => {
    const form = event.target;
    const submitter = event.submitter;
    if (form === confirmedForm || event.defaultPrevented) return;
    const message = submitter?.dataset.confirm || form.dataset.confirm;
    if (!message) return;
    const action = submitter?.name === 'accion' ? submitter.value : form.dataset.confirmAction;
    const titles = {
        aprobar: 'Confirmar aprobación',
        anular: 'Confirmar anulación',
        desaprobar: 'Confirmar desaprobación',
        borrar: 'Confirmar borrado',
        cerrar: 'Confirmar cierre',
    };
    event.preventDefault();
    if (!await confirmNawa(message, titles[action]) || !form.isConnected) return;
    if (submitter && (submitter.form !== form || submitter.disabled)) return;
    confirmedForm = form;
    try {
        form.requestSubmit(submitter || undefined);
    } finally {
        confirmedForm = undefined;
    }
});

let refreshRecordSelection;
function bindRecordSelection() {
    if (refreshRecordSelection) window.removeEventListener("pageshow", refreshRecordSelection);
    const selectAll = document.querySelector('[data-select-all]');
    if (selectAll) {
        const rowChecks = Array.from(document.querySelectorAll('input[form="delete-records"]'));
        const deleteSelected = document.querySelector('[data-delete-selected]');
        function refreshSelection() {
            const selected = rowChecks.filter(check => check.checked).length;
            selectAll.checked = selected === rowChecks.length;
            selectAll.indeterminate = selected > 0 && selected < rowChecks.length;
            deleteSelected.disabled = selected === 0;
        }
        selectAll.addEventListener('change', () => {
            for (const check of rowChecks) check.checked = selectAll.checked;
            refreshSelection();
        });
        for (const check of rowChecks) check.addEventListener('change', refreshSelection);
        refreshRecordSelection = refreshSelection;
        window.addEventListener("pageshow", refreshRecordSelection);
        refreshSelection();
    }
}
bindRecordSelection();
document.addEventListener("records-list-refreshed", bindRecordSelection);

for (const tabs of document.querySelectorAll('[data-record-tabs]')) {
    const buttons = [...tabs.querySelectorAll('[data-tab]')].filter(button => button.closest('[data-record-tabs]') === tabs);
    const panels = [...tabs.querySelectorAll('[data-panel]')].filter(panel => panel.closest('[data-record-tabs]') === tabs);
    for (const button of buttons) {
        button.addEventListener('click', () => {
            const closeAudit = tabs.hasAttribute('data-audit-only') && button.getAttribute('aria-pressed') === 'true';
            const target = closeAudit ? 'datos' : button.dataset.tab;
            for (const tab of buttons) {
                tab.setAttribute('aria-pressed', String(tab.dataset.tab === target));
            }
            for (const panel of panels) {
                panel.hidden = panel.dataset.panel !== target;
            }
        });
    }
}

const accountMenu = document.querySelector('.account-menu');
if (accountMenu) {
    document.addEventListener('click', event => {
        if (accountMenu.open && !accountMenu.contains(event.target)) accountMenu.open = false;
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && accountMenu.open) {
            accountMenu.open = false;
            accountMenu.querySelector('summary').focus();
        }
    });
}

// Numeric fields are edited by typing, including rows added after the page loads.
document.addEventListener('keydown', event => {
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') &&
        event.target instanceof HTMLInputElement && event.target.type === 'number') {
        event.preventDefault();
    }
});

document.addEventListener('click', event => {
    const option = event.target.closest('.action-menu-options a[href], .action-menu-options button:not(:disabled)');
    const menu = option?.closest('details.action-menu');
    if (menu) {
        // Let the selected link or button finish handling the click first.
        setTimeout(() => { menu.open = false; }, 0);
    }
}, true);

const validationDialog = document.querySelector('[data-validation-dialog]');
if (validationDialog) {
    validationDialog.addEventListener('cancel', event => event.preventDefault());
    validationDialog.addEventListener('close', () => history.back(), { once: true });
    validationDialog.showModal();
}

const approvalDialogs = [...document.querySelectorAll('[data-approval-dialog]')];
function showNextApproval() {
    const dialog = approvalDialogs.shift();
    if (!dialog) return;
    dialog.addEventListener('cancel', event => event.preventDefault());
    dialog.addEventListener('close', showNextApproval, { once: true });
    dialog.showModal();
}
showNextApproval();

for (const notice of document.querySelectorAll('[data-save-notice]')) {
    window.setTimeout(() => notice.remove(), 4000);
}

// POS en F11 sin navegar el documento top: la Fullscreen API se cancela al cambiar de página.
// Abrimos /pos en una capa iframe y pedimos fullscreen sobre la ventana actual.
(() => {
    if (window !== window.top) return;

    const LAYER_ID = 'pos-fullscreen-layer';
    let holdShellFullscreen = false;

    function posLayer() {
        return document.getElementById(LAYER_ID);
    }

    function enterShellFullscreen() {
        if (!holdShellFullscreen || document.fullscreenElement || !document.documentElement.requestFullscreen) {
            return Promise.resolve();
        }
        return document.documentElement.requestFullscreen().catch(() => { /* sin permiso */ });
    }

    function maintainShellFullscreen() {
        if (!holdShellFullscreen) return;
        const bounce = () => {
            if (!holdShellFullscreen) return;
            void enterShellFullscreen();
        };
        // Escape del UA sale de fullscreen; reentrar con varios reintentos.
        bounce();
        queueMicrotask(bounce);
        requestAnimationFrame(bounce);
        [0, 16, 50, 100, 200, 400].forEach(ms => setTimeout(bounce, ms));
    }

    function ensurePosLayer() {
        let layer = posLayer();
        if (layer) return layer;
        layer = document.createElement('div');
        layer.id = LAYER_ID;
        layer.hidden = true;
        layer.innerHTML = '<iframe id="pos-frame" name="pos-fullscreen-frame" title="Nueva Venta / POS" src="about:blank"></iframe>';
        document.body.appendChild(layer);
        return layer;
    }

    function focusPosArticleField(frame) {
        try { frame.focus(); } catch { /* ignore */ }
        try {
            const win = frame.contentWindow;
            if (!win) return;
            if (typeof win.posFocusArticleField === 'function') win.posFocusArticleField();
            else win.document?.getElementById('pos-barcode')?.focus();
        } catch { /* ignore */ }
    }

    function openPosInFullscreen(href) {
        const layer = ensurePosLayer();
        const frame = layer.querySelector('#pos-frame');
        holdShellFullscreen = true;
        layer.hidden = false;
        document.documentElement.classList.add('pos-shell-fullscreen');
        const onLoad = () => {
            // Ignorar about:blank u otras cargas intermedias.
            try {
                const path = frame.contentWindow?.location?.pathname || '';
                if (!/^\/pos\/?$/.test(path)) return;
            } catch {
                return;
            }
            focusPosArticleField(frame);
            requestAnimationFrame(() => focusPosArticleField(frame));
            setTimeout(() => focusPosArticleField(frame), 0);
            setTimeout(() => focusPosArticleField(frame), 80);
            setTimeout(() => focusPosArticleField(frame), 200);
        };
        frame.removeEventListener('load', frame._posFocusOnLoad);
        frame._posFocusOnLoad = onLoad;
        frame.addEventListener('load', onLoad);
        frame.setAttribute('src', href);
        void enterShellFullscreen();
        queueMicrotask(() => {
            void enterShellFullscreen();
            try { frame.focus(); } catch { /* ignore */ }
        });
    }

    function closePosFullscreenLayer() {
        holdShellFullscreen = false;
        const layer = posLayer();
        if (layer) {
            layer.hidden = true;
            const frame = layer.querySelector('#pos-frame');
            if (frame) frame.setAttribute('src', 'about:blank');
        }
        document.documentElement.classList.remove('pos-shell-fullscreen');
        if (document.fullscreenElement && document.exitFullscreen) {
            document.exitFullscreen().catch(() => { /* ignore */ });
        }
    }

    window.closePosFullscreenLayer = closePosFullscreenLayer;
    window.posShellMaintainFullscreen = maintainShellFullscreen;

    document.addEventListener('click', event => {
        const link = event.target.closest?.('a[data-open-pos], a[href$="/pos"], a[href$="/pos/"]');
        if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
            return;
        }
        let url;
        try {
            url = new URL(link.href, location.href);
        } catch {
            return;
        }
        if (url.origin !== location.origin || !/^\/pos\/?$/.test(url.pathname)) return;
        // Ya estamos en /pos a pantalla completa: no reabrir capa.
        if (document.body?.querySelector?.('.quick-pos') && !posLayer()) return;
        event.preventDefault();
        event.stopPropagation();
        try { sessionStorage.setItem('posForceFullscreen', String(Date.now())); } catch { /* ignore */ }
        openPosInFullscreen(url.pathname + url.search);
    }, true);

    document.addEventListener('keydown', event => {
        if (!holdShellFullscreen) return;
        if (event.key === 'Escape') {
            // Evitar que Escape salga de F11 mientras el POS está abierto en la capa.
            event.preventDefault();
        }
        maintainShellFullscreen();
    }, true);
    document.addEventListener('keyup', event => {
        if (!holdShellFullscreen || event.key !== 'Escape') return;
        event.preventDefault();
        maintainShellFullscreen();
    }, true);
    document.addEventListener('fullscreenchange', () => {
        if (holdShellFullscreen && !document.fullscreenElement) maintainShellFullscreen();
    });
})();
