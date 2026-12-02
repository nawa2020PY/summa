const form = document.querySelector('#document');
const prices = new Map();
const fiscalRows = new WeakMap();
const fiscalContainer = document.getElementById('purchase-fiscal-lines');
const purchaseAccounting = document.getElementById('purchase-accounting-context');
let datedDiscounts = null;
function rememberPrices(items) {
    for (const item of items) prices.set(item.lista + ':' + item.articulo, item);
}
rememberPrices(JSON.parse(document.querySelector('#prices').textContent));
const saleList = form.elements.lista;
const invoiceCurrency = form.elements.moneda;
const traditionalSale = Boolean(form.elements.tipo_venta);
const creditNote = form.hasAttribute('data-credit-invoice-balance');
const supplierNote = form.hasAttribute('data-supplier-note');

function updateSupplierNoteRow(row, fiscal) {
    const reference = fiscal.querySelector('[name="renglon_factura_origen"]');
    if (!reference) return;
    const article = row.querySelector('[name="articulo"]').value;
    const commercial = fiscal.querySelector('[name="tipo_renglon_nc"]').value === 'descuento';
    for (const option of reference.options) {
        if (option.value) option.hidden = option.disabled = !commercial && option.dataset.article !== article;
    }
    if (reference.selectedOptions[0]?.disabled) reference.value = '';
    if (!reference.value) {
        const matches = [...reference.options].filter(option => option.value && !option.disabled);
        if (matches.length === 1) reference.value = matches[0].value;
    }
    const selected = reference.selectedOptions[0];
    fiscal.querySelector('[data-nc-tax]').value = selected?.dataset.tax == null ? '' : String(Number(selected.dataset.tax));
    fiscal.querySelector('[data-nc-center]').value = selected?.dataset.center || '';
}
let appliedCurrency = invoiceCurrency.value;
let automaticList = '';
let manualList = (form.hasAttribute('data-editing-sale') || form.hasAttribute('data-order-sale')) ? saleList.value : '';
let manualCurrency = traditionalSale ? "" : invoiceCurrency.value;

function applyPriceList() {
    if (!saleList) return;
    const customer = form.elements.cliente.selectedOptions[0];
    const configuredIds = [customer?.dataset.priceList, form.dataset.defaultList];
    const configured = configuredIds.map(id => Array.from(saleList.options).find(option => option.value && option.value === id))
        .find(Boolean);
    if (traditionalSale && (manualList || manualCurrency)) {
        saleList.value = manualList;
        invoiceCurrency.value = saleList.selectedOptions[0]?.dataset.currency || manualCurrency;
    } else if (configured) {
        saleList.value = automaticList = configured.value;
        invoiceCurrency.value = configured.dataset.currency;
    } else if (automaticList) {
        saleList.value = manualList;
        invoiceCurrency.value = manualCurrency;
        automaticList = '';
    }
    for (const option of invoiceCurrency.options) {
        option.disabled = !traditionalSale && Boolean(configured && option.value !== invoiceCurrency.value);
    }
    if (invoiceCurrency.value !== appliedCurrency) {
        for (const input of form.querySelectorAll('#payments input,#payments select')) input.value = '';
        appliedCurrency = invoiceCurrency.value;
    }
}
const quoteContext = document.getElementById('invoice-rate-context');
const invoiceQuotes = quoteContext ? JSON.parse(quoteContext.textContent) : null;
const quoteFormatter = new Intl.NumberFormat('es-PY', {maximumFractionDigits: 8});
const originRateInput = document.getElementById('invoice-exchange-rate');
const secondaryRateInput = document.getElementById('invoice-secondary-rate');
let quoteCurrency;
let quoteRequest;

function showInvoiceRates(origin, secondary, empty) {
    const format = value => value ? quoteFormatter.format(Number(value)) : empty;
    originRateInput.value = format(origin);
    secondaryRateInput.value = format(secondary);
}

async function reloadInvoiceRates(currency) {
    quoteRequest?.abort();
    const controller = new AbortController();
    quoteRequest = controller;
    showInvoiceRates(null, null, 'Consultando…');
    try {
        const url = new URL(quoteContext.dataset.url, window.location.href);
        if (form.elements.emision?.value) url.searchParams.set("fecha", form.elements.emision.value);
        const response = await fetch(url, {signal: controller.signal, cache: 'no-store'});
        if (!response.ok) throw new Error('Cotización no disponible');
        const {rates, secondary} = await response.json();
        if (quoteRequest === controller) showInvoiceRates(rates[currency], rates[secondary], 'Sin tasa activa');
    } catch {
        if (!controller.signal.aborted) showInvoiceRates(null, null, 'No se pudo consultar');
    }
}

function refreshInvoiceRates() {
    if (!invoiceQuotes) return;
    const visible = !form.elements.tipo_compra || form.elements.tipo_compra.value === 'Factura';
    for (const field of form.querySelectorAll('[data-invoice-quote]')) field.hidden = !visible;
    const currency = invoiceCurrency.value;
    if (currency === quoteCurrency) return;
    const initial = quoteCurrency === undefined;
    quoteCurrency = currency;
    const {rates, secondary, saved} = invoiceQuotes;
    const viewing = form.hasAttribute('data-viewing');
    if (viewing || (initial && saved?.preserve && saved.currency === currency)) {
        showInvoiceRates(saved?.origin, saved?.secondary, '—');
    } else if (initial) {
        showInvoiceRates(rates[currency], rates[secondary], 'Sin tasa activa');
    } else {
        form.elements.recotizar_moneda.value = '1';
        void reloadInvoiceRates(currency);
    }
}
invoiceCurrency.addEventListener('change', refreshInvoiceRates);
form.elements.emision?.addEventListener('change', () => {
    if (!invoiceQuotes || form.hasAttribute('data-viewing')) return;
    form.elements.recotizar_moneda.value = '1';
    void reloadInvoiceRates(invoiceCurrency.value);
});

function refresh() {
    let total = 0, discountTotal = 0;
    let missingPrice = false;
    let units = 0, tax = 0, visibleLines = 0;
    const quick = form.classList.contains("quick-pos");
    applyPriceList();
    refreshInvoiceRates();
    const condition = form.elements.condicion?.value || form.dataset.condition;
    const term = form.elements.termino_pago;
    if (term) {
        const needsTerm = condition !== 'Contado';
        document.getElementById('term-field').hidden = !needsTerm && !document.getElementById('sale-client-ruc');
        term.disabled = !needsTerm;
        term.required = needsTerm;
        for (const option of term.options) {
            option.hidden = option.disabled = Boolean(option.value && option.dataset.condition !== condition);
        }
        if (term.selectedOptions[0]?.disabled) term.value = '';
    }
    const paymentPanel = document.getElementById('payment-panel');
    const isPurchase = Boolean(document.getElementById('purchase-terms'));
    const creditInvoiceBalance = Number(form.dataset.creditInvoiceBalance || 0);
    let hasPayments = supplierNote || condition === 'Contado';
    const selected = form.elements.moneda.selectedOptions[0];
    const code = selected?.dataset.code ?? 'PYG';
    const places = Number(selected?.dataset.precision ?? 0);
    const scale = 10 ** places;
    const credits = form.elements.credito_proveedor_aplicado;
    const appliedSupplierCredit = form.elements.importe_credito_proveedor;
    if (credits && !form.hasAttribute('data-viewing')) {
        appliedSupplierCredit.step = 1 / scale;
        for (const option of credits.options) {
            if (option.value) option.hidden = option.disabled = option.dataset.supplier !== form.elements.proveedor.value ||
                option.dataset.currency !== invoiceCurrency.value;
        }
        if (credits.selectedOptions[0]?.disabled) credits.value = '';
        if (!credits.value) appliedSupplierCredit.value = '';
    }
    const formatMoney = value => numericPrecision.format(value, places);
    const rounded = value => Math.round((value + Number.EPSILON) * scale) / scale;
    for (const menu of form.querySelectorAll('select[name="lista"],select[name="tipo_pago"]')) {
        for (const option of menu.options) {
            const editableSaleList = menu === saleList && traditionalSale;
            const unavailable = option.value && option.dataset.currency !== selected?.value;
            const automatic = menu === saleList && automaticList && option.value !== automaticList;
            option.disabled = option.hidden = !editableSaleList && Boolean(unavailable || automatic);
        }
        if (menu.selectedOptions[0]?.disabled) menu.value = '';
    }
    for (const input of form.querySelectorAll('[name="costo"],[name="importe"]')) {
        input.step = 1 / scale;
        if (input.name === 'importe') input.min = 1 / scale;
    }
    const list = form.elements.lista;
    const exempt = form.elements.cliente?.selectedOptions[0]?.dataset.exento === '1';
    document.querySelector('#tax-status').hidden = !exempt;
    for (const row of form.querySelectorAll('.article')) {
        const articleInput = row.querySelector('[name="articulo"]');
        const article = articleInput.value;
        const cost = row.querySelector('[name="costo"]');
        let percentage = 0, taxRate = 0;
        if (list) {
            const price = prices.get(list.value + ':' + article);
            cost.value = price && exempt
                ? rounded(Number(price.precio) * 100 / (100 + Number(price.iva)))
                : price?.precio ?? '';
            percentage = Number(datedDiscounts ? datedDiscounts[article] ?? 0 : price?.porcentaje ?? 0);
            taxRate = exempt ? 0 : Number(price?.iva ?? 0);
            const invalid = Boolean(article && list.value && !price);
            missingPrice ||= invalid;
            if (article) row.querySelector('[data-article-code]')?.setCustomValidity(
                invalid ? 'Este artículo no tiene precio activo en la lista.' : '');
            row.dataset.articleError = invalid ? 'Este artículo no tiene precio activo en la lista.' : '';
        }
        if (creditNote) taxRate = Number(articleInput.dataset.tax ?? 0);
        const qty = Number(row.querySelector('[name="cantidad"]').value);
        const gross = rounded(Number(cost.value) * qty);
        const discount = rounded(gross * percentage / 100);
        const net = gross - discount;
        total += net;
        discountTotal += discount;
        tax += rounded(net * taxRate / (100 + taxRate));
        const purchaseTotal = row.querySelector('.purchase-line-total');
        if (purchaseTotal) purchaseTotal.textContent = article && cost.value ? formatMoney(gross) : '';
        const fiscal = fiscalRows.get(row);
        if (fiscal) {
            updateSupplierNoteRow(row, fiscal);
            fiscal.querySelector('[data-fiscal-code]').textContent = article ? articleInput.dataset.code : '';
            fiscal.querySelector('[data-fiscal-name]').textContent = article ? articleInput.dataset.description : '';
        }
        const rowDiscount = row.querySelector('.sale-line-discount');
        if (rowDiscount) rowDiscount.textContent = article ? numericPrecision.format(percentage, 2) + ' %' : '';
        const rowTotal = row.querySelector('.sale-line-total');
        if (rowTotal) rowTotal.textContent = article && cost.value ? formatMoney(net) : '';
        if (quick) {
            row.hidden = !article;
            if (article) {
                row.querySelector('.pos-line-code').textContent = articleInput.dataset.code;
                row.querySelector('.pos-line-name').textContent = articleInput.dataset.description;
                row.querySelector('.pos-line-unit').textContent = articleInput.dataset.unit;
                row.querySelector('.pos-line-discount').textContent = formatMoney(discount);
                row.querySelector('.pos-line-total').textContent = formatMoney(net);
                units += qty;
                visibleLines++;
            }
        }
    }
    let creditUpdatesStock = false;
    for (const row of form.querySelectorAll('.credit')) {
        const original = Number(row.dataset.qty);
        const previous = Number(row.dataset.used);
        const quantity = Number(row.querySelector('.qty').value);
        const proportional = amount => rounded(Number(amount) * (previous + quantity) / original)
            - rounded(Number(amount) * previous / original);
        const net = proportional(row.dataset.total);
        const discount = proportional(row.dataset.discount);
        total += net;
        discountTotal += discount;
        tax += proportional(row.dataset.tax);
        row.querySelector('[data-credit-discount]').textContent = formatMoney(discount);
        row.querySelector('[data-credit-total]').textContent = formatMoney(net);
        creditUpdatesStock ||= quantity > 0 && Boolean(row.querySelector('input[type="checkbox"]:checked'));
    }
    const creditStock = document.getElementById('credit-stock');
    if (creditStock) creditStock.checked = creditUpdatesStock;
    const appliedCredit = Math.min(total, creditInvoiceBalance);
    const appliedField = document.getElementById('credit-applied');
    if (appliedField) appliedField.value = code + ' ' + formatMoney(appliedCredit);
    if (creditNote && creditInvoiceBalance > 0) hasPayments = rounded(total - appliedCredit) > 0;
    const creditDue = document.getElementById('credit-due');
    if (creditDue && condition === 'Contado') creditDue.value = form.elements.emision.value;
    const restoreLines = document.getElementById('restore-credit-lines');
    if (restoreLines) restoreLines.hidden = !form.querySelector('.credit[hidden]');
    paymentPanel.hidden = !isPurchase && !hasPayments;
    if (isPurchase) document.querySelector('[data-add="payments"]')?.toggleAttribute('hidden', !hasPayments);
    if (isPurchase && !hasPayments) document.getElementById('payments').replaceChildren();
    for (const control of paymentPanel.querySelectorAll('input,select,button')) control.disabled = !hasPayments;
    document.querySelector('#price-warning').hidden = !missingPrice;
    for (const row of paymentPanel.querySelectorAll('.payment-line.line')) {
        const type = row.querySelector('[name="tipo_pago"]');
        const reference = row.querySelector('[name="referencia"]');
        if (!type || !reference) continue;
        const needsVoucher = type.selectedOptions[0]?.dataset.requiereCupon === '1';
        const needsTransaction = type.selectedOptions[0]?.dataset.requiereTransaccion === '1';
        reference.required = needsVoucher || needsTransaction;
        reference.placeholder = needsTransaction ? 'N.º de transacción' : needsVoucher ? 'N.º de cupón' : '';
    }
    const paid = [...paymentPanel.querySelectorAll('.payment-line.line')].reduce((sum, row) => {
        const type = row.querySelector('[name="tipo_pago"]');
        const amount = row.querySelector('[name="importe"]');
        return sum + (type.value && !type.disabled && !amount.disabled ? Math.round(Number(amount.value) * scale) : 0);
    }, 0) / scale;
    const supplierCredit = credits?.value ? Number(appliedSupplierCredit.value || 0) : 0;
    form.dataset.balance = (Math.round(total * scale) - Math.round(appliedCredit * scale)
        - Math.round(paid * scale) - Math.round(supplierCredit * scale)) / scale;
    form.dataset.total = total;
    form.dataset.scale = scale;
    form.dataset.amountStep = 1 / scale;
    form.dataset.currencyCode = code;
    const storedPurchase = isPurchase && form.hasAttribute('data-viewing');
    const taxField = document.getElementById('sale-included-tax');
    if (taxField) taxField.value = code + ' ' + formatMoney(rounded(tax));
    const discountField = document.getElementById('sale-discount-total');
    if (discountField) discountField.value = code + ' ' + formatMoney(rounded(discountTotal));
    const totalField = document.getElementById('total');
    if (totalField.tagName === "INPUT") {
        if (!storedPurchase) totalField.value = code + ' ' + formatMoney(total);
    } else {
        totalField.textContent = code + ' ' + formatMoney(total);
    }
    if (quick) {
        document.querySelector('#pos-empty-lines').hidden = visibleLines > 0;
        document.querySelector('#pos-units').textContent = numericPrecision.format(units, Math.min(3, String(units).split(".")[1]?.length || 0));
        document.querySelector('#pos-tax').textContent = code + ' ' + formatMoney(tax);
        document.querySelector('#pos-current-list').textContent = saleList.value
            ? saleList.selectedOptions[0].textContent : 'Sin lista asignada';
        document.querySelector('#pos-balance-label').textContent = Number(form.dataset.balance) < 0 ? 'Excedente' : 'Saldo pendiente';
        const registered = Array.from(document.querySelectorAll('#payments .line')).filter(row => {
            return !row.querySelector('select').disabled && row.querySelector('select').value;
        });
        document.querySelector('#pos-payment-summary').textContent = 'Pagos · ' + (registered.length
            ? registered.map(row => row.querySelector('select').selectedOptions[0].textContent + ' ' + code + ' ' + formatMoney(Number(row.querySelector('[name="importe"]').value))).join(' · ')
                + ' · Ver / quitar'
            : 'Sin pagos registrados · Ver / quitar');
    }
    numericPrecision.refresh(form);
    if (storedPurchase) return;
    const pendingField = document.querySelector("#pending");
    if (appliedField) {
        pendingField.value = code + ' ' + formatMoney(Math.max(0, Number(form.dataset.balance)));
        return;
    }
    if (pendingField.tagName === "INPUT") {
        const remaining = Math.max(0, Number(form.dataset.balance));
        pendingField.value = code + ' ' + formatMoney(remaining);
        const paymentNote = document.getElementById('sale-payment-note');
        if (paymentNote) paymentNote.hidden = hasPayments;
        return;
    }
    document.querySelector('#pending').textContent = paymentPanel.hidden
        ? (quick ? '' : 'Saldo pendiente: ') + code + ' ' + formatMoney(total)
        : quick
            ? code + ' ' + formatMoney(Math.abs(Number(form.dataset.balance)))
            : 'Declarado en tipos de pago: ' + code + ' ' + formatMoney(paid);
}
function add(group) {
    const container = document.getElementById(group);
    container.append(document.getElementById(group + '-row').content.cloneNode(true));
    const row = container.lastElementChild;
    if (group === 'articles' && fiscalContainer) {
        fiscalContainer.append(document.getElementById('purchase-fiscal-row').content.cloneNode(true));
        fiscalRows.set(row, fiscalContainer.lastElementChild);
    }
    return row;
}
form.addEventListener('click', event => {
    if (event.target.dataset.add) {
        const row = add(event.target.dataset.add);
        if (event.target.dataset.add === "articles") updatePurchaseCenters();
        if ((traditionalSale || creditNote) && event.target.dataset.add === 'payments') {
            const balance = Number(form.dataset.balance);
            if (balance > 0) row.querySelector('[name="importe"]').value = balance;
        }
        row.querySelector('[data-article-code]')?.focus();
    }
    const removeCredit = event.target.closest('[data-remove-credit]');
    if (removeCredit) {
        const line = removeCredit.closest('.credit');
        line.querySelector('.qty').value = '0';
        const stock = line.querySelector('input[type="checkbox"]');
        if (stock) stock.checked = false;
        line.hidden = true;
    }
    if (event.target.id === 'restore-credit-lines') {
        for (const line of form.querySelectorAll('.credit[hidden]')) line.hidden = false;
    }
    if (event.target.classList.contains('remove')) {
        const row = event.target.closest('.line');
        fiscalRows.get(row)?.remove();
        row.remove();
    }
    refresh();
});
form.addEventListener('input', event => {
    if (event.target.name === 'articulo') {
        if (event.detail?.precios) rememberPrices(event.detail.precios);
        const fiscal = fiscalRows.get(event.target.closest('.article'));
        if (fiscal) {
            const rate = event.detail?.iva;
            fiscal.querySelector('[name="iva_compra"]').value = rate == null ? '' : String(Number(rate));
        }
        if (creditNote) event.target.dataset.tax = form.dataset.creditExempt === '1' ? '0' : event.detail?.iva ?? '0';
        if ((traditionalSale || creditNote) && event.target.value) {
            const quantity = event.target.closest('.article')?.querySelector('[name="cantidad"]');
            if (quantity && !quantity.value) quantity.value = '1';
        }
    }
    if (traditionalSale) {
        if (event.target === form.elements.cliente) {
            manualList = '';
            manualCurrency = '';
        } else if (event.target === saleList) {
            manualList = saleList.value;
            manualCurrency = "";
        } else if (event.target === invoiceCurrency) {
            manualCurrency = invoiceCurrency.value;
            const matchingLists = [...saleList.options].filter(option => option.dataset.currency === manualCurrency);
            manualList = matchingLists.find(option => option.value === saleList.value)?.value
                || matchingLists[0]?.value || '';
        }
    }
    if (!traditionalSale && saleList && !automaticList && (event.target === saleList || event.target === invoiceCurrency)) {
        manualList = saleList.value;
        manualCurrency = invoiceCurrency.value;
    }
    refresh();
});
form.addEventListener('change', event => {
    if (event.target.matches('[name="tipo_renglon_nc"],[name="renglon_factura_origen"]')) refresh();
});
const purchaseSettings = purchaseAccounting ? JSON.parse(purchaseAccounting.textContent) : null;
const purchaseDeposit = purchaseAccounting ? form.elements.deposito : null;
function updatePurchaseCenters() {
    if (!purchaseSettings || form.hasAttribute('data-viewing')) return;
    const branch = String(purchaseSettings.deposits[purchaseDeposit.value] || '');
    for (const center of fiscalContainer.querySelectorAll('[name="centro_costo_compra"]')) {
        for (const option of center.options) {
            if (!option.value) continue;
            const available = option.dataset.centerValid === '1' &&
                (purchaseSettings.scope === 'empresa' || option.dataset.centerBranches.split(',').includes(branch));
            option.hidden = !available && !option.selected;
            option.disabled = option.hidden;
        }
    }
}
purchaseDeposit?.addEventListener('change', updatePurchaseCenters);
const copiedLines = JSON.parse(document.querySelector('#copy-lines').textContent);
if (document.querySelector('#articles')) {
    for (const copied of copiedLines) {
        const row = add('articles');
        for (const key of ['cantidad', 'costo']) {
            row.querySelector('[name="' + key + '"]').value = copied[key];
        }
        const fiscal = fiscalRows.get(row);
        if (fiscal) {
            const center = fiscal.querySelector('[name="centro_costo_compra"]');
            center.value = copied.centro_costo_compra ?? '';
            const reference = fiscal.querySelector('[name="renglon_factura_origen"]');
            if (reference) {
                fiscal.querySelector('[name="tipo_renglon_nc"]').value = copied.descuento_comercial_nc ? 'descuento' : copied.devolucion_fisica ? 'devolucion' : 'original';
                reference.value = copied.renglon_factura_origen ?? '';
            }
        }
        if (copied.orden_compra_linea && row.querySelector('[name="orden_compra_linea"]')) {
            row.querySelector('[name="orden_compra_linea"]').value = copied.orden_compra_linea;
            row.querySelector('[data-article-code]').readOnly = true;
            row.querySelector('[data-find-article]').hidden = true;
        }
        articlePicker.assign(row.querySelector('[name="articulo"]'), {id:copied.articulo,codigo:copied.codigo,nombre:copied.nombre,barras:copied.barras,unidad:copied.unidad,decimales_cantidad:copied.decimales_cantidad,iva:copied.iva});
    }
    if (!copiedLines.length && !creditNote) add('articles');
}
updatePurchaseCenters();
const copiedPayments = JSON.parse(document.querySelector('#copy-payments').textContent);
for (const payment of copiedPayments) {
    const row = add('payments');
    for (const key of ['tipo_pago', 'importe', 'referencia']) {
        row.querySelector('[name="' + key + '"]').value = payment[key] ?? '';
    }
}
if (!traditionalSale && !copiedPayments.length && !Number(form.dataset.creditInvoiceBalance) && (!document.getElementById('purchase-terms') || form.elements.condicion.value === 'Contado')) add('payments');
refresh();

if (form.dataset.discountUrl) {
    datedDiscounts = {};
    void bindSaleDiscounts(form, form.elements.emision, percentages => {
        datedDiscounts = percentages;
        refresh();
    })();
}
