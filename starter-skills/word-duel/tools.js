// One line for him at the start of a conversation: how their word rounds have gone.
tools.summary = function (input, ctx) {
  var st = ctx.storage || {};
  var t = st.tally && typeof st.tally === 'object' ? st.tally : {};
  var her = +t.her || 0, him = +t.bear || 0;
  var level = typeof st.level === 'string' ? st.level : 'gentle';
  if (!her && !him) return { text: 'no rounds played yet' };
  return { text: 'rounds won: her ' + her + ', his ' + him + '; plays ' + level };
};
