(() => {
    if (window !== window.top) {
        if (window.frameElement?.classList.contains('record-window-frame') || window.name.startsWith('nawa-record-')) document.documentElement.classList.add('record-frame');
        return;
    }

    const main = document.querySelector('.app-main');
    const topbar = document.querySelector('.app-topbar');
    if (!main) return;

    const windows = [];
    const refreshRevisions = new WeakMap();

    async function refreshListing(section, view = window) {
        const page = view.document;
        const visible = page.querySelector('.records-panel[data-list-section]');
        if (visible?.dataset.listSection !== section) return;
        const current = view.location.href;
        const revision = (refreshRevisions.get(page) || 0) + 1;
        refreshRevisions.set(page, revision);
        try {
            const response = await fetch(current, {cache: 'no-store'});
            if (!response.ok || response.redirected) return;
            const html = await response.text();
            if (revision !== refreshRevisions.get(page) || current !== view.location.href) return;
            const updated = new DOMParser().parseFromString(html, 'text/html')
                .querySelector('main .records-panel[data-list-section]');
            if (visible.isConnected && updated?.dataset.listSection === section) {
                visible.replaceWith(updated);
                page.dispatchEvent(new Event('records-list-refreshed'));
            }
        } catch (error) {
            console.warn('No se pudo actualizar el listado.', error);
        }
    }

    function refreshOpenListings(section) {
        void refreshListing(section);
        for (const record of windows) {
            const view = record.frame.contentWindow;
            if (view && record.frame.contentDocument) void refreshListing(section, view);
        }
    }

    const listUpdates = typeof BroadcastChannel === 'function' ? new BroadcastChannel('nawa-list-updates') : null;
    listUpdates?.addEventListener('message', event => {
        if (typeof event.data === 'string') refreshOpenListings(event.data);
    });

    function notifyListChange(view, url, refreshHere = true) {
        const sections = url.searchParams.getAll('refrescar_listado');
        if (!sections.length) return;
        url.searchParams.delete('refrescar_listado');
        view.history.replaceState(null, '', url.href);
        for (const section of sections) {
            if (refreshHere) refreshOpenListings(section);
            listUpdates?.postMessage(section);
        }
    }

    notifyListChange(window, new URL(location.href), false);
    if (!topbar) return;

    let nextId = 0;
    let compared = [];
    const workspace = document.createElement('div');
    workspace.className = 'record-workspace';
    const layer = document.createElement('div');
    const dock = document.createElement('div');
    dock.className = 'record-dock';
    dock.setAttribute('role', 'region');
    dock.setAttribute('aria-label', 'Ventanas de registros');
    const compare = control('Comparar lado a lado', 'Comparar lado a lado', () => {
        compared = windows.filter(record => !record.panel.hidden).slice(-2);
        for (const record of compared) setMaximized(record, false);
        layout();
    });
    compare.className = 'record-compare';
    compare.hidden = true;
    dock.append(compare);
    workspace.append(layer, dock);
    document.body.append(workspace);

    function control(label, caption, action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = caption;
        button.title = label;
        button.setAttribute('aria-label', label);
        button.addEventListener('click', action);
        return button;
    }

    function recordUrl(url) {
        return /^\/(?:pos|catalogo\/[^/]+\/(?:vista|editar)(?:\/\d+)?|ficha\/[^/]+|documento\/\d+(?:\/comprobante)?|nuevo\/[^/]+(?:\/\d+)?|ventas\/(?:recibos\/(?:nuevo|\d+(?:\/imprimir)?)|\d+\/editar|ordenes\/(?:nueva|\d+))|compras\/(?:\d+\/editar|ordenes\/(?:nueva|\d+))|inventario\/(?:documentos\/[^/]+\/(?:nuevo|\d+)|conteos\/nuevo|[^/]+\/\d+)|seguridad\/historia\/(?:opciones|reportes|[a-z_]+\/\d+)|seguridad\/perfiles\/(?:nuevo|\d+)|configuracion\/opciones|contabilidad\/asientos\/\d+|caja\/(?:abrir|\d+)|finanzas\/(?:movimientos|cambio-divisas|pagos-proveedores|depositos|conciliaciones)\/(?:nuevo|\d+(?:\/imprimir)?)|finanzas\/chequeras\/\d+\/plantilla-impresion|finanzas\/cheques-propios\/\d+\/imprimir)\/?$/.test(url.pathname);
    }

    function identity(url) {
        const path = url.pathname;
        if (path === '/pos') return '/pos';
        const documentEdit = path.match(/^\/(?:compras|ventas)\/(\d+)\/editar$/);
        if (documentEdit) return '/documento/' + documentEdit[1];
        const master = path.match(/^\/catalogo\/([^/]+)\/(?:vista|editar)\/(\d+)$/);
        if (master) return '/catalogo/' + master[1] + '/' + master[2];
        if (path === '/finanzas/reportes/cheques-propios' && url.searchParams.has('chequera')) {
            return path + '?chequera=' + url.searchParams.get('chequera');
        }
        return listingUrl(url) ? path : path + url.search;
    }

    function updateDock() {
        compare.hidden = windows.filter(record => !record.panel.hidden).length < 2;
    }

    function focus(record) {
        // Bring the window forward without moving and reloading its iframe.
        for (const other of windows) other.panel.style.zIndex = other === record ? '1' : '0';
    }

    function position(record, left, top) {
        const maxX = Math.max(0, workspace.clientWidth - record.panel.offsetWidth);
        const maxY = Math.max(0, workspace.clientHeight - record.panel.offsetHeight - 39);
        record.x = Math.min(Math.max(0, left), maxX);
        record.y = Math.min(Math.max(0, top), maxY);
        record.panel.style.left = record.x + 'px';
        record.panel.style.top = record.y + 'px';
    }

    function layout() {
        workspace.style.setProperty('--record-left', Math.max(0, main.getBoundingClientRect().left) + 'px');
        workspace.style.setProperty('--record-top', Math.max(0, topbar.getBoundingClientRect().bottom) + 'px');
        const narrow = workspace.clientWidth < 780;
        const height = Math.max(0, workspace.clientHeight - 40);
        for (const record of windows) {
            if (record.panel.hidden) continue;
            const side = compared.indexOf(record);
            if (record.maximized) {
                record.panel.style.width = workspace.clientWidth + 'px';
                record.panel.style.height = height + 'px';
                record.panel.style.left = '0px';
                record.panel.style.top = '0px';
            } else if (side !== -1 && compared.length === 2) {
                const halfHeight = Math.floor(height / 2);
                const halfWidth = Math.floor(workspace.clientWidth / 2);
                record.panel.style.width = (narrow ? workspace.clientWidth : halfWidth - 2) + 'px';
                record.panel.style.height = (narrow ? halfHeight - 2 : height) + 'px';
                position(record, narrow ? 0 : side * (halfWidth + 2), narrow ? side * (halfHeight + 2) : 0);
            } else {
                record.panel.style.width = '';
                record.panel.style.height = '';
                position(record, record.x, record.y);
            }
        }
        updateDock();
    }

    function setMaximized(record, maximized) {
        record.maximized = maximized;
        const label = maximized ? 'Restaurar tamaño de ventana' : 'Maximizar ventana';
        record.maximize.title = label;
        record.maximize.setAttribute('aria-label', label);
        record.maximize.textContent = maximized ? '❐' : '□';
    }

    function minimize(record) {
        if (record.minimize.hidden) return;
        compared = compared.filter(other => other !== record);
        record.panel.hidden = true;
        record.task.hidden = false;
        layout();
        record.restore.focus();
    }

    function restore(record) {
        record.panel.hidden = false;
        record.task.hidden = true;
        focus(record);
        layout();
        (record.minimize.hidden ? record.maximize : record.minimize).focus();
    }

    async function close(record, focusOpener = true) {
        if (record.dirty && !await confirmNawa('¿Cerrar esta ventana y descartar los cambios sin guardar?', 'Confirmar cierre de ventana')) return false;
        if (!windows.includes(record)) return false;
        windows.splice(windows.indexOf(record), 1);
        compared = compared.filter(other => other !== record);
        record.panel.remove();
        record.task.remove();
        layout();
        if (focusOpener && record.opener.isConnected) record.opener.focus();
        return true;
    }

    function drag(record, bar) {
        bar.addEventListener('pointerdown', event => {
            if (event.button !== 0 || record.maximized || event.target.closest('button')) return;
            focus(record);
            const startX = event.clientX - record.x;
            const startY = event.clientY - record.y;
            bar.setPointerCapture(event.pointerId);
            bar.onpointermove = move => {
                if (compared.includes(record)) {
                    compared = [];
                    layout();
                }
                position(record, move.clientX - startX, move.clientY - startY);
            };
            bar.onlostpointercapture = () => { bar.onpointermove = null; };
        });
    }

    function listingUrl(url) {
        return url.origin === location.origin &&
            /^\/(?:seguridad\/(?:perfiles|asignaciones)|listado\/[^/]+|ventas\/recibos|finanzas\/(?:cambio-divisas|pagos-proveedores|reportes\/(?:mayor-bancos|cheques-propios))|(?:ventas|compras)\/reportes\/(?:facturas|libro-iva)|contabilidad\/reportes\/(?:diario|mayor|estados\/(?:balance|analitico|resultados)))\/?$/.test(url.pathname) &&
            !url.searchParams.has('exportar') && !url.searchParams.has('imprimir');
    }

    async function intercept(event, source) {
        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const link = event.target.closest('a[href]');
        if (!link || (link.target && !(source && link.matches('[data-bank-journal], [data-own-cheque]')))
            || link.hasAttribute('download')) return;
        const url = new URL(link.href);
        if (url.origin !== location.origin || url.hash) return;
        const isListing = listingUrl(url);
        const key = identity(url);
        if (!source && link.closest('#app-menu')) {
            for (const record of [...windows]) {
                if (record.isListing && record.key !== key) void close(record, false);
            }
        }
        if (source && link.hasAttribute('data-exit-pos')) {
            event.preventDefault();
            const existing = windows.find(record => record !== source && record.key === key);
            const opener = source.opener;
            if (await close(source)) {
                if (existing && windows.includes(existing)) restore(existing);
                else if (isListing || recordUrl(url)) open(url, key, opener, null);
                else window.location.assign(url.href);
            }
            return;
        }
        if (source && isListing) {
            const current = new URL(source.frame.contentWindow.location.href);
            if (listingUrl(current)) return;
            if (!url.search) {
                const parent = source.parentListing;
                const existing = windows.find(record => record !== source && record.key === key);
                const target = parent && windows.includes(parent) && parent.key === key ? parent : existing;
                if (target) {
                    event.preventDefault();
                    if (await close(source)) restore(target);
                    return;
                }
                event.preventDefault();
                if (await close(source)) open(url, key, link, null);
            }
            return;
        }
        if (!isListing && !recordUrl(url)) return;
        if (source && source.key === key) return;
        const alreadyOpen = windows.find(record => record.key === key);
        if (source && link.hasAttribute('data-return-to-order')) {
            // If the order window was closed, reuse the status window for the order.
            if (!alreadyOpen) return;
            event.preventDefault();
            if (await close(source)) restore(alreadyOpen);
            return;
        }
        event.preventDefault();
        if (alreadyOpen) {
            restore(alreadyOpen);
            return;
        }
        open(url, key, link, source);
    }

    function open(url, key, opener, source) {
        const panel = document.createElement('section');
        panel.className = 'record-window';
        const bar = document.createElement('header');
        bar.className = 'record-window-bar';
        const title = document.createElement('span');
        title.className = 'record-window-title';
        const frame = document.createElement('iframe');
        frame.classList.add('record-window-frame');
        frame.name = 'nawa-record-' + ++nextId;
        title.id = frame.name + '-title';
        panel.setAttribute('aria-labelledby', title.id);
        const task = document.createElement('div');
        task.className = 'record-dock-item';
        task.hidden = true;
        const record = {key, opener, panel, task, frame, parentListing: source, isListing: listingUrl(url), x: 8, y: 8, dirty: false};
        const bankReport = /^\/finanzas\/reportes\/mayor-bancos\/?$/.test(url.pathname);
        record.minimize = control('Minimizar ventana', '−', () => minimize(record));
        record.maximize = control('Maximizar ventana', '□', () => {
            compared = compared.filter(other => other !== record);
            setMaximized(record, !record.maximized);
            focus(record);
            layout();
        });
        record.minimize.hidden = record.isListing && !bankReport;
        record.restore = control('Restaurar ventana', '', () => restore(record));
        function setTitle(text) {
            title.textContent = text;
            frame.title = text;
            record.restore.textContent = text;
            record.restore.setAttribute('aria-label', 'Restaurar ' + text);
        }
        setTitle(opener.getAttribute('aria-label') || opener.title || opener.textContent.trim() || 'Registro');
        bar.append(title, record.minimize, record.maximize, control('Cerrar ventana', '×', () => close(record)));
        task.append(record.restore, control('Cerrar ventana', '×', () => close(record)));
        panel.append(bar, frame);
        panel.addEventListener('pointerdown', () => focus(record));
        drag(record, bar);
        frame.addEventListener('load', () => {
            const page = frame.contentDocument;
            if (!page || frame.contentWindow.location.href === 'about:blank') return;
            page.documentElement.classList.add("record-frame");
            record.dirty = false;
            const pageUrl = new URL(page.URL);
            if (listingUrl(pageUrl) && record.parentListing && windows.includes(record.parentListing)
                && record.parentListing.key === identity(pageUrl)) {
                const parent = record.parentListing;
                const section = page.querySelector('[data-list-section]')?.dataset.listSection;
                if (section) refreshOpenListings(section);
                close(record).then(closed => { if (closed) restore(parent); });
                return;
            }
            notifyListChange(frame.contentWindow, pageUrl);
            record.key = identity(pageUrl);
            record.isListing = listingUrl(pageUrl) || Boolean(page.querySelector(".records-panel[data-list-section]"));
            record.minimize.hidden = record.isListing && !bankReport;
            const heading = page.querySelector('main h1, main h2, [data-report-title]');
            if (heading) setTitle(heading.textContent.trim());
            page.addEventListener('click', event => intercept(event, record));
            if (bankReport || pageUrl.pathname === '/finanzas/reportes/cheques-propios') {
                const preview = page.querySelector('#invoice-report-preview');
                preview?.addEventListener('load', () => {
                    preview.contentDocument?.addEventListener('click', event => {
                        if (event.target.closest('a[data-bank-journal], a[data-own-cheque]')) intercept(event, record);
                    });
                });
            }
            page.addEventListener('pointerdown', () => focus(record));
            page.addEventListener('input', event => {
                if (event.isTrusted && event.target.closest('form[method="post"]')) record.dirty = true;
            });
        });
        frame.src = url.href;
        windows.push(record);
        layer.append(panel);
        dock.append(task);
        focus(record);
        layout();
    }

    const currentPage = new URL(location.href);
    const optionsLink = document.querySelector('a[data-options-window]');
    if (optionsLink) {
        const optionsUrl = new URL(optionsLink.href);
        if (currentPage.pathname === optionsUrl.pathname) {
            const home = new URL(document.querySelector('.app-name').href);
            home.searchParams.set('abrir_opciones', currentPage.search);
            location.replace(home.href);
            return;
        }
        if (currentPage.searchParams.has('abrir_opciones')) {
            optionsUrl.search = currentPage.searchParams.get('abrir_opciones');
            currentPage.searchParams.delete('abrir_opciones');
            history.replaceState(history.state, '', currentPage.href);
            open(optionsUrl, identity(optionsUrl), optionsLink, null);
        }
    }

    // POS a pantalla completa se abre como ventana de registro (cerrar/maximizar).
    if (currentPage.pathname === '/pos') {
        const home = new URL(document.querySelector('.app-name').href);
        home.searchParams.set('abrir_pos', currentPage.search || '1');
        location.replace(home.href);
        return;
    }
    if (currentPage.searchParams.has('abrir_pos')) {
        const posUrl = new URL('/pos', location.origin);
        const raw = currentPage.searchParams.get('abrir_pos');
        if (raw && raw !== '1') posUrl.search = raw.startsWith('?') ? raw : raw;
        currentPage.searchParams.delete('abrir_pos');
        history.replaceState(history.state, '', currentPage.href);
        const posLink = document.querySelector('a[href="/pos"], a[href$="/pos"]') || document.querySelector('.app-name');
        const existing = windows.find(record => record.key === '/pos');
        if (existing) restore(existing);
        else open(posUrl, '/pos', posLink, null);
        const opened = windows.find(record => record.key === '/pos');
        if (opened) {
            setMaximized(opened, true);
            layout();
        }
    }

    document.addEventListener('click', event => intercept(event));
    new ResizeObserver(layout).observe(main);
    window.addEventListener('resize', layout);
    window.addEventListener('beforeunload', event => {
        if (!windows.some(record => record.dirty)) return;
        event.preventDefault();
        event.returnValue = '';
    });
    layout();
})();
