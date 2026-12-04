(() => {
  const w = document.querySelectorAll('iframe')[0].contentWindow;
  const snap = (v) => JSON.parse(JSON.stringify(v ?? null));
  let current = w.digitalData;

  Object.defineProperty(w, 'digitalData', {
    configurable: true,
    get() { return current; },
    set(next) {
      if (next === null) {
        console.log('digitalData being cleared. Last value:', snap(current));
      } else {
        console.log('digitalData set:', snap(next));
      }
      console.trace();
      current = next;
    }
  });
  console.log('Watching digitalData in iframe 0');
})();