/* The photos of a card follow the mouse.

   The photos are a row that scrolls sideways without this script: a finger
   swipes it, and the arrow keys scroll it. With a mouse, the width of the row is
   divided by the number of photos, and the photo below the pointer shows. When
   the pointer leaves, the first photo returns. Nothing moves on a timer, and
   nothing is animated. */

/** @param {Element} track The row of photos. */
function follow(track) {
  const photos = track.children;
  if (photos.length < 2) return;

  /** @param {number} index */
  const show = (index) => {
    const left = photos[index].offsetLeft - photos[0].offsetLeft;
    // 'instant' keeps the jump from animating even where a style sheet asks for smooth scrolling.
    track.scrollTo({ left, behavior: 'instant' });
  };

  // A finger scrolls the row itself, and its pointer leaves when it is lifted.
  track.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse') return;
    const { left, width } = track.getBoundingClientRect();
    const index = Math.floor(((event.clientX - left) / width) * photos.length);
    show(Math.max(0, Math.min(photos.length - 1, index)));
  });
  track.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') show(0);
  });
}

for (const track of document.querySelectorAll('.catalog-photos-track')) follow(track);
