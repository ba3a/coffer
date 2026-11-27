const box = document.getElementById('filter');
const rows = [...document.querySelectorAll('.post')];

function apply() {
  const words = box.value.toLowerCase().split(/\s+/).filter(Boolean);
  for (const row of rows) {
    const text = row.dataset.filter ?? '';
    row.hidden = !words.every((word) => text.includes(word));
  }
}

box.addEventListener('input', apply);
apply();

const form = document.getElementById('new-post-form');
if (form) {
  const errorBox = document.getElementById('new-post-error');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    const body = { blog: values.blog, title: values.title, date: values.date, tags: values.tags, slug: values.slug };
    errorBox.hidden = true;
    try {
      const response = await fetch('/__coffer/edit/api/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
        body: JSON.stringify(body),
      });
      const answer = await response.json();
      if (!response.ok) throw new Error(answer.error ?? `The server answered ${response.status}.`);
      location.href = `/__coffer/edit/${encodeURIComponent(answer.blog)}/${encodeURIComponent(answer.slug)}`;
    } catch (error) {
      errorBox.textContent = error instanceof Error ? error.message : String(error);
      errorBox.hidden = false;
    }
  });
}
