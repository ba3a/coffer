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
