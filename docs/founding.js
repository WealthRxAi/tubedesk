// Counts down to the end of the founding price: the start of January 12, 2027 in New York, the day paid plans open.
// Without this script the pages still say "Ends January 12". Once the day has come, everything marked data-founding goes away.
(function () {
  var END = Date.parse('2027-01-12T05:00:00Z');
  var bits = document.querySelectorAll('[data-founding]');
  if (!bits.length) return;
  var two = function (n) { return (n < 10 ? '0' : '') + n; };
  var plural = function (n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); };
  function tick() {
    var ms = END - Date.now();
    if (ms <= 0) { bits.forEach(function (b) { b.hidden = true; }); return false; }
    var s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
    var short = d > 0 ? 'Ends January 12, in ' + plural(d, 'day') + (d < 3 ? ' ' + plural(h, 'hour') : '') + '.' : 'Ends tonight, in ' + h + 'h ' + two(m) + 'm.';
    document.querySelectorAll('[data-left]').forEach(function (e) { if (e.textContent !== short) e.textContent = short; });
    document.querySelectorAll('[data-clock]').forEach(function (c) {
      var v = { d: d, h: two(h), m: two(m), s: two(sec) };
      for (var k in v) { var e = c.querySelector('[data-u="' + k + '"]'); if (e && e.textContent !== String(v[k])) e.textContent = v[k]; }
      c.setAttribute('aria-label', plural(d, 'day') + ', ' + plural(h, 'hour') + ' and ' + plural(m, 'minute') + ' left at the founding price');
      c.hidden = false;
    });
    return true;
  }
  if (tick()) var t = setInterval(function () { if (!tick()) clearInterval(t); }, 1000);
})();
