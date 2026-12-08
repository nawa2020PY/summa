(() => {
    const pos = document.querySelector('.quick-pos');
    const scan = document.getElementById('pos-barcode');
    const documentInput = document.getElementById('pos-document');
    const customerStatus = document.getElementById('pos-customer-status');
    const scanStatus = document.getElementById('pos-scan-status');
    const customers = pos.elements.cliente;
    const initialCustomer = customers.selectedOptions[0]?.value ? customers.selectedOptions[0].cloneNode(true) : null;

    function focusArticleField() {
        if (!scan) return;
        try { scan.focus({ preventScroll: true }); } catch { scan.focus(); }
        scan.select?.();
    }
    window.posFocusArticleField = focusArticleField;

    // F11: si el POS vive en la capa #pos-fullscreen-layer del menú, el padre
    // sostiene el fullscreen (navegar /pos cancela la Fullscreen API).
    // Si /pos está solo (URL directa), este documento pide y mantiene F11.
    const embeddedInPosShell = window.frameElement?.id === 'pos-frame'
        || window.name === 'pos-fullscreen-frame';
    let holdPosFullscreen = !embeddedInPosShell;
    const POS_PAYMENT_DIALOG_IDS = [
        'pos-payments',
        'pos-payment-types',
        'pos-payment-review',
        'pos-payment-delete-confirm',
    ];
    function enterPosFullscreen() {
        if (embeddedInPosShell) {
            try { window.parent.posShellMaintainFullscreen?.(); } catch { /* ignore */ }
            return Promise.resolve();
        }
        if (!holdPosFullscreen || document.fullscreenElement || !document.documentElement.requestFullscreen) {
            return Promise.resolve();
        }
        return document.documentElement.requestFullscreen().catch(() => { /* sin permiso */ });
    }
    function maintainPosFullscreen() {
        const bounce = () => {
            if (embeddedInPosShell) {
                try { window.parent.posShellMaintainFullscreen?.(); } catch { /* ignore */ }
                return;
            }
            if (!holdPosFullscreen) return;
            void enterPosFullscreen();
        };
        // Varios intentos: Escape del navegador sale de fullscreen y hay que reentrar.
        bounce();
        queueMicrotask(bounce);
        requestAnimationFrame(bounce);
        [0, 16, 50, 100, 200, 400].forEach(ms => setTimeout(bounce, ms));
    }
    function paymentDialogIsOpen() {
        return POS_PAYMENT_DIALOG_IDS.some(id => document.getElementById(id)?.open);
    }
    function closeTopNonPaymentDialog() {
        const beneficiary = document.getElementById('pos-vale-beneficiario');
        if (beneficiary?.open) {
            try { beneficiary.close('cancel'); } catch { /* ignore */ }
            return true;
        }
        const open = [...document.querySelectorAll('dialog[open]')]
            .filter(dialog => !POS_PAYMENT_DIALOG_IDS.includes(dialog.id));
        const top = open[open.length - 1];
        if (!top) return false;
        try { top.close(); } catch { /* ignore */ }
        return true;
    }
    function releasePosFullscreen() {
        holdPosFullscreen = false;
        if (embeddedInPosShell) {
            try { window.parent.closePosFullscreenLayer?.(); } catch { /* ignore */ }
            return;
        }
        if (document.fullscreenElement && document.exitFullscreen) {
            document.exitFullscreen().catch(() => { /* ignore */ });
        }
    }
    function isLeavingPosControl(target) {
        const link = target?.closest?.('a[href]');
        if (!link) return false;
        if (link.hasAttribute('data-exit-pos') || link.classList.contains('pos-menu-link')) return true;
        try {
            const url = new URL(link.href, location.href);
            if (url.origin !== location.origin) return true;
            return !/^\/pos\/?$/.test(url.pathname);
        } catch {
            return false;
        }
    }
    function leavePosViaLink(link) {
        releasePosFullscreen();
        if (embeddedInPosShell) {
            return true; // el padre cierra la capa; no navegar el iframe a /modulos
        }
        return false;
    }
    window.posMaintainFullscreen = maintainPosFullscreen;
    try { sessionStorage.removeItem('posForceFullscreen'); } catch { /* ignore */ }
    void enterPosFullscreen();
    // autofocus del input no siempre corre dentro del iframe de la capa F11
    function focusArticleOnOpen() {
        focusArticleField();
        requestAnimationFrame(() => focusArticleField());
        setTimeout(focusArticleField, 0);
        setTimeout(focusArticleField, 50);
        setTimeout(focusArticleField, 150);
    }
    focusArticleOnOpen();
    window.addEventListener('pageshow', focusArticleOnOpen);
    document.addEventListener('pointerdown', event => {
        if (isLeavingPosControl(event.target)) {
            const link = event.target.closest?.('a[href]');
            if (link && leavePosViaLink(link)) {
                event.preventDefault();
                event.stopPropagation();
            } else {
                releasePosFullscreen();
            }
            return;
        }
        maintainPosFullscreen();
    }, true);
    document.addEventListener('click', event => {
        if (!isLeavingPosControl(event.target)) return;
        const link = event.target.closest?.('a[href]');
        if (link && leavePosViaLink(link)) {
            event.preventDefault();
            event.stopPropagation();
        } else {
            releasePosFullscreen();
        }
    }, true);
    document.addEventListener('pointerup', event => {
        if (!isLeavingPosControl(event.target)) maintainPosFullscreen();
    }, true);
    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') {
            maintainPosFullscreen();
            return;
        }
        // Crítico: sin preventDefault el navegador sale de pantalla completa (F11).
        // En POS Escape solo cierra modales; nunca debe abandonar fullscreen.
        event.preventDefault();
        if (paymentDialogIsOpen()) {
            // pos-payments.js cierra pagos y vuelve al artículo.
            maintainPosFullscreen();
            return;
        }
        if (closeTopNonPaymentDialog()) {
            event.stopPropagation();
            focusArticleField();
        }
        maintainPosFullscreen();
    }, true);
    document.addEventListener('keyup', event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        maintainPosFullscreen();
        if (!paymentDialogIsOpen() && !document.querySelector('dialog[open]')) {
            focusArticleField();
        }
    }, true);
    // Siempre escuchar fullscreenchange: en iframe el padre sostiene F11, pero
    // avisamos igual para rearmar la capa si Escape la cortó.
    document.addEventListener('fullscreenchange', () => {
        if (embeddedInPosShell || holdPosFullscreen) maintainPosFullscreen();
    });
    window.addEventListener('focus', maintainPosFullscreen);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') maintainPosFullscreen();
    });
    function keepPosFullscreenOnInteraction() {
        maintainPosFullscreen();
    }
    const dialog = document.getElementById('customer-search');
    const nameInput = document.getElementById('customer-name');
    const resultList = document.getElementById('customer-results');
    const searchStatus = document.getElementById('customer-search-status');
    const paymentsButton = document.getElementById('show-pos-payments');
    let pendingSearch;

    function notifyForm(input) {
        input.dispatchEvent(new Event('input', {bubbles: true}));
    }

    function displayCustomer() {
        const option = customers.selectedOptions[0];
        documentInput.value = option?.dataset.document || '';
        document.getElementById('pos-customer-document').textContent = option?.dataset.document || '';
        document.getElementById('current-customer').textContent = option?.textContent.trim() || 'Consumidor final';
    }

    function selectCustomer(customer) {
        if (pendingSearch) pendingSearch.abort();
        while (customers.options.length > 1) customers.remove(1);
        if (customer) {
            const option = new Option(customer.nombre, customer.id, false, true);
            option.dataset.exento = customer.exento ? '1' : '0';
            option.dataset.priceList = customer.lista_precio ?? '';
            option.dataset.document = customer.documento ?? '';
            option.dataset.documentType = customer.tipo_documento ?? '';
            customers.add(option);
        } else if (initialCustomer) {
            const option = initialCustomer.cloneNode(true);
            customers.add(option);
            customers.value = option.value;
        } else {
            customers.value = '';
        }
        customerStatus.textContent = '';
        displayCustomer();
        notifyForm(customers);
        if (dialog.open) dialog.close();
        focusArticleField();
    }

    function showResults(records) {
        resultList.replaceChildren();
        searchStatus.textContent = records.length ? 'Seleccioná un cliente.' : 'No se encontraron clientes.';
        for (const customer of records) {
            const li = document.createElement('li');
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'secondary';
            button.textContent = [customer.nombre, customer.tipo_documento, customer.documento].filter(Boolean).join(' · ');
            button.addEventListener('click', () => selectCustomer(customer));
            li.append(button);
            resultList.append(li);
        }
        // Tras buscar con Enter, el foco queda en la primera fila encontrada.
        const first = resultList.querySelector('button');
        if (first) first.focus();
    }

    async function search(kind, value) {
        const byName = kind !== 'documento';
        const status = byName ? searchStatus : customerStatus;
        if (pendingSearch) pendingSearch.abort();
        if (byName) resultList.replaceChildren();
        if (value.length < (byName ? 2 : 1)) {
            status.textContent = byName ? 'Escribí al menos dos caracteres.' : 'Ingresá un número de documento.';
            return;
        }
        const controller = new AbortController();
        pendingSearch = controller;
        status.textContent = 'Buscando…';
        try {
            const response = await fetch(dialog.dataset.url, {
                method: 'POST',
                body: new URLSearchParams({csrf:pos.elements.csrf.value,[kind]:value}),
                signal: controller.signal
            });
            if (!response.ok || response.redirected) throw new Error();
            const {clientes} = await response.json();
            if (controller.signal.aborted) return;
            if (!byName && clientes.length === 1) return selectCustomer(clientes[0]);
            if (byName || clientes.length > 1) {
                if (!dialog.open) {
                    nameInput.value = '';
                    dialog.showModal();
                }
                showResults(clientes);
                customerStatus.textContent = '';
            } else {
                status.textContent = 'No se encontró un cliente con ese documento.';
            }
        } catch (error) {
            if (!controller.signal.aborted) status.textContent = 'No se pudo completar la búsqueda.';
        } finally {
            if (pendingSearch === controller) pendingSearch = undefined;
        }
    }

    let scanQueue = Promise.resolve();
    let pendingScans = 0;
    let pendingQuantity = null;

    function formatQty(value) {
        return Number(value).toLocaleString('es-PY', {maximumFractionDigits: 6});
    }

    function parseQuantityPrefix(value) {
        const trimmed = (value || '').trim();
        if (!trimmed.endsWith('*')) return null;
        const raw = trimmed.slice(0, -1).trim().replace(/\s+/g, '');
        if (!raw) return null;
        const normalized = raw.replace(',', '.');
        if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
        const qty = Number(normalized);
        if (!Number.isFinite(qty) || qty <= 0) return null;
        return qty;
    }

    function clearPendingQuantity(message) {
        pendingQuantity = null;
        if (message) scanStatus.textContent = message;
    }

    function pendingQuantityLabel() {
        if (pendingQuantity == null) return '';
        return 'Cantidad pendiente: ' + formatQty(pendingQuantity) + ' — escaneá o ingresá el artículo.';
    }

    function validateQuantityForUnit(article, qty) {
        const places = Number(article.decimales_cantidad ?? 3);
        const unit = article.unidad || 'la unidad';
        if (!Number.isFinite(qty) || qty <= 0) {
            return {ok: false, message: 'La cantidad debe ser mayor que cero.'};
        }
        const scale = 10 ** Math.max(0, places);
        const quantized = Math.round((qty + Number.EPSILON) * scale) / scale;
        if (quantized <= 0) {
            return {ok: false, message: 'La cantidad debe ser mayor que cero.'};
        }
        if (places <= 0) {
            if (Math.abs(qty - Math.round(qty)) > 1e-9) {
                return {
                    ok: false,
                    message: 'La unidad ' + unit + ' solo admite cantidades enteras. Se limpió la cantidad pendiente.',
                };
            }
            return {ok: true, qty: Math.round(qty)};
        }
        if (Math.abs(qty * scale - Math.round(qty * scale)) > 1e-6) {
            return {
                ok: false,
                message: 'La unidad ' + unit + ' admite hasta ' + places
                    + ' decimal' + (places === 1 ? '' : 'es') + '. Se limpió la cantidad pendiente.',
            };
        }
        return {ok: true, qty: quantized};
    }

    function scaleQuantity(article) {
        const places = article.decimales_cantidad ?? 3;
        if (article.balanza_cantidad != null && article.balanza_cantidad !== '') {
            const qty = Number(article.balanza_cantidad);
            return Number.isFinite(qty) && qty > 0 ? qty : null;
        }
        if (article.balanza_importe != null && article.balanza_importe !== '') {
            const amount = Number(article.balanza_importe);
            const listId = pos.elements.lista?.value;
            const price = (article.precios || []).find(item => String(item.lista) === String(listId))
                || (article.precios || [])[0];
            const unit = Number(price?.precio);
            if (!Number.isFinite(amount) || amount <= 0) return null;
            if (!Number.isFinite(unit) || unit <= 0) return null;
            const qty = amount / unit;
            const scale = 10 ** places;
            return Math.round((qty + Number.EPSILON) * scale) / scale;
        }
        return null;
    }

    function resolveArticleQuantity(article) {
        if (pendingQuantity != null) {
            const checked = validateQuantityForUnit(article, pendingQuantity);
            if (!checked.ok) {
                clearPendingQuantity(checked.message);
                return null;
            }
            clearPendingQuantity();
            return checked.qty;
        }
        const qty = scaleQuantity(article);
        if (article.balanza_tipo === 'importe' && qty == null) {
            scanStatus.textContent = 'Código de balanza leído, pero el artículo no tiene precio activo para calcular la cantidad.';
            return null;
        }
        if (article.balanza_tipo === 'peso' && qty == null) {
            scanStatus.textContent = 'Código de balanza inválido: peso cero o no reconocido.';
            return null;
        }
        if (qty != null) {
            const checked = validateQuantityForUnit(article, qty);
            if (!checked.ok) {
                scanStatus.textContent = checked.message;
                return null;
            }
            return checked.qty;
        }
        return 1;
    }

    function addBarcode() {
        const value = scan.value.trim();
        if (!value) return;
        const prefixed = parseQuantityPrefix(value);
        if (prefixed != null) {
            scan.value = '';
            scan.focus();
            pendingQuantity = prefixed;
            scanStatus.textContent = pendingQuantityLabel();
            return;
        }
        scan.value = '';
        scan.focus();
        pendingScans++;
        scanStatus.textContent = 'Buscando artículo…';
        const code = value;
        scanQueue = scanQueue.then(async () => {
            try {
                const [article] = await articlePicker.lookup(code, true);
                if (article) {
                    const qty = resolveArticleQuantity(article);
                    if (qty == null) return;
                    await addArticle(article, qty);
                } else {
                    if (pendingQuantity != null) {
                        clearPendingQuantity('No se encontró un artículo activo con ese código. Se limpió la cantidad pendiente.');
                    } else {
                        scanStatus.textContent = 'No se encontró un artículo activo con ese código.';
                    }
                }
            } catch {
                if (pendingQuantity != null) {
                    clearPendingQuantity('No se pudo buscar el artículo. Se limpió la cantidad pendiente.');
                } else {
                    scanStatus.textContent = 'No se pudo buscar el artículo.';
                }
            } finally {
                pendingScans--;
            }
        });
    }

    const valeDialog = document.getElementById('pos-vale-beneficiario');
    const valeInput = document.getElementById('pos-vale-beneficiario-input');
    const valeStatus = document.getElementById('pos-vale-beneficiario-status');
    const VALE_DEFAULT = valeDialog?.dataset.defaultBeneficiario
        || 'Innominado (Confirma antes de usar)';
    const VALE_GRUPO = valeDialog?.dataset.valeGrupo || '';

    function isOccasionalCustomer() {
        const occasional = String(valeDialog?.dataset.occasionalClient || '');
        const current = String(customers.value || '');
        if (!current) return true;
        if (occasional && current === occasional) return true;
        const option = customers.selectedOptions[0];
        const label = (option?.textContent || '').trim().toLowerCase();
        // El cliente ocasional suele llamarse "Consumidor Final" / "Consumidor final".
        if (label.startsWith('consumidor final')) return true;
        return false;
    }

    function isValeComprasArticle(article) {
        if (!article) return false;
        if (article.vale_compras === true || article.vale_compras === 1
            || article.vale_compras === '1' || article.vale_compras === 'true') {
            return true;
        }
        const grupo = article.grupo;
        const configured = VALE_GRUPO || article.vale_grupo || '';
        if (!configured || grupo == null || grupo === '') return false;
        return String(grupo) === String(configured);
    }

    async function resolveValeComprasArticle(article) {
        // Confirmación en servidor: no confiar solo en el flag del buscador.
        const checkUrl = valeDialog?.dataset.valeCheckUrl;
        if (checkUrl && article?.id) {
            try {
                const url = new URL(checkUrl, location.href);
                url.searchParams.set('articulo', String(article.id));
                const response = await fetch(url, {cache: 'no-store'});
                if (response.ok) {
                    const data = await response.json();
                    if (data && data.ok) {
                        article.vale_compras = Boolean(data.vale_compras);
                        if (data.grupo_articulo != null) article.grupo = data.grupo_articulo;
                        if (data.grupo_vales != null) article.vale_grupo = data.grupo_vales;
                        return Boolean(data.vale_compras);
                    }
                }
            } catch (error) {
                console.warn('No se pudo verificar si el artículo es vale de compras.', error);
            }
        }
        return isValeComprasArticle(article);
    }

    function askValeBeneficiary() {
        if (!valeDialog || !valeInput) {
            return Promise.resolve(VALE_DEFAULT);
        }
        if (valeStatus) {
            valeStatus.hidden = true;
            valeStatus.textContent = '';
        }
        valeInput.value = VALE_DEFAULT;
        return new Promise(resolve => {
            let settled = false;
            const finish = (value) => {
                if (settled) return;
                settled = true;
                valeDialog.removeEventListener('close', onClose);
                valeDialog.removeEventListener('cancel', onCancel);
                resolve(value);
            };
            const onClose = () => {
                if (valeDialog.returnValue === 'accept') {
                    finish((valeInput.value || '').trim() || VALE_DEFAULT);
                } else {
                    finish(null);
                    focusArticleField();
                }
            };
            const onCancel = (event) => {
                // Escape: cancela y vuelve al campo artículo sin salir de F11.
                event.preventDefault();
                maintainPosFullscreen();
                try { valeDialog.close('cancel'); } catch { /* ignore */ }
                maintainPosFullscreen();
                queueMicrotask(() => maintainPosFullscreen());
            };
            valeDialog.addEventListener('close', onClose);
            valeDialog.addEventListener('cancel', onCancel);
            try {
                if (typeof valeDialog.showModal === 'function') {
                    if (!valeDialog.open) valeDialog.showModal();
                } else if (!valeDialog.open) {
                    valeDialog.setAttribute('open', '');
                }
            } catch (error) {
                console.warn('No se pudo abrir el diálogo de beneficiario del vale.', error);
                finish(null);
                focusArticleField();
                return;
            }
            queueMicrotask(() => {
                valeInput.focus();
                valeInput.select();
            });
        });
    }

    function blockOccasionalValeSale() {
        const message = 'No se pueden vender vales de compras a Consumidor final. Seleccioná un cliente identificado.';
        if (valeDialog?.open) {
            try { valeDialog.close('cancel'); } catch { /* ignore */ }
        }
        scanStatus.textContent = message;
        scanStatus.classList.add('pos-payment-alert');
        showSaleError(message);
        focusArticleField();
    }

    async function addArticle(article, quantityToAdd = 1) {
        let beneficiary = null;
        const isVale = await resolveValeComprasArticle(article);
        if (isVale) {
            // Primero el control de cliente: nunca abrir Beneficiario si es Consumidor final.
            if (isOccasionalCustomer()) {
                blockOccasionalValeSale();
                return;
            }
            scanStatus.classList.remove('pos-payment-alert');
            beneficiary = await askValeBeneficiary();
            if (beneficiary == null) {
                scanStatus.textContent = 'Venta de vale cancelada.';
                focusArticleField();
                return;
            }
            // Por si el cliente cambió a ocasional mientras el diálogo estaba abierto.
            if (isOccasionalCustomer()) {
                blockOccasionalValeSale();
                return;
            }
        }
        const rows = Array.from(pos.querySelectorAll('#articles .article'));
        // Cada carga de vale pide beneficiario: no acumular en la misma línea si ya tiene otro.
        let row = null;
        if (!isVale) {
            row = rows.find(entry => entry.querySelector('[name="articulo"]').value === String(article.id));
        } else {
            row = rows.find(entry => {
                const same = entry.querySelector('[name="articulo"]').value === String(article.id);
                const current = (entry.querySelector('[name="vale_beneficiario"]')?.value || '').trim();
                return same && current === (beneficiary || VALE_DEFAULT);
            });
        }
        if (!row) {
            row = rows.find(entry => !entry.querySelector('[name="articulo"]').value && !entry.querySelector('[name="cantidad"]').value);
        }
        if (!row) {
            if (rows.length >= 200) {
                scanStatus.textContent = 'La factura admite hasta 200 líneas.';
                return;
            }
            add('articles');
            row = document.getElementById('articles').lastElementChild;
        }
        const articleField = row.querySelector('[name="articulo"]');
        const quantity = row.querySelector('[name="cantidad"]');
        const places = isVale ? 0 : (article.decimales_cantidad ?? 3);
        const added = Number(quantityToAdd);
        const next = (Number(quantity.value) || 0) + (Number.isFinite(added) && added > 0 ? added : 1);
        quantity.value = String(places <= 0 ? Math.round(next) : next.toFixed(places));
        if (article.balanza_codigo) {
            article = {...article, barras: article.balanza_codigo};
        }
        articlePicker.assign(articleField, article);
        const beneficiaryField = row.querySelector('[name="vale_beneficiario"]');
        if (beneficiaryField) {
            beneficiaryField.value = isVale ? (beneficiary || VALE_DEFAULT) : '';
        }
        const mode = article.balanza_tipo === 'peso' ? 'peso'
            : article.balanza_tipo === 'importe' ? 'importe' : null;
        const detail = mode
            ? ` · Balanza ${mode}` + (article.balanza_importe ? ` ${article.balanza_importe}` : '')
            : '';
        const valeDetail = isVale ? ` · Vale: ${beneficiary || VALE_DEFAULT}` : '';
        scanStatus.classList.remove('pos-payment-alert');
        scanStatus.textContent = (row.dataset.articleError || article.codigo + ' · ' + article.nombre
            + ' · Cantidad ' + formatQty(quantity.value) + detail + valeDetail);
        focusArticleField();
    }

    function openArticles() {
        articlePicker.open(async article => {
            scan.value = '';
            const qty = resolveArticleQuantity(article);
            if (qty == null) {
                focusArticleField();
                return;
            }
            await addArticle(article, qty);
            focusArticleField();
        }, scan);
    }

    function keyboardResults(modal,input,list) {
        modal.addEventListener('keydown',event => {
            const buttons = [...list.querySelectorAll('button')];
            const index = buttons.indexOf(document.activeElement);
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const next = event.key === 'ArrowDown' ? index+1 : index === -1 ? buttons.length-1 : index-1;
                (buttons[next] || input).focus();
            }
        });
    }

    document.getElementById('find-article').addEventListener('click',openArticles);
    keyboardResults(dialog,nameInput,resultList);

    function enter(input, action) {
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter' && !event.isComposing) {
                event.preventDefault();
                action();
            }
        });
    }

    const findDocument = () => search('documento', documentInput.value.trim());
    const findName = () => search('parcial', nameInput.value.trim());
    enter(scan, addBarcode);
    enter(documentInput, findDocument);
    enter(nameInput, findName);
    document.getElementById('find-document').addEventListener('click', findDocument);
    document.getElementById('find-name').addEventListener('click', () => {
        if (pendingSearch) pendingSearch.abort();
        resultList.replaceChildren();
        searchStatus.textContent = '';
        nameInput.value = '';
        dialog.showModal();
        nameInput.focus();
    });
    document.getElementById('search-customer-name').addEventListener('click', findName);
    document.getElementById('close-customer-search').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
        if (pendingSearch) pendingSearch.abort();
        focusArticleField();
    });
    document.getElementById('clear-customer').addEventListener('click', () => selectCustomer(null));

    const createDialog = document.getElementById('pos-create-customer');
    const createForm = document.getElementById('pos-create-customer-form');
    const createStatus = document.getElementById('pos-create-customer-status');
    const createDocType = document.getElementById('pos-new-doc-type');
    const createExempt = document.getElementById('pos-new-exempt');
    function syncCreateExempt() {
        createExempt.value = createDocType.value === 'Diplomático' ? 'Sí' : 'No';
    }
    function openCreateCustomer() {
        createStatus.textContent = '';
        createForm.reset();
        createDocType.value = 'RUC';
        syncCreateExempt();
        createDialog.showModal();
        document.getElementById('pos-new-document').focus();
    }
    function closeCreateCustomer() {
        if (createDialog.open) createDialog.close();
        focusArticleField();
    }
    createDialog.addEventListener('close', () => focusArticleField());
    createDocType.addEventListener('change', syncCreateExempt);
    document.getElementById('create-customer').addEventListener('click', openCreateCustomer);
    document.getElementById('close-create-customer').addEventListener('click', closeCreateCustomer);
    document.getElementById('cancel-create-customer').addEventListener('click', closeCreateCustomer);
    createForm.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || event.isComposing) return;
        event.preventDefault();
    });
    createForm.addEventListener('submit', event => event.preventDefault());
    async function saveCreateCustomer() {
        if (!createForm.reportValidity()) return;
        createStatus.textContent = 'Guardando…';
        const body = new URLSearchParams(new FormData(createForm));
        body.set('csrf', pos.elements.csrf.value);
        try {
            const response = await fetch(createDialog.dataset.url, {
                method: 'POST',
                headers: {Accept: 'application/json'},
                body
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok) {
                createStatus.textContent = payload.error || 'No se pudo crear el cliente.';
                return;
            }
            selectCustomer(payload.cliente);
            if (payload.cliente?.aviso) scanStatus.textContent = payload.cliente.aviso;
            closeCreateCustomer();
        } catch {
            createStatus.textContent = 'No se pudo crear el cliente.';
        }
    }
    document.getElementById('save-create-customer').addEventListener('click', saveCreateCustomer);
    const confirmStatus = document.getElementById('pos-confirm-status');
    const validationDialog = document.querySelector('[data-pos-validation-dialog]');
    let confirmingSale = false;
    function showConfirmStatus(message) {
        if (confirmStatus) confirmStatus.textContent = message || '';
        if (scanStatus && message) scanStatus.textContent = message;
    }
    function showSaleError(message) {
        showConfirmStatus(message);
        if (validationDialog) {
            const text = validationDialog.querySelector('p');
            if (text) text.textContent = message;
            if (!validationDialog.open) validationDialog.showModal();
            const paymentIssue = /cup[oó]n|transacci[oó]n|cheque|pago|referencia/i.test(message || '');
            if (paymentIssue) {
                validationDialog.addEventListener('close', () => {
                    document.getElementById('show-pos-payment-review')?.click();
                }, {once: true});
            }
        }
    }
    function setConfirmEnabled(enabled) {
        document.getElementById('confirm-pos-sale')?.toggleAttribute('disabled', !enabled);
    }

    pos.addEventListener('invalid', event => {
        const details = event.target.closest('details');
        if (details) details.open = true;
        showConfirmStatus('Completá ' + (event.target.labels?.[0]?.textContent || event.target.name || 'los datos requeridos') + '.');
    }, true);
    pos.addEventListener('submit', async event => {
        event.preventDefault();
        if (confirmingSale) return;
        if (pendingScans || pos.querySelector('.article[data-article-error]:not([data-article-error=""])')) {
            showConfirmStatus(pendingScans ? 'Esperá a que termine la búsqueda del artículo.'
                : 'Revisá los artículos sin precio antes de confirmar.');
            scan.focus();
            return;
        }
        const hasArticles = [...pos.querySelectorAll('.article')].some(row =>
            !row.hidden && row.querySelector('[name="articulo"]')?.value);
        if (!hasArticles) {
            showConfirmStatus('Agregá al menos un artículo antes de confirmar.');
            scan.focus();
            return;
        }
        if (Number(pos.dataset.balance) !== 0) {
            showConfirmStatus('Completá los pagos hasta cubrir el total (F8).');
            if (!paymentsButton.hidden) paymentsButton.click();
            return;
        }
        const selectedDocument = customers.selectedOptions[0]?.dataset.document || '';
        if (pendingSearch || documentInput.value.trim() !== selectedDocument) {
            showConfirmStatus('Buscá y seleccioná el cliente, o dejá Consumidor final.');
            customerStatus.textContent = 'Buscá y seleccioná el cliente, o elegí Consumidor final.';
            documentInput.closest('details').open = true;
            documentInput.focus();
            return;
        }
        confirmingSale = true;
        showConfirmStatus('Guardando y aprobando venta…');
        setConfirmEnabled(false);
        try {
            const response = await fetch(pos.action || window.location.href, {
                method: 'POST',
                headers: {Accept: 'application/json'},
                body: new FormData(pos, event.submitter || undefined),
            });
            const type = response.headers.get('Content-Type') || '';
            if (response.redirected || !type.includes('application/json')) {
                showSaleError('No se pudo confirmar la venta. Verificá que tu sesión siga activa e intentá nuevamente.');
                return;
            }
            const result = await response.json().catch(() => ({}));
            if (!response.ok) {
                showSaleError(result.error || 'Revisá los datos de la venta. No se aprobó ni se cerró.');
                return;
            }
            if (result.pos_guardada) {
                showSaleSaved(result.pos_guardada);
                return;
            }
            if (result.url) {
                window.location.assign(result.url);
                return;
            }
            showSaleError('No se pudo confirmar la venta. Intentá nuevamente.');
        } catch {
            showSaleError('No se pudo confirmar la venta. Verificá la conexión e intentá nuevamente.');
        } finally {
            confirmingSale = false;
            setConfirmEnabled(true);
            if (confirmStatus && /Guardando/.test(confirmStatus.textContent || '')) {
                confirmStatus.textContent = '';
            }
        }
    });
    pos.addEventListener('input', () => {
        paymentsButton.hidden = document.getElementById('payment-panel').hidden;
        if (confirmStatus) confirmStatus.textContent = '';
    });
    document.addEventListener('keydown', event => {
        if (document.querySelector('dialog[open]') || event.altKey || event.metaKey || event.repeat || event.isComposing) return;
        if ((event.ctrlKey && event.key === 'Enter') ||
            (event.key === 'Enter' && event.target?.id === 'confirm-pos-sale')) {
            event.preventDefault();
            if (!pendingSearch) pos.requestSubmit(document.getElementById('confirm-pos-sale'));
            return;
        }
        if (event.ctrlKey || event.shiftKey) return;
        const actions = {
            F2:() => scan.focus(),
            F3:openArticles,
            F4:() => document.getElementById('find-name').click(),
            F5:openCreateCustomer,
            F8:() => paymentsButton.click(),
            F9:() => document.getElementById('show-pos-payment-review')?.click()
        };
        if (actions[event.key]) {
            event.preventDefault();
            actions[event.key]();
        }
    });
    paymentsButton.hidden = document.getElementById('payment-panel').hidden;
    displayCustomer();
    syncCreateExempt();

    const savedDialog = document.getElementById('pos-sale-saved');
    let savedCloseBound = false;

    function closeOpenPosDialogs() {
        for (const id of ['pos-payments', 'pos-payment-types', 'pos-payment-review', 'pos-payment-delete-confirm', 'customer-search', 'pos-create-customer', 'article-search']) {
            const openDialog = document.getElementById(id);
            if (openDialog?.open) openDialog.close();
        }
    }

    function resetPosForNextSale() {
        closeOpenPosDialogs();
        document.getElementById('articles')?.replaceChildren();
        document.getElementById('payments')?.replaceChildren();
        if (pos.elements.solicitud && window.crypto?.randomUUID) {
            pos.elements.solicitud.value = crypto.randomUUID();
        }
        selectCustomer(null);
        if (scan) scan.value = '';
        if (scanStatus) scanStatus.textContent = '';
        if (confirmStatus) confirmStatus.textContent = '';
        pos.classList.remove('payments-open');
        paymentsButton.hidden = document.getElementById('payment-panel')?.hidden ?? true;
        pos.dispatchEvent(new Event('input', {bubbles: true}));
        const cleanUrl = savedDialog?.dataset.nextUrl || '/pos';
        if (window.location.pathname + window.location.search !== cleanUrl) {
            try { history.replaceState(null, '', cleanUrl); } catch { /* ignore */ }
        }
        focusArticleField();
        void enterPosFullscreen();
        keepPosFullscreenOnInteraction();
    }

    function bindSavedClose() {
        if (!savedDialog || savedCloseBound) return;
        savedCloseBound = true;
        savedDialog.addEventListener('close', () => {
            // Sin navegación: recargar /pos sale de F11. Se reinicia la venta en la misma página.
            resetPosForNextSale();
        });
    }

    function showSaleSaved(info) {
        if (!savedDialog) return;
        bindSavedClose();
        const title = document.getElementById('pos-sale-saved-title');
        const number = document.getElementById('pos-sale-saved-number');
        const changeLine = document.getElementById('pos-sale-saved-change');
        try {
            const success = sessionStorage.getItem('posMensajeExito');
            sessionStorage.removeItem('posMensajeExito');
            if (title) title.textContent = success || 'Factura confirmada';
            const raw = sessionStorage.getItem('posUltimoVuelto');
            sessionStorage.removeItem('posUltimoVuelto');
            if (changeLine) {
                changeLine.hidden = true;
                changeLine.toggleAttribute('hidden', true);
                changeLine.textContent = '';
                if (raw) {
                    const data = JSON.parse(raw);
                    if (data?.texto) {
                        changeLine.hidden = false;
                        changeLine.toggleAttribute('hidden', false);
                        changeLine.innerHTML = '<strong>Último vuelto:</strong> ' + data.texto;
                    }
                }
            }
        } catch {
            if (title) title.textContent = 'Factura confirmada';
        }
        if (number && info?.numero != null) number.textContent = String(info.numero);
        if (!savedDialog.open) savedDialog.showModal();
        document.getElementById('pos-sale-saved-accept')?.focus();
        void enterPosFullscreen();
    }

    if (savedDialog?.dataset.openOnLoad === '1') {
        showSaleSaved({
            numero: document.getElementById('pos-sale-saved-number')?.textContent || ''
        });
    }
})();