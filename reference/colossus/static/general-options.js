const optionsForm = document.getElementById('general-options-form');
optionsForm.addEventListener('submit', () => {
    optionsForm.elements.pestana.value = optionsForm.querySelector(
        ':scope > [data-record-tabs] > .tab-buttons > [aria-pressed="true"]'
    ).dataset.tab;
    optionsForm.elements.subpestana.value = optionsForm.querySelector(
        '.sales-options > .tab-buttons > [aria-pressed="true"]'
    ).dataset.tab;
});
