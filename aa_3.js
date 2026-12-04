console.table([...document.querySelectorAll('iframe')].map((f, i) => {
  try {
    const w = f.contentWindow;
    return {
      i,
      src: f.src,
      digitalData: w.digitalData,
      hasTags: !!w._satellite,
      hasAppMeasurement: typeof w.s_gi === 'function'
    };
  } catch (e) {
    return { i, src: f.src, error: 'cross-origin' };
  }
}));