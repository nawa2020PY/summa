const searchableCombobox = (() => {
    const panel = document.createElement('div');
    panel.className = 'combo-panel';
    panel.setAttribute('popover', 'manual');
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = 'Buscar…';
    search.autocomplete = 'off';
    const list = document.createElement('div');
    list.id = 'combo-results';
    list.setAttribute('role', 'listbox');
    panel.append(search, list);
    document.body.append(panel);

    let anchor, keyboard, onSearch, entries = [], active = -1, inDialog = false;
    function close() {
        if (!anchor) return;
        anchor.setAttribute('aria-expanded', 'false');
        keyboard.setAttribute('aria-expanded', 'false');
        keyboard.removeAttribute('aria-activedescendant');
        if (inDialog) {
            panel.style.display = 'none';
            panel.classList.remove('combo-panel-in-dialog');
            panel.setAttribute('popover', 'manual');
        } else if (panel.matches?.(':popover-open')) {
            panel.hidePopover();
        }
        if (panel.parentElement !== document.body) document.body.append(panel);
        inDialog = false;
        anchor = undefined;
        keyboard = undefined;
        onSearch = undefined;
    }
    function place() {
        if (!anchor) return;
        const rect = anchor.getBoundingClientRect();
        const width = Math.min(Math.max(rect.width, 225), window.innerWidth - 12);
        panel.style.width = width + 'px';
        panel.style.left = Math.max(6, Math.min(rect.left, window.innerWidth - width - 6)) + 'px';
        panel.style.top = (rect.bottom + panel.offsetHeight + 4 <= window.innerHeight
            ? rect.bottom + 3 : Math.max(4, rect.top - panel.offsetHeight - 3)) + 'px';
    }
    function show(control, results, filter) {
        const same = anchor === control;
        if (!same) close();
        const dialog = control.closest?.('dialog[open]');
        inDialog = Boolean(dialog);
        // Dentro de un <dialog modal> el focus trap no deja usar un popover en body.
        if (dialog) {
            if (panel.parentElement !== dialog) dialog.append(panel);
            panel.classList.add('combo-panel-in-dialog');
            panel.removeAttribute('popover');
            panel.style.display = 'block';
        } else {
            if (panel.parentElement !== document.body) document.body.append(panel);
            panel.classList.remove('combo-panel-in-dialog');
            panel.setAttribute('popover', 'manual');
            panel.style.display = '';
        }
        anchor = control;
        keyboard = filter ? search : control;
        onSearch = filter;
        search.hidden = !filter;
        if (!same) {
            search.value = '';
            if (!inDialog) panel.showPopover();
        }
        anchor.setAttribute('aria-expanded', 'true');
        keyboard.setAttribute('aria-controls', list.id);
        keyboard.setAttribute('aria-expanded', 'true');
        draw(results);
        place();
        if (filter && !same) search.focus();
    }
    function draw(results) {
        entries = results;
        active = -1;
        keyboard?.removeAttribute('aria-activedescendant');
        list.replaceChildren();
        for (const [index, entry] of results.entries()) {
            const option = document.createElement('div');
            option.id = 'combo-result-' + index;
            option.setAttribute('role', 'option');
            option.setAttribute('aria-selected', 'false');
            option.textContent = entry.label;
            option.addEventListener('mousedown', event => event.preventDefault());
            option.addEventListener('click', () => pick(index));
            list.append(option);
        }
        if (!entries.length) {
            const empty = document.createElement('p');
            empty.textContent = 'Sin coincidencias';
            list.append(empty);
        }
        place();
    }
    function pick(index) {
        if (!entries[index]) return;
        const entry = entries[index], trigger = anchor;
        close();
        trigger.focus();
        entry.select();
    }
    search.setAttribute('aria-label', 'Buscar opciones');
    search.setAttribute('role', 'combobox');
    search.setAttribute('aria-autocomplete', 'list');
    search.addEventListener('input', () => { if (onSearch) draw(onSearch(search.value)); });
    document.addEventListener('keydown', event => {
        if (!anchor || event.target !== keyboard || event.isComposing) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            const trigger = anchor;
            close();
            trigger.focus();
        } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && entries.length) {
            event.preventDefault();
            active = active < 0 ? (event.key === 'ArrowDown' ? 0 : entries.length - 1)
                : (active + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
            [...list.children].forEach((item, index) => item.setAttribute('aria-selected', String(index === active)));
            const option = list.children[active];
            keyboard.setAttribute('aria-activedescendant', option.id);
            option.scrollIntoView({block:'nearest'});
        } else if (event.key === 'Enter' && (active >= 0 || (onSearch && entries.length))) {
            event.preventDefault();
            pick(Math.max(0, active));
        } else if (event.key === 'Tab') close();
    }, true);
    document.addEventListener('pointerdown', event => {
        if (anchor && !panel.contains(event.target) && !anchor.contains(event.target)) close();
    });
    document.addEventListener('focusin', event => {
        if (anchor && !panel.contains(event.target) && event.target !== anchor) close();
    });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);

    const controls = new Map();
    const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();
    function mount(select) {
        if (controls.has(select) || select.multiple || select.size > 1) return;
        const force = select.hasAttribute('data-searchable-combo');
        if (!force && select.closest('.quick-pos [hidden],dialog')) return;
        if (!force && !select.matches('[name="cliente"],[name="proveedor"]') && select.options.length < 12) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'combo-trigger';
        button.setAttribute('aria-haspopup','listbox');
        button.setAttribute('aria-expanded','false');
        const label = select.getAttribute('aria-label') || select.labels?.[0]?.firstChild?.textContent.trim() || 'Seleccionar';
        select.after(button);
        select.classList.add('combo-native');
        select.tabIndex = -1;
        controls.set(select, {button,label});
        button.addEventListener('click', () => {
            if (anchor === button) return close();
            const filter = value => {
                const words = normalize(value.trim()).split(/\s+/);
                const results = [];
                for (const option of select.options) {
                    if (option.disabled || option.hidden) continue;
                    const haystack = normalize([option.text, option.dataset.search || ''].join(' '));
                    if (!words.every(word => haystack.includes(word))) continue;
                    results.push({label:option.text, select() {
                        select.value = option.value;
                        select.dispatchEvent(new Event('input',{bubbles:true}));
                        select.dispatchEvent(new Event('change',{bubbles:true}));
                    }});
                    if (results.length === 60) break;
                }
                return results;
            };
            show(button, filter(''), filter);
        });
        select.addEventListener('invalid', () => queueMicrotask(() => button.focus()));
    }
    function refresh() {
        for (const select of document.querySelectorAll('select')) mount(select);
        for (const [select,{button,label}] of controls) {
            if (!select.isConnected) {
                if (anchor === button) close();
                controls.delete(select);
                continue;
            }
            const value = select.selectedOptions[0]?.text || 'Seleccionar';
            if (button.textContent !== value) button.textContent = value;
            button.setAttribute('aria-label', label + ': ' + value);
            const disabled = select.matches(':disabled');
            if (button.disabled !== disabled) button.disabled = disabled;
        }
    }
    let queued;
    function queueRefresh() {
        if (queued) return;
        queued = true;
        queueMicrotask(() => {queued = false; refresh();});
    }
    document.addEventListener('input',queueRefresh);
    document.addEventListener('change',queueRefresh);
    new MutationObserver(records => {
        if (records.some(r => r.target.closest?.('select,fieldset') || [...r.addedNodes].some(n =>
            n.matches?.('select') || n.querySelector?.('select')) ||
            [...r.removedNodes].some(n => n.matches?.('select') || n.querySelector?.('select')))) queueRefresh();
    }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled','hidden']});
    queueRefresh();
    return {
        suggest(control, entries) { show(control, entries); },
        dismiss(control) { if (anchor === control) close(); },
    };
})();
