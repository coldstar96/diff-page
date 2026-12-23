const CLOSERS = /^[\])}]+[;,]*$/

// A previous block's closers and the blank after them match by chance, so they are not part of this block.
function trimEdges(texts) {
  let lo = 0, hi = texts.length - 1
  for (;;) {
    while (lo <= hi && !texts[lo]) lo++
    let j = lo
    while (j <= hi && CLOSERS.test(texts[j])) j++
    if (j === lo || j > hi || texts[j]) break
    lo = j
  }
  while (hi >= lo && !texts[hi]) hi--
  return [lo, hi]
}

module.exports = { trimEdges }
