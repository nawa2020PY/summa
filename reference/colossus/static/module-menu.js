(() => {
    const source = document.getElementById('module-source');
    const menu = document.querySelector('.module-menu');
    const title = document.getElementById('modules-title');
    const picker = document.querySelector('.module-picker');
    const shortcuts = document.querySelector('.module-shortcuts');
    const empty = document.querySelector('.module-empty');
    const modes = [...document.querySelectorAll('.module-switch button')];
    const groups = [...source.querySelectorAll(':scope > details')];
    const sapStyle = menu?.dataset.menuStyle === 'sap';
    let selected = Math.max(0, groups.findIndex(group => group.firstElementChild.dataset.module === source.dataset.principal));
    let mode = 'records';

    const functionIcons = [
        [/limpieza/, 'M4 20h13l-2-8H8z M12 12l5-9 M8 20l1-5 M13 20v-5'],
        [/opciones|configur/, 'M3 6h18 M3 12h18 M3 18h18 M8 4v4 M16 10v4 M10 16v4'],
        [/balance|mayor|diario|libro|resultado|reporte|listado/, 'M4 3h16v18H4z M8 16v-4 M12 16V8 M16 16v-6'],
        [/bancos|bancarias/, 'M3 9h18L12 3z M5 20h14 M7 11v6 M12 11v6 M17 11v6'],
        [/usuarios|clientes|proveedores/, 'M3 21v-2a4 4 0 0 1 4-4h5a4 4 0 0 1 4 4v2 M9.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M18 15a4 4 0 0 1 3 4v2'],
        [/cambio|divisas|monedas/, 'M3 8h17l-4-4 M21 16H4l4 4'],
        [/facturas|comprobantes|recibo/, 'M5 3h14v18l-3-2-4 2-4-2-3 2z M8 8h8 M8 12h8 M8 16h4'],
        [/cheques|pago|caja|cobran/, 'M3 5h18v14H3z M3 10h18 M7 15h5'],
        [/orden|solicitud/, 'M8 5H5v16h14V5h-3 M8 3h8v4H8z M8 12h8 M8 16h8'],
        [/entrada|recepci/, 'M4 13v7h16v-7 M12 3v12l-4-4 M12 15l4-4'],
        [/salida|transferencia/, 'M4 13v7h16v-7 M12 15V3L8 7 M12 3l4 4'],
        [/artículo|inventario|depósito|stock|conteo/, 'M12 3l9 5v8l-9 5-9-5V8z M3 8l9 5 9-5 M12 13v8 M7 5l9 5'],
        [/venta|pos/, 'M2 4h3l3 11h11l2-7H6 M9 20h.1 M18 20h.1'],
        [/sucursal|empresa/, 'M4 21V4h12v17 M16 11h4v10 M2 21h20 M8 8h4 M8 12h4 M8 16h4'],
        [/cierre|período/, 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3']
    ];

    const moduleIcons = {
        ventas: 'M3 4h2.5l2.2 11h10.6L21 7H6.4 M9 19.5h.01 M17 19.5h.01',
        cajas: 'M3 6h15a3 3 0 0 1 3 3v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M3 6l12-3v3 M16 13h3',
        stock: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9',
        compras: 'M5 8h14l-1.2 12H6.2z M9 8V6.5a3 3 0 0 1 6 0V8',
        finanzas: 'M3 9l9-5 9 5 M4 9h16 M5 19h14 M6 12v5 M10 12v5 M14 12v5 M18 12v5',
        contabilidad: 'M5 4a2 2 0 0 1 2-2h11v18H7a2 2 0 0 1-2-2z M9 7h6 M9 11h6 M9 15h4',
        configuracion: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M12 2.5v2.5 M12 19v2.5 M2.5 12H5 M19 12h2.5 M5.3 5.3l1.8 1.8 M16.9 16.9l1.8 1.8 M5.3 18.7l1.8-1.8 M16.9 7.1l1.8-1.8',
        seguridad: 'M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5C7.7 19.5 4.5 16 4.5 11.5V6z M9 12l2 2 4-4',
        default: 'M5 3h10l4 4v14H5z M14 3v5h5'
    };

    function shortcutIcon(path, className = 'nav-symbol') {
        const ns = 'http://www.w3.org/2000/svg';
        const icon = document.createElementNS(ns, 'svg');
        icon.setAttribute('class', className);
        icon.setAttribute('viewBox', '0 0 24 24');
        icon.setAttribute('aria-hidden', 'true');
        const shape = document.createElementNS(ns, 'path');
        shape.setAttribute('d', path);
        icon.append(shape);
        return icon;
    }

    function selectedLabel() {
        const summary = groups[selected]?.firstElementChild;
        if (!summary) return 'Módulos';
        const labelNode = summary.cloneNode(true);
        labelNode.querySelector('.nav-symbol')?.remove();
        return labelNode.textContent.trim() || 'Módulos';
    }

    function render() {
        [...picker.children].forEach((button, index) => button.setAttribute('aria-pressed', index === selected));
        modes.forEach(button => button.setAttribute('aria-pressed', button.dataset.mode === mode));
        if (title) title.textContent = sapStyle ? selectedLabel() : 'Módulos';
        const links = [...(groups[selected]?.querySelectorAll('a[href]') ?? [])];
        shortcuts.replaceChildren(...links.filter(link =>
            Boolean(link.closest('.nav-report-group')) === (mode === 'reports')
        ).map(link => {
            const access = link.cloneNode(true);
            const label = access.textContent.trim().toLocaleLowerCase('es');
            access.querySelector('.nav-symbol')?.remove();
            const path = functionIcons.find(([pattern]) => pattern.test(label))?.[1]
                || 'M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h8';
            access.prepend(shortcutIcon(path));
            return access;
        }));
        empty.hidden = shortcuts.childElementCount > 0;
    }

    groups.forEach((group, index) => {
        const summary = group.firstElementChild;
        const labelNode = summary.cloneNode(true);
        labelNode.querySelector('.nav-symbol')?.remove();
        const button = document.createElement('button');
        button.type = 'button';
        button.append(
            shortcutIcon(moduleIcons[summary.dataset.module] || moduleIcons.default, 'module-icon'),
            labelNode.textContent.trim()
        );
        button.addEventListener('click', () => {
            selected = index;
            render();
        });
        picker.append(button);
    });
    modes.forEach(button => button.addEventListener('click', () => {
        mode = button.dataset.mode;
        render();
    }));
    render();
})();
