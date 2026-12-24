const box = document.getElementById('filter');
const rows = [...document.querySelectorAll('.document')];

function apply() {
  const words = box.value.toLowerCase().split(/\s+/).filter(Boolean);
  for (const row of rows) {
    const text = row.dataset.filter ?? '';
    row.hidden = !words.every((word) => text.includes(word));
  }
}

box.addEventListener('input', apply);
apply();

// One listener for the forms of every kind.
const forms = document.getElementById('new-documents');
if (forms) {
  forms.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const errorBox = form.querySelector('.new-document-error');
    const data = new FormData(form);
    const values = {};
    for (const field of form.querySelectorAll('[data-value]')) {
      values[field.dataset.value] = field.type === 'checkbox' ? field.checked : field.type === 'datetime-local' ? field.value.replace('T', ' ') : field.value;
    }
    const body = { plugin: form.dataset.plugin, kind: form.dataset.kind, instance: data.get('instance'), title: data.get('title'), values };
    errorBox.hidden = true;
    try {
      const response = await fetch('/__coffer/edit/api/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
        body: JSON.stringify(body),
      });
      const answer = await response.json();
      if (!response.ok) throw new Error(answer.error ?? `The server answered ${response.status}.`);
      location.href = answer.page;
    } catch (error) {
      errorBox.textContent = error instanceof Error ? error.message : String(error);
      errorBox.hidden = false;
    }
  });
}
