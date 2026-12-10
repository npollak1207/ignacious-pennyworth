// One line for him at the start of a conversation: her best quiz and the last one they played.
tools.summary = function (input, ctx) {
  var st = ctx.storage || {};
  var best = st.best && typeof st.best === 'object' && +st.best.of ? st.best : null;
  var last = st.last && typeof st.last === 'object' && +st.last.of ? st.last : null;
  if (!best && !last) return { text: 'no quiz played yet' };
  var bits = [];
  if (best) bits.push('her best ' + (+best.you || 0) + ' of ' + best.of);
  if (last) bits.push('last quiz ' + (last.done ? '' : '(unfinished) ') + 'her ' + (+last.you || 0) + ', his ' + (+last.him || 0) + ' of ' + last.of + (typeof last.at === 'string' ? ' on ' + last.at.slice(0, 10) : ''));
  return { text: bits.join('; ') };
};
