(() => {
    const input = document.getElementById('company-logo-file');
    const preview = document.getElementById('company-logo-preview');
    const remove = document.getElementById('company-logo-remove');
    const original = preview.getAttribute('src');
    let temporary;

    function render(src) {
        if (src) preview.src = src;
        else preview.removeAttribute('src');
        preview.hidden = !src;
    }

    input.addEventListener('change', () => {
        if (temporary) URL.revokeObjectURL(temporary);
        temporary = input.files[0] ? URL.createObjectURL(input.files[0]) : null;
        if (temporary && remove) remove.checked = false;
        render(temporary || (remove?.checked ? null : original));
    });

    remove?.addEventListener('change', () => {
        if (remove.checked) {
            input.value = '';
            if (temporary) URL.revokeObjectURL(temporary);
            temporary = null;
        }
        render(remove.checked ? null : original);
    });
})();
