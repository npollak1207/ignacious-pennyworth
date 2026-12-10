// One line for him at the start of a conversation: how their games of draughts have gone.
tools.summary = function (input, ctx) {
  var st = ctx.storage || {};
  var s = st.stats && typeof st.stats === 'object' ? st.stats : {};
  var w = 0, l = 0, d = 0;
  ['gentle', 'fair', 'fierce'].forEach(function (k) {
    var x = s[k] || {};
    w += +x.w || 0;
    l += +x.l || 0;
    d += +x.d || 0;
  });
  var level = typeof st.level === 'string' ? st.level : 'fair';
  var underWay = !!(st.game && typeof st.game === 'object' && !st.game.over && Array.isArray(st.game.history) && st.game.history.length);
  if (!w && !l && !d) return { text: underWay ? 'a first game under way' : 'no games played yet' };
  return { text: 'her wins ' + w + ', his wins ' + l + (d ? ', draws ' + d : '') + '; plays ' + level + (underWay ? '; a game under way' : '') };
};
